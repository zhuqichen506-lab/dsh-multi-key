// lib/bridge.js — the host HTTP surface the browser half talks to.
//
// Why HTTP instead of the harness's own Remote mechanism: a static (bundled)
// client half has no `host.call` — that verb belongs to dynamic Cordis packages
// whose host half registers `harness.handle` handlers in a sandbox. The
// documented alternatives for a bundled plugin are the generated `ctx.remote.*`
// namespaces (which expose `credentials.describe`/`set`/`unset` but, by design,
// *no* method that returns a value) or a route of one's own. This plugin needs
// to return a key's suffix — and, on explicit request, the full value — so it
// owns a route and fences it.
//
// Fencing, in order:
//   * loopback only (`requireLocalOrigin`), so a remote page cannot drive it;
//   * same-origin `Origin` when the browser sends one;
//   * writes additionally require the exact revision they read, so two tabs
//     cannot silently overwrite each other.
//
// Route inventory:
//   GET    /dsh-multi-key/status         compact badge snapshot (polled by the header chip)
//   GET    /dsh-multi-key/state          full panel model
//   GET    /dsh-multi-key/events         SSE of status changes (chip falls back to polling)
//   PUT    /dsh-multi-key/config         write pool configuration via settings.mutate
//   POST   /dsh-multi-key/keys           store one key value in the credentials seam
//   DELETE /dsh-multi-key/keys           remove one stored key value
//   POST   /dsh-multi-key/keys/reveal    return the full value of one key (gated)
//   POST   /dsh-multi-key/keys/state     enable/disable one key, or assert its status
//   GET    /dsh-multi-key/providers      provider routes + models for the pickers
//   POST   /dsh-multi-key/test           probe one key
//   GET    /dsh-multi-key/poll           probe a whole pool, streaming frames (SSE)
import { isTrustedRequest, keyTail, bestEffortAsync } from './util.js';
import { retryForPool } from './config.js';
import { summarize, isAvailable, keyStateOf, setManualStateEveryModel, isManual, poolStateForModel } from './pool.js';
import { pollPool, probeKey, PROBE_OK } from './probe.js';
import { isDailyTime, nextDailyAt } from './cooldown.js';

const BASE = '/dsh-multi-key';

/** Largest request body accepted, in bytes. */
const MAX_BODY = 512 * 1024;

/** Read and parse a JSON request body with a hard size cap. */
function readJson(request, maxBytes = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    const cleanup = () => {
      request.off?.('data', onData);
      request.off?.('end', onEnd);
      request.off?.('error', onError);
      request.off?.('aborted', onAborted);
    };
    const fail = (error) => {
      cleanup();
      reject(error);
    };
    function onError(error) { fail(error); }
    function onAborted() { fail(Object.assign(new Error('request aborted'), { status: 400 })); }
    function onData(chunk) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += bytes.length;
      if (size > maxBytes) {
        request.resume?.();
        fail(Object.assign(new Error('request body too large'), { status: 413 }));
        return;
      }
      chunks.push(bytes);
    }
    function onEnd() {
      cleanup();
      const text = Buffer.concat(chunks).toString('utf8');
      if (text.trim() === '') {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(Object.assign(new Error('invalid JSON body'), { status: 400 }));
      }
    }
    request.on('data', onData);
    request.on('end', onEnd);
    request.on('error', onError);
    request.on('aborted', onAborted);
  });
}

/** Send a JSON response. */
function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

/** Open an SSE response and return helpers for it. */
function sse(res, request) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  let closed = false;
  const onClose = () => { closed = true; };
  res.on('close', onClose);
  const heartbeat = setInterval(() => {
    if (closed) return;
    try {
      res.write(': keep-alive\n\n');
    } catch {
      closed = true;
    }
  }, 15000);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();
  return {
    send(event, data) {
      if (closed) return false;
      try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        return true;
      } catch {
        closed = true;
        return false;
      }
    },
    get closed() { return closed; },
    end() {
      clearInterval(heartbeat);
      res.off?.('close', onClose);
      try {
        res.end();
      } catch {
        // already gone
      }
    },
  };
}

/**
 * The four buckets the badge and the panel both use, so they cannot disagree.
 *
 *   inUse      — the key that served the most recent request
 *   usable     — reachable and accepted right now
 *   exhausted  — used, then rejected for quota/rate limit/allowance
 *   unreachable— could not be reached at all, or its credential was rejected
 */
export function classifyForUi(entry, state, now, retry, inUseRef) {
  const available = isAvailable(entry, state, now, retry);
  let bucket;
  if (!entry.enabled) bucket = 'disabled';
  else if (available) bucket = 'usable';
  else if (state.status === 'exhausted') bucket = 'exhausted';
  else if (state.status === 'cooling') bucket = 'cooling';
  else if (state.status === 'unreachable' || state.status === 'auth') bucket = 'unreachable';
  else bucket = 'unreachable';
  return {
    bucket,
    inUse: entry.ref === inUseRef,
    status: state.status,
    available,
    availableAt: state.availableAt,
    cooldownMs: state.availableAt > now ? state.availableAt - now : 0,
    // Surfaced so the panel can offer "clear" instead of "mark" on a key the
    // user already asserted, and so an asserted status is visibly not derived.
    manual: isManual(state) ? state.manual.status : null,
    manualUntil: isManual(state) ? state.manual.until : 0,
  };
}

/**
 * Build the plugin's route table.
 *
 * @param {object} deps - shared plugin services.
 * @returns {Array<{kind: 'exact', path: string, handler: Function}>} routes for `webServer.register`.
 */
export function createRoutes(deps) {
  const {
    runtime, store, secrets, dispatcher, onDirty, logger,
  } = deps;
  // Optional services must not be frozen at route registration time.
  const currentSettings = () => deps.settings;
  const testingPools = new Set();

  /** The single place the panel and the badge get their numbers from. */
  async function statusSnapshot() {
    const rt = runtime();
    const now = Date.now();
    const pools = [];
    let usable = 0;
    let exhausted = 0;
    let unreachable = 0;
    let cooling = 0;
    let inUse;
    for (const pool of Object.values(rt.config.pools)) {
      if (!pool.enabled || pool.entries.length === 0) continue;
      const retry = retryForPool(rt.config, pool);
      const healthModel = retry.modelBound ? pool.probeModel || rt.defaultModelByProvider?.get(pool.provider) || '' : '';
      const globalState = store.pool(pool.id);
      const state = poolStateForModel(globalState, retry, healthModel);
      const summary = summarize(pool, state, retry, now);
      for (const entry of pool.entries) {
        if (!entry.enabled || !isAvailable(entry, keyStateOf(state, entry.ref), now, retry)) continue;
        const credential = await bestEffortAsync(() => secrets.describe(entry.ref), { configured: false });
        if (!credential.configured) { summary.available -= 1; summary.unreachable += 1; }
      }
      const inUseRef = state.lastUsedRef || globalState.lastUsedRef;
      if (inUseRef) inUse = { pool: pool.id, provider: pool.provider, ref: inUseRef, tail: store.tailOf(inUseRef) };
      usable += summary.available;
      exhausted += summary.exhausted;
      cooling += summary.cooling;
      unreachable += summary.unreachable + summary.auth;
      pools.push({
        id: pool.id,
        provider: pool.provider,
        ...summary,
        enabledKeys: summary.enabled,
        enabled: pool.enabled,
        inUseRef,
      });
    }
    const fallback = rt.config.fallbackModel;
    const active = pools.length > 0;
    return {
      version: 1,
      at: now,
      // `active` is what paints the chip green: at least one pool is configured
      // and it has a key available right now.
      active: active && usable > 0,
      configured: active,
      running: active,
      usable,
      exhausted,
      unreachable,
      cooling,
      inUse,
      fallback: {
        enabled: fallback.enabled && fallback.provider !== '' && fallback.model !== '',
        provider: fallback.provider,
        model: fallback.model,
      },
      secretBackend: secrets.kind,
      pools,
      lastError: deps.lastError?.() ?? '',
    };
  }

  /** The full panel model. */
  async function stateSnapshot(sessionId = '') {
    const rt = runtime();
    const now = Date.now();
    const [descriptor, providers] = await Promise.all([
      bestEffortAsync(async () => {
        const info = await currentSettings()?.describe?.({ redactSecrets: true });
        if (!Array.isArray(info)) return undefined;
        return info.find((candidate) => candidate.ns === deps.namespace);
      }, undefined),
      bestEffortAsync(() => deps.providerCatalog(), []),
    ]);

    const pools = [];
    const sessionModel = sessionId ? deps.sessionModel?.(sessionId) ?? null : null;
    for (const pool of Object.values(rt.config.pools)) {
      const globalState = store.pool(pool.id);
      const retry = retryForPool(rt.config, pool);
      const healthModel = retry.modelBound
        ? sessionModel?.provider === pool.provider && sessionModel?.model
          ? sessionModel.model
          : pool.probeModel || rt.defaultModelByProvider?.get(pool.provider) || ''
        : '';
      const state = poolStateForModel(globalState, retry, healthModel);
      const summary = summarize(pool, state, retry, now);
      const keys = [];
      for (const entry of pool.entries) {
        const keyState = keyStateOf(state, entry.ref);
        let credential;
        try {
          credential = await secrets.describe(entry.ref);
        } catch {
          credential = { configured: false, writable: true };
        }
        const ui = classifyForUi(entry, keyState, now, retry, state.lastUsedRef);
        if (!credential.configured && entry.enabled) {
          if (ui.available) { summary.available -= 1; summary.unreachable += 1; }
          ui.available = false;
          ui.bucket = 'unreachable';
          ui.inUse = false;
        }
        keys.push({
          ref: entry.ref,
          name: entry.name,
          priority: entry.priority,
          enabled: entry.enabled,
          maxConcurrency: entry.maxConcurrency ?? 0,
          parallel: entry.parallel !== false,
          tail: store.tailOf(entry.ref),
          credential,
          status: keyState.status,
          reason: keyState.reason,
          failCount: keyState.failCount,
          successCount: keyState.successCount,
          callsSinceSwitch: keyState.callsSinceSwitch,
          lastErrorAt: keyState.lastErrorAt,
          lastUsedAt: keyState.lastUsedAt,
          lastProbeAt: keyState.lastProbeAt,
          lastProbeResult: keyState.lastProbeResult,
          lastProbeMs: keyState.lastProbeMs,
           ...ui,
          sessionUsage: sessionId ? dispatcher?.usageFor?.(sessionId, pool.id, entry.ref) ?? { selections: 0, requests: 0 } : null,
          selected: !!sessionId && pool.enabled && entry.enabled && credential.configured
            && dispatcher?.selectedFor?.(sessionId, pool.id) === entry.ref && ui.available,
          // `inFlight` is the current conversation's count (activity display);
          // `inFlightTotal` is the global count the cap is enforced against.
          inFlight: sessionId ? dispatcher?.inFlightFor?.(sessionId, pool.id, entry.ref) ?? 0 : 0,
          inFlightTotal: dispatcher?.globalInFlightFor?.(entry.ref) ?? 0,
        });
      }
      pools.push({
        id: pool.id,
        provider: pool.provider,
        strategy: pool.strategy,
        probeModel: pool.probeModel,
        modelBound: retry.modelBound,
        healthModel,
        // The rotation policy this pool actually runs with, and the fields it
        // overrides on its own. The UI shows the effective values and marks
        // which of them are local rather than inherited.
        retry,
        retryOverrides: pool.retry ?? {},
        parallel: pool.parallel,
        ...summary,
        enabledKeys: summary.enabled,
        enabled: pool.enabled,
        inUseRef: state.lastUsedRef || globalState.lastUsedRef,
        lastReason: state.lastReason,
        lastSwitchAt: state.lastSwitchAt,
        switches: state.switches,
        transfers: state.transfers,
        keys,
      });
    }

    return {
      version: 1,
      at: now,
      sessionId: sessionId || null,
      // The route this conversation last actually called, recorded by the
      // rotation layer. The browser half prefers the UI's own model selection
      // and falls back to this, so a session with no request yet can still say
      // which pool its model belongs to.
      sessionModel,
      namespace: deps.namespace,
      secretBackend: secrets.kind,
      revealEnabled: rt.config.security.revealEnabled,
      tailChars: rt.config.security.tailChars,
      revision: descriptor?.revision ?? 0,
       writable: descriptor !== undefined && currentSettings()?.writable !== false,
      // Values come from the live resolved config, which is what the loader
      // actually applied — not from a re-read of the patch file.
      retry: rt.config.retry,
      probe: rt.config.probe,
      security: rt.config.security,
      fallbackModel: rt.config.fallbackModel,
      maxKeysPerPool: deps.maxKeysPerPool ?? 64,
      providers,
      pools,
      poll: deps.pollReport?.() ?? null,
      lastError: deps.lastError?.() ?? '',
    };
  }

  /**
   * Reject a request that must not reach an admin action. The fence is the
   * same for reads and writes: loopback only, plus a same-origin `Origin` when
   * the browser sends one. `requireWrite` is accepted so call sites read
   * explicitly, and so a future write-only rule has one place to live.
   *
   * @param {object} request - the incoming request.
   * @param {object} res - the response, used to answer a refusal.
   * @param {boolean} [requireWrite] - marks the call as a mutating action.
   * @returns {boolean} true when the request may proceed.
   */
  function guard(request, res, requireWrite = false) {
    const rt = runtime();
    if (!isTrustedRequest(request, rt.config.security.requireLocalOrigin)) {
      json(res, 403, {
        error: {
          code: 'forbidden',
          message: 'dsh-multi-key: this endpoint only answers loopback, same-origin requests',
          write: requireWrite === true,
        },
      });
      return false;
    }
    return true;
  }

  /** Translate a settings conflict into the shape the panel retries on. */
  function settingsFailure(res, error) {
    const code = error?.code === 'SETTINGS_CONFLICT' ? 'settings-conflict' : 'settings-rejected';
    const status = code === 'settings-conflict' ? 409 : 400;
    json(res, status, {
      error: {
        code,
        message: error instanceof Error ? error.message : String(error),
        expected: error?.expected,
        actual: error?.actual,
      },
    });
  }

  return [
    {
      kind: 'exact',
      path: `${BASE}/status`,
      async handler(request, res) {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          json(res, 405, { error: { code: 'method', message: 'GET only' } });
          return;
        }
        if (!guard(request, res)) return;
        json(res, 200, await statusSnapshot());
      },
    },

    {
      kind: 'exact',
      path: `${BASE}/state`,
      async handler(request, res) {
        if (request.method !== 'GET') {
          json(res, 405, { error: { code: 'method', message: 'GET only' } });
          return;
        }
        if (!guard(request, res)) return;
        const url = new URL(request.url ?? BASE, 'http://localhost');
        const sessionId = url.searchParams.get('sessionId') ?? '';
        if (sessionId.length > 256) { json(res, 400, { error: { code: 'bad-session', message: 'session id is too long' } }); return; }
        json(res, 200, await stateSnapshot(sessionId));
      },
    },

    {
      kind: 'exact',
      path: `${BASE}/events`,
      handler(request, res) {
        if (request.method !== 'GET') {
          json(res, 405, { error: { code: 'method', message: 'GET only' } });
          return;
        }
        if (!guard(request, res)) return;
        const stream = sse(res, request);
        let sending = false;
        const send = async () => {
          if (sending) return;
          if (stream.closed) return;
          sending = true;
          try { stream.send('status', await statusSnapshot()); }
          catch (error) { logger.warn?.(`[dsh-multi-key] status update failed: ${error.message}`); }
          finally { sending = false; }
        };
        send();
        const timer = setInterval(send, 2000);
        if (typeof timer.unref === 'function') timer.unref();
        const off = deps.onStatusChange?.(send) ?? (() => {});
        res.on('close', () => {
          clearInterval(timer);
          off();
          stream.end();
        });
      },
    },

    {
      kind: 'exact',
      path: `${BASE}/providers`,
      async handler(request, res) {
        if (request.method !== 'GET') {
          json(res, 405, { error: { code: 'method', message: 'GET only' } });
          return;
        }
        if (!guard(request, res)) return;
        json(res, 200, { providers: await deps.providerCatalog() });
      },
    },

    {
      kind: 'exact',
      path: `${BASE}/config`,
      async handler(request, res) {
        if (request.method !== 'PUT') {
          json(res, 405, { error: { code: 'method', message: 'PUT only' } });
          return;
        }
        if (!guard(request, res, true)) return;
        let body;
        try {
          body = await readJson(request);
        } catch (error) {
          json(res, error.status ?? 400, { error: { code: 'bad-request', message: String(error.message) } });
          return;
        }
        const settings = currentSettings();
        if (!settings || typeof settings.mutate !== 'function') {
          json(res, 503, { error: { code: 'settings-unavailable', message: 'dsh-multi-key: no settings service is mounted, so configuration cannot be written' } });
          return;
        }
        const ops = Array.isArray(body.ops) ? body.ops : undefined;
        if (!ops || ops.length === 0) {
          json(res, 400, { error: { code: 'bad-request', message: 'dsh-multi-key: body must carry a non-empty ops array' } });
          return;
        }
        if (!Number.isInteger(body.revision) || body.revision < 0) {
          json(res, 400, { error: { code: 'revision-required', message: 'Read the current settings revision before saving.' } });
          return;
        }
        const revision = body.revision;
        try {
          await settings.mutate(deps.namespace, ops, revision);
        } catch (error) {
          settingsFailure(res, error);
          return;
        }
        onDirty();
        json(res, 200, await stateSnapshot());
      },
    },

    {
      kind: 'exact',
      path: `${BASE}/keys`,
      async handler(request, res) {
        if (request.method !== 'POST' && request.method !== 'DELETE') {
          json(res, 405, { error: { code: 'method', message: 'POST or DELETE only' } });
          return;
        }
        if (!guard(request, res, true)) return;
        let body;
        try {
          body = await readJson(request);
        } catch (error) {
          json(res, error.status ?? 400, { error: { code: 'bad-request', message: String(error.message) } });
          return;
        }
        const ref = typeof body.ref === 'string' ? body.ref.trim() : '';
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(ref)) {
          json(res, 400, { error: { code: 'bad-ref', message: 'dsh-multi-key: ref must be a POSIX-identifier-shaped name such as DSH_MK_HAJIMI_1' } });
          return;
        }
        try {
          if (request.method === 'DELETE') {
            await secrets.remove(ref);
            store.forgetRef(ref);
            onDirty();
            json(res, 200, { ok: true, ref, removed: true });
            return;
          }
          const value = typeof body.value === 'string' ? body.value.trim() : '';
          if (value === '') {
            json(res, 400, { error: { code: 'empty-value', message: 'dsh-multi-key: an empty key cannot be stored; use DELETE to remove one' } });
            return;
          }
          if (value.length > 4096) {
            json(res, 400, { error: { code: 'value-too-long', message: 'dsh-multi-key: that does not look like an API key' } });
            return;
          }
          await secrets.set(ref, value);
          // Remember only the suffix — the value itself is never persisted by
          // this plugin, and never returned by this route.
          store.setTail(ref, keyTail(value, runtime().config.security.tailChars));
          onDirty();
          json(res, 200, { ok: true, ref, tail: store.tailOf(ref) });
        } catch (error) {
          json(res, 400, {
            error: {
              code: 'credential-rejected',
              message: error instanceof Error ? error.message : String(error),
            },
          });
        }
      },
    },

    {
      kind: 'exact',
      path: `${BASE}/keys/reveal`,
      async handler(request, res) {
        if (request.method !== 'POST') {
          json(res, 405, { error: { code: 'method', message: 'POST only' } });
          return;
        }
        if (!guard(request, res, true)) return;
        const rt = runtime();
        if (!rt.config.security.revealEnabled) {
          json(res, 403, {
            error: {
              code: 'reveal-disabled',
              message: 'dsh-multi-key: revealing a full key is disabled. Enable it in the plugin settings if you need it; it hands the plaintext to anything that can reach this loopback port.',
            },
          });
          return;
        }
        let body;
        try {
          body = await readJson(request);
        } catch (error) {
          json(res, error.status ?? 400, { error: { code: 'bad-request', message: String(error.message) } });
          return;
        }
        const ref = typeof body.ref === 'string' ? body.ref.trim() : '';
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(ref)) {
          json(res, 400, { error: { code: 'bad-ref', message: 'dsh-multi-key: invalid ref' } });
          return;
        }
        try {
          const value = await secrets.get(ref);
          if (value === undefined) {
            json(res, 404, { error: { code: 'not-found', message: `dsh-multi-key: ${ref} is not stored` } });
            return;
          }
          logger?.warn?.(`[dsh-multi-key] revealed the full value of ${ref} to a local UI request`);
          json(res, 200, { ok: true, ref, value, length: value.length });
        } catch (error) {
          json(res, 400, { error: { code: 'credential-unreadable', message: error instanceof Error ? error.message : String(error) } });
        }
      },
    },

    {
      kind: 'exact',
      path: `${BASE}/keys/state`,
      async handler(request, res) {
        if (request.method !== 'POST') {
          json(res, 405, { error: { code: 'method', message: 'POST only' } });
          return;
        }
        if (!guard(request, res, true)) return;
        let body;
        try {
          body = await readJson(request);
        } catch (error) {
          json(res, error.status ?? 400, { error: { code: 'bad-request', message: String(error.message) } });
          return;
        }

        // Two independent switches, both of which the user is entitled to throw
        // by hand:
        //
        //   `enabled` — whether the key takes part in rotation at all. It lives
        //               in the configuration, so it is written through the
        //               settings service like every other pool edit.
        //   `state`   — whether the key is *believed* to work. It lives in the
        //               runtime store and is recorded as an assertion, so an
        //               elapsed cooldown cannot quietly undo it.
        const pool = runtime().config.pools[body.pool];
        if (!pool) {
          json(res, 404, { error: { code: 'no-such-pool', message: `dsh-multi-key: no pool "${body.pool}"` } });
          return;
        }
        const index = pool.entries.findIndex((entry) => entry.ref === body.ref);
        if (index < 0) {
          json(res, 404, { error: { code: 'no-such-key', message: `dsh-multi-key: pool "${pool.id}" has no key ${String(body.ref)}` } });
          return;
        }

        if (body.state !== undefined && !['healthy', 'unreachable', 'exhausted'].includes(body.state)) {
          json(res, 400, { error: { code: 'bad-state', message: 'state must be healthy, unreachable or exhausted' } });
          return;
        }
        if (body.dailyAt !== undefined && !isDailyTime(body.dailyAt)) {
          json(res, 400, { error: { code: 'bad-time', message: 'dailyAt must be a local HH:MM time' } });
          return;
        }
        if (typeof body.enabled === 'boolean') {
          const settings = currentSettings();
          if (!settings || typeof settings.mutate !== 'function') {
            json(res, 503, { error: { code: 'settings-unavailable', message: 'dsh-multi-key: no settings service is mounted, so key state cannot be written' } });
            return;
          }
          if (!Number.isInteger(body.revision) || body.revision < 0) {
            json(res, 400, { error: { code: 'revision-required', message: 'Read the current settings revision before saving.' } });
            return;
          }
          try {
            await settings.mutate(
              deps.namespace,
              [{ op: 'set', path: ['pools', pool.id, 'entries', index, 'enabled'], value: body.enabled }],
              Number.isFinite(body.revision) ? body.revision : undefined,
            );
          } catch (error) {
            settingsFailure(res, error);
            return;
          }
          onDirty();
        }

        if (typeof body.state === 'string' && body.state !== '') {
          const state = store.pool(pool.id);
          if (body.state === 'healthy') {
            setManualStateEveryModel(state, body.ref, 'healthy', { now: Date.now() });
          } else if (body.state === 'unreachable' || body.state === 'exhausted') {
            // `minutes` bounds the assertion; 0 or absent means until cleared.
            const minutes = Number.isFinite(body.minutes) ? Math.max(0, body.minutes) : 0;
            const now = Date.now();
            setManualStateEveryModel(state, body.ref, body.state, {
              now,
              until: body.dailyAt ? nextDailyAt(body.dailyAt, now) : minutes > 0 ? now + minutes * 60000 : 0,
              reason: typeof body.reason === 'string' && body.reason !== '' ? body.reason : 'manual',
            });
          } else {
            json(res, 400, {
              error: {
                code: 'bad-state',
                message: 'dsh-multi-key: state must be "healthy", "unreachable" or "exhausted"',
              },
            });
            return;
          }
          onDirty();
        }

        json(res, 200, await stateSnapshot());
      },
    },

    {
      kind: 'exact',
      path: `${BASE}/test`,
      async handler(request, res) {
        if (request.method !== 'POST') {
          json(res, 405, { error: { code: 'method', message: 'POST only' } });
          return;
        }
        if (!guard(request, res, true)) return;
        let body;
        try {
          body = await readJson(request);
        } catch (error) {
          json(res, error.status ?? 400, { error: { code: 'bad-request', message: String(error.message) } });
          return;
        }
        const rt = runtime();
        const pool = rt.config.pools[body.pool];
        if (!pool) {
          json(res, 404, { error: { code: 'no-such-pool', message: `dsh-multi-key: no pool "${body.pool}"` } });
          return;
        }
        const entry = pool.entries.find((candidate) => candidate.ref === body.ref);
        if (!entry) {
          json(res, 404, { error: { code: 'no-such-key', message: `dsh-multi-key: pool "${pool.id}" has no key ${String(body.ref)}` } });
          return;
        }
        // Configuration is checked before capability: "this key has no value
        // stored" is the actionable problem, and reporting "no model" first
        // would send the user chasing the wrong thing.
        let value;
        try {
          value = await secrets.get(entry.ref);
        } catch (error) {
          json(res, 400, { error: { code: 'credential-unreadable', message: String(error?.message ?? error) } });
          return;
        }
        if (value === undefined) {
          json(res, 400, { error: { code: 'not-configured', message: `dsh-multi-key: ${entry.ref} is not stored` } });
          return;
        }
        const model = typeof body.model === 'string' && body.model !== ''
          ? body.model
          : pool.probeModel || await deps.resolveModelFor(pool);
        if (!model) {
          json(res, 400, { error: { code: 'no-model', message: `dsh-multi-key: no model available to probe provider "${pool.provider}"` } });
          return;
        }
        if (testingPools.has(pool.id)) {
          json(res, 429, { error: { code: 'test-busy', message: 'A test is already running for this pool; wait for it to finish.' } }); return;
        }
        testingPools.add(pool.id);
        const retry = retryForPool(rt.config, pool);
        const healthState = poolStateForModel(store.pool(pool.id), retry, model);
        const stateVersion = keyStateOf(healthState, entry.ref).healthRevision;
        const controller = new AbortController();
        const abort = () => controller.abort();
        res.on('close', abort);
        let result;
        try {
          result = await probeKey(
            { llm: deps.llm, scope: dispatcher.scope, scopeFor: dispatcher.scopeFor?.bind(dispatcher) },
            pool,
            entry,
            value,
            { model, maxTokens: rt.config.probe.maxTokens, timeoutMs: rt.config.probe.timeoutMs, signal: controller.signal },
          );
        } finally { testingPools.delete(pool.id); res.removeListener('close', abort); }
        // Record the outcome so the panel's row state and the next rotation
        // agree with what the user just saw. This is the only place a
        // single-key test records state; `pollPool` records its own.
        deps.recordProbe?.(pool.id, entry.ref, { ...result, stateVersion }, model);
        onDirty();
        json(res, 200, {
          ok: result.outcome === PROBE_OK,
          ref: entry.ref,
          name: entry.name,
          model,
          ...result,
          testedAt: Date.now(),
        });
      },
    },

    {
      kind: 'exact',
      path: `${BASE}/poll`,
      async handler(request, res) {
        if (request.method !== 'GET' && request.method !== 'POST') {
          json(res, 405, { error: { code: 'method', message: 'GET or POST only' } });
          return;
        }
        if (!guard(request, res, true)) return;
        const url = new URL(request.url ?? BASE, 'http://localhost');
        let poolId = url.searchParams.get('pool') ?? '';
        let requestedModel = url.searchParams.get('model') ?? '';
        if (request.method === 'POST') {
          try {
            const body = await readJson(request);
            if (typeof body.pool === 'string') poolId = body.pool;
            if (typeof body.model === 'string') requestedModel = body.model;
          } catch (error) {
            json(res, error.status ?? 400, { error: { code: 'bad-request', message: String(error.message) } });
            return;
          }
        }
        const rt = runtime();
        const ids = poolId === '' || poolId === '*'
          ? Object.values(rt.config.pools).filter((pool) => pool.enabled && pool.entries.length > 0).map((pool) => pool.id)
          : [poolId];
        if (ids.length === 0) {
          json(res, 400, { error: { code: 'no-pools', message: 'dsh-multi-key: no enabled pool to poll' } });
          return;
        }
        if (!rt.config.pools[ids[0]]) {
          json(res, 404, { error: { code: 'no-such-pool', message: `dsh-multi-key: no pool "${ids[0]}"` } });
          return;
        }
        // The model is resolved before the stream opens, so "no model" is a
        // plain JSON refusal rather than an error frame in the middle of a
        // stream the panel has already started rendering.
        const models = new Map(await Promise.all(ids.map(async (id) => [id,
           requestedModel || rt.config.pools[id].probeModel || await deps.resolveModelFor(rt.config.pools[id]),
        ])));
        const missingModel = ids.find((id) => !models.get(id));
        if (missingModel) {
          json(res, 400, {
            error: {
              code: 'no-model',
              message: `dsh-multi-key: no model available to probe provider "${rt.config.pools[missingModel].provider}"`,
            },
          });
          return;
        }
        if (ids.some((id) => testingPools.has(id))) {
          json(res, 429, { error: { code: 'test-busy', message: 'A test is already running for this pool; wait for it to finish.' } }); return;
        }
        ids.forEach((id) => testingPools.add(id));
        const stream = sse(res, request);
        const controller = new AbortController();
        const abort = () => controller.abort();
        res.on('close', abort);
        const combined = [];
        try {
          for (const id of ids) {
            for await (const frame of pollPool(
              {
                llm: deps.llm,
                 scope: dispatcher.scope,
                 scopeFor: dispatcher.scopeFor?.bind(dispatcher),
                secrets,
                store,
                runtime,
                onDirty,
                logger,
              },
              id,
              { signal: controller.signal, model: models.get(id) },
            )) {
              if (frame.type === 'summary') combined.push(frame);
              if (!stream.send(frame.type, frame)) { controller.abort(); break; }
            }
            if (controller.signal.aborted) break;
          }
          const report = {
            at: Date.now(),
            aborted: controller.signal.aborted,
            pools: combined,
          };
          deps.setPollReport?.(report);
          stream.send('done', report);
        } catch (error) {
          stream.send('error', { code: 'poll-failed', message: error instanceof Error ? error.message : String(error) });
        } finally {
          ids.forEach((id) => testingPools.delete(id));
          res.removeListener('close', abort);
          stream.end();
        }
      },
    },
  ];
}

/** Diagnostic helper: the token a caller should send to prove it is the plugin UI. */
export const UI_HEADER = 'x-dsh-multi-key';
