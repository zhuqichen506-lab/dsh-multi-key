// dsh-multi-key — host half.
//
// Multiple API keys for one provider route, with seamless failover.
//
// The extension points this plugin uses, and why each one:
//
//   credentials.resolve  — patched so a request's credential can be chosen per
//                          attempt while `options.provider` stays untouched.
//   llm/stream           — the documented waterfall around every model call;
//                          where rotation actually happens.
//   agent/request-finish — where the fallback model is armed when every key in
//                          a pool has failed inside the current attempt.
//   agent/request        — tags the retry's call config with a private marker;
//                          it never changes provider/model (0.3.0+ rejects that).
//   llm.prepareCall      — patched so the marked retry binds its adapter to
//                          the fallback route; the host logs that route and
//                          owns its replay state, while the session selection
//                          stays untouched for the next step.
//   settings.mutate      — the sanctioned write path for live configuration;
//                          lands in the profile patch and survives upgrades.
//   webServer.register   — the browser half's data channel (see lib/bridge.js
//                          for why a bundled plugin cannot use `host.call`).
//
// Everything registered here is an effect with a disposer, so unloading the
// plugin — or a config reload — leaves no patch, listener, route or timer
// behind.
import { resolveConfig, indexPools, plain, retryForPool, NS, DEFAULT_TAIL_CHARS } from './lib/config.js';
import { StateStore } from './lib/store.js';
import { createSecretStore } from './lib/secrets.js';
import { Dispatcher, MARKER } from './lib/dispatch.js';
import { createRoutes } from './lib/bridge.js';
import { recordProbeForModel, reconcileKeys, sweepCooldowns, isAvailable, keyStateOf, poolStateForModel } from './lib/pool.js';
import { bestEffortAsync } from './lib/util.js';

export const name = 'dsh-multi-key';

/** `llm` is required (both listeners exist only for it); the rest are optional. */
export const inject = ['llm'];

export { Config } from './lib/config.js';
export { MARKER } from './lib/dispatch.js';

/** How long a status change waits before it is written to disk. */
const PERSIST_DEBOUNCE_MS = 750;

/** A fallback arming record older than this is stale and must not hijack a request. */
const FALLBACK_TTL_MS = 120000;

/**
 * Private marker attached to one `agent/request` result. The host's
 * `prepareRequest()` rejects provider/model changes from that (deprecated)
 * waterfall, so the fallback route is substituted later in the patched
 * `llm.prepareCall`, before the adapter is validated and bound.
 */
const FALLBACK_ROUTE = Symbol('dsh-multi-key:fallback-route');

/** Resolve the model of the finished request across host versions. */
function failedRequestModel(payload) {
  const fromConfig = payload?.config?.model;
  if (typeof fromConfig === 'string' && fromConfig !== '') return fromConfig;
  try {
    const header = payload?.agent?.session?.requestHeader?.();
    const model = header?.config?.model;
    if (typeof model === 'string' && model !== '') return model;
  } catch {
    // session may be closing or not readable in a test double
  }
  try {
    const current = payload?.agent?.model?.current?.();
    if (typeof current?.model === 'string' && current.model !== '') return current.model;
  } catch {
    // selection projection unavailable
  }
  return typeof payload?.model === 'string' && payload.model !== '' ? payload.model : undefined;
}

/** Requests whose fallback has been armed, keyed by `${sessionId}:${turn}:${step}`. */
export function apply(ctx, config = {}) {
  const logger = ctx.logger ?? console;
  const namespace = ctx.fiber?.entry?.options?.id ?? NS;
  const pendingFallback = new Map();
  const usedFallback = new Map();

  // ------------------------------------------------------- session routes
  //
  // Which provider route each conversation last called. The status panel uses
  // it to show only the pool the conversation's model actually belongs to
  // instead of every pool on the machine. It is a hint, not durable state: a
  // forgotten entry costs one unanswered question ("which pool?"), never a
  // wrong key.

  const sessionRoutes = new Map();
  const SESSION_ROUTE_LIMIT = 256;

  function noteSessionRoute(options) {
    const sessionId = typeof options?.sessionId === 'string' ? options.sessionId : '';
    const provider = typeof options?.provider === 'string' ? options.provider : '';
    if (sessionId === '' || provider === '') return;
    const previous = sessionRoutes.get(sessionId);
    if (previous && previous.provider === provider && previous.model === (options.model ?? '')) return;
    sessionRoutes.set(sessionId, { provider, model: typeof options.model === 'string' ? options.model : '', at: Date.now() });
    for (const key of sessionRoutes.keys()) {
      if (sessionRoutes.size <= SESSION_ROUTE_LIMIT) break;
      sessionRoutes.delete(key);
    }
    fireStatusChange();
  }

  // ---------------------------------------------------------------- runtime
  //
  // The loader does NOT hand `apply` an immutable config. A volatile-only
  // change is committed by mutating the existing `Volatile` boxes in place and
  // then emitting `loader/volatile-update` — the plugin is not remounted and
  // the config object keeps its identity. Memoizing on object identity would
  // therefore pin the first generation forever, so the memo key is the *content*
  // of the unwrapped snapshot instead. Unwrapping a handful of fields and
  // stringifying the result is cheap next to a model request.

  let runtimeCache = null;
  let lastConfigKey = '';
  let lastCatalog = [];
  let lastError = '';

  /** Registered provider routes, for the pickers and for probe defaults. */
  function providerCatalog() {
    const llm = ctx.get('llm');
    if (!llm) return [];
    const rows = [];
    const seen = new Set();
    const push = (list, idOf, nameOf) => {
      if (!Array.isArray(list)) return;
      for (const item of list) {
        const id = idOf(item);
        if (typeof id !== 'string' || id === '' || seen.has(id)) continue;
        seen.add(id);
        rows.push({ id, name: nameOf(item), models: [] });
      }
    };
    try {
      push(llm.listProviders?.(), (item) => item?.id, (item) => item?.name ?? item?.id);
    } catch {
      // A newer or older core may not expose this listing; the configurable
      // provider directory below is the fallback source.
    }
    try {
      push(llm.listConfigurableProviders?.(), (item) => item?.provider, (item) => item?.displayName ?? item?.provider);
    } catch {
      // same
    }
    return rows;
  }

  /** Provider routes with their model ids, for the pickers. */
  async function providerCatalogWithModels() {
    const llm = ctx.get('llm');
    // Refresh provider routes here: this runs on an explicit UI request, so it
    // is allowed to be slower than the hot path.
    const base = providerCatalog();
    if (!llm?.listModels) {
      lastCatalog = base;
      return base;
    }
    await Promise.all(base.map(async (row) => {
      row.models = await bestEffortAsync(async () => {
        const models = await llm.listModels(row.id);
        return Array.isArray(models)
          ? models.map((model) => ({ id: model?.id ?? '', name: model?.name ?? model?.id ?? '' }))
            .filter((model) => model.id !== '')
          : [];
      }, []);
    }));
    lastCatalog = base;
    return base;
  }

  /**
   * Some model for one provider route, so a probe has something to call.
   *
   * `runtime()` builds its `defaultModelByProvider` map from whatever the
   * catalog currently holds, and the catalog is empty until the first picker or
   * probe asks for it — so a probe must be able to populate it on demand.
   * Fetching here rather than at activation keeps a network round trip out of
   * the boot path.
   *
   * @param {string} provider - the provider route.
   * @returns {Promise<string>} a model id, or `''` when none is known.
   */
  async function modelForProvider(provider) {
    const known = runtime().defaultModelByProvider.get(provider);
    if (known) return known;
    const catalog = await providerCatalogWithModels();
    const model = catalog.find((row) => row.id === provider)?.models?.[0]?.id ?? '';
    if (model !== '') {
      // Fold the fresh catalog into the next runtime generation.
      lastConfigKey = '';
      runtimeCache = null;
    }
    return model;
  }

  function buildRuntime(snapshot, catalog) {
    const resolved = resolveConfig(snapshot);
    const index = indexPools(resolved);
    // A probe needs *some* model for the provider. The first model the adapter
    // advertises is the least surprising default; a poll can override it.
    const defaultModelByProvider = new Map();
    for (const row of catalog) {
      const models = row?.models ?? [];
      if (models.length > 0) defaultModelByProvider.set(row.id, models[0].id);
    }
    return { config: resolved, index, defaultModelByProvider };
  }

  // Providers resolve their own fixed ref, not the ref of the next pool entry.
  // Read only the public directory/settings projection; never change their route.
  function credentialRefsFor(provider) {
    const llm = ctx.get('llm');
    const settings = ctx.get('settings');
    const directory = llm?.listConfigurableProviders?.() ?? [];
    const row = directory.find((item) => item.provider === provider);
    if (!row) return [];
    const descriptor = settings?.describe?.({ redactSecrets: true })?.find((item) => item.ns === row.settingsNs);
    let value = descriptor?.value;
    for (const part of row.settingsPath ?? []) value = value?.[part];
    const ref = value?.apiKeyEnv;
    return typeof ref === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(ref) ? [ref] : [];
  }

  /**
   * The current runtime, rebuilt only when the unwrapped configuration actually
   * differs from the last generation.
   *
   * @returns {{config: object, index: object, defaultModelByProvider: Map<string,string>}}
   */
  function runtime() {
    const snapshot = plain(config) ?? {};
    let key;
    try {
      key = JSON.stringify(snapshot);
    } catch {
      key = '';
    }
    if (runtimeCache && key === lastConfigKey && key !== '') return runtimeCache;
    lastConfigKey = key;
    try {
      runtimeCache = buildRuntime(snapshot, lastCatalog);
      lastError = '';
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      logger.error?.(`[dsh-multi-key] configuration is unusable, running inert: ${lastError}`);
      runtimeCache = buildRuntime({}, []);
    }
    return runtimeCache;
  }

  function invalidateRuntime() {
    lastConfigKey = '';
    runtimeCache = null;
    fireStatusChange();
  }

  // ------------------------------------------------------------------ state

  const store = new StateStore();

  let persistTimer;
  const persist = () => {
    store.touch();
    if (persistTimer !== undefined) return;
    persistTimer = setTimeout(() => {
      persistTimer = undefined;
      const result = store.flush();
      if (!result.ok) logger.warn?.(`[dsh-multi-key] could not persist state: ${result.error}`);
    }, PERSIST_DEBOUNCE_MS);
    if (typeof persistTimer.unref === 'function') persistTimer.unref();
  };

  ctx.effect(() => () => {
    if (persistTimer !== undefined) {
      clearTimeout(persistTimer);
      persistTimer = undefined;
    }
    store.flush();
  }, 'dsh-multi-key: flush state on dispose');

  // Status listeners let the SSE route push instead of only polling.
  const statusListeners = new Set();
  function fireStatusChange() {
    for (const listener of statusListeners) {
      try {
        listener();
      } catch {
        // a broken listener must not break the broadcast
      }
    }
  }

  let pollReport = null;

  // ------------------------------------------------------------- dispatcher

  // Resolve the backend lazily. Optional services can arrive after this plugin.
  let backend;
  let backendService;
  function secretBackend() {
    const service = ctx.get('credentials');
    if (!backend || service !== backendService) {
      backendService = service;
      backend = createSecretStore({ credentials: service });
    }
    return backend;
  }
  const secrets = {
    get kind() { return secretBackend().kind; },
    get: (ref) => secretBackend().get(ref),
    set: (ref, value) => secretBackend().set(ref, value),
    remove: (ref) => secretBackend().remove(ref),
    describe: (ref) => secretBackend().describe(ref),
  };
  const dispatcher = new Dispatcher({
    runtime,
    secrets,
    store,
    credentialRefsFor,
    stream: (options) => ctx.get('llm').stream(options),
    onDirty: persist,
    onEvent: (event) => {
      if (event.type === 'switch') {
        logger.warn?.(
          `[dsh-multi-key] ${event.pool}: key ${event.ref} failed (${event.code || event.class})`
          + `${event.willRetry ? '; trying the next key' : '; no key left in this pool'}`,
        );
      }
      if (event.type === 'request-failure') {
        // Strict allowlist: never log provider prose (may contain secrets),
        // messages, tool arguments, headers or full credential references.
        logger.warn?.('[dsh-multi-key] request failure ' + JSON.stringify({
          provider: event.provider, model: event.model, code: event.code,
          status: event.status, elapsedMs: event.elapsedMs, idleMs: event.idleMs,
          currentAttemptHadContent: event.yieldedContent,
          timeoutSource: event.timeoutSource,
        }));
      }
      fireStatusChange();
    },
    logger,
  });

  // Queued capacity waits own ref'd timers. They belong to this activation and
  // must be resolved before the host tears the plugin's services down.
  ctx.effect(() => () => dispatcher.dispose(), 'dsh-multi-key: dispose dispatcher');

  // ------------------------------------------------- patch credentials.resolve
  //
  // Installed through an effect, so a config reload, a plugin disable or HMR
  // always restores the original function. The patch replaces the property with
  // a bound function rather than wrapping the existing value, so the restore is
  // exact.

  ctx.inject(['credentials'], (credentialCtx) => {
    credentialCtx.effect(() => {
      const credentials = credentialCtx.credentials ?? credentialCtx.get('credentials');
      if (!credentials || typeof credentials.resolve !== 'function') {
        logger.debug?.('[dsh-multi-key] no credentials service; keys will use the sealed-file backend');
        return () => {};
      }
      const original = credentials.resolve;
      const resolver = (ref) => dispatcher.resolver(ref, original.bind(credentials));
      resolver.__dshMultiKeyOriginal = original;
      try {
        credentials.resolve = resolver;
      } catch (error) {
        logger.warn?.(`[dsh-multi-key] could not patch credentials.resolve: ${error instanceof Error ? error.message : String(error)}`);
        return () => {};
      }
      return () => {
        const current = credentials.resolve;
        // Cordis wraps service methods in a traceable proxy, so identity must
        // compare the marker too (the wrapper is not returned by reference).
        if (current === resolver || current?.__dshMultiKeyOriginal === original) credentials.resolve = original;
      };
    }, 'dsh-multi-key: patch credentials.resolve');
  });

  // ------------------------------------------------- patch llm.prepareCall
  //
  // 0.3.0+ freezes provider/model/reasoningEffort at step preparation and
  // rejects an `agent/request` listener that changes them. For the one retry
  // armed by `agent/request-finish`, the marked config is therefore rewritten
  // here, before `prepareCall` validates controls and binds the adapter. The
  // host's logged request header, assistant source and replay ownership then
  // belong to the fallback route; the session's own model selection is not
  // modified. Restored on dispose like the credentials patch.

  ctx.effect(() => {
    const llm = ctx.get('llm');
    if (!llm || typeof llm.prepareCall !== 'function') return () => {};
    const original = llm.prepareCall;
    const prepare = function prepareCallWithFallback(config, signal, configure) {
      const armed = config && typeof config === 'object' ? config[FALLBACK_ROUTE] : undefined;
      if (!armed) return original.call(this, config, signal, configure);
      const { [FALLBACK_ROUTE]: _route, ...rest } = config;
      const routed = { ...rest, provider: armed.provider, model: armed.model };
      const userConfigure = typeof configure === 'function' ? configure : undefined;
      const adapt = (controls, model) => {
        const proposed = userConfigure ? userConfigure(controls, model) : controls;
        if (proposed?.reasoningEffort === undefined) return proposed;
        const supported = Array.isArray(model?.reasoning?.efforts)
          && model.reasoning.efforts.some((item) => item?.id === proposed.reasoningEffort);
        return supported ? proposed : { ...proposed, reasoningEffort: undefined };
      };
      return original.call(this, routed, signal, adapt);
    };
    prepare.__dshMultiKeyOriginal = original;
    try {
      llm.prepareCall = prepare;
    } catch (error) {
      logger.warn?.(`[dsh-multi-key] could not patch llm.prepareCall: ${error instanceof Error ? error.message : String(error)}`);
      return () => {};
    }
    return () => {
      const current = llm.prepareCall;
      if (current === prepare || current?.__dshMultiKeyOriginal === original) llm.prepareCall = original;
    };
  }, 'dsh-multi-key: patch llm.prepareCall');

  // ------------------------------------------------------- llm/stream rotation

  ctx.effect(() => ctx.on('llm/stream', (options, next) => {
    // Our own nested call must never be re-wrapped.
    if (options?.[MARKER]) return next();
    noteSessionRoute(options);
    const rt = runtime();
    const pool = rt.index.byProvider.get(options?.provider);
    if (!pool || !pool.enabled || pool.entries.length === 0) return next();
    return dispatcher.rotate(options, pool, next);
  }), 'dsh-multi-key: llm/stream');

  // ------------------------------------------------ agent/request-finish retry

  ctx.effect(() => ctx.on('agent/request-finish', (payload, next) => {
    // `agent/request-finish` runs for every finished attempt, including clean
    // completions and user cancellations. Only a terminal error finish may arm
    // the fallback retry; everything else must pass through via `next()`.
    if (payload?.reason?.kind !== 'error') return next();
    const rt = runtime();
    const fallback = rt.config.fallbackModel;
    if (!fallback.enabled || fallback.provider === '' || fallback.model === '') return next();
    const provider = payload?.config?.provider ?? '';
    const pool = rt.index.byProvider.get(provider);
    if (!pool) return next();
    const key = `${payload?.agent?.id ?? 'session'}:${payload?.turn}:${payload?.step}`;
    if (usedFallback.has(key) || payload?.signal?.aborted) return next();
    // Only step in once this pool's own keys are spent. While a key is still
    // usable, the stream layer owns the decision.
    const retry = retryForPool(rt.config, pool);
    const state = poolStateForModel(store.pool(pool.id), retry, failedRequestModel(payload));
    const now = Date.now();
    sweepCooldowns(state, retry, now);
    const usable = pool.entries.some((entry) => isAvailable(entry, keyStateOf(state, entry.ref), now, retry));
    if (usable) return next();

    // Arm the fallback for this exact step and authorize a retry. `next()` is
    // deliberately not called: the retry decision is ours, and delegating would
    // let a provider retry policy spend its budget on a pool we know is spent.
    pendingFallback.set(key, { at: now, provider: fallback.provider, model: fallback.model });
    usedFallback.set(key, now);
    logger.warn?.(
      `[dsh-multi-key] pool "${pool.id}" has no usable key left; falling back to ${fallback.provider}/${fallback.model} (turn ${payload?.turn} step ${payload?.step})`,
    );
    fireStatusChange();
    return Promise.resolve({ kind: 'retry' });
  }), 'dsh-multi-key: agent/request-finish');

  // --------------------------------------------------- agent/request fallback
  //
  // Registered after the retry is armed, this marks the re-run's call config
  // for the patched `llm.prepareCall`. It deliberately keeps the step's
  // provider/model/reasoningEffort untouched: 0.3.0 treats a change here as an
  // error. The arming record is single-use and ignored when it goes stale.

  ctx.effect(() => ctx.on('agent/request', (payload, next) => next().then((callConfig) => {
    const key = `${payload?.agent?.id ?? 'session'}:${payload?.turn}:${payload?.step}`;
    const armed = pendingFallback.get(key);
    if (!armed) return callConfig;
    pendingFallback.delete(key);
    if (Date.now() - armed.at > FALLBACK_TTL_MS) return callConfig;
    if (callConfig.provider === armed.provider && callConfig.model === armed.model) return callConfig;
    logger.warn?.(`[dsh-multi-key] routing turn ${payload?.turn} step ${payload?.step} to fallback ${armed.provider}/${armed.model}`);
    return { ...callConfig, [FALLBACK_ROUTE]: { provider: armed.provider, model: armed.model } };
  })), 'dsh-multi-key: agent/request fallback');

  // -------------------------------------------------------------- HTTP routes
  //
  // The bridge is registered through `ctx.inject(['webServer'], …)` rather than
  // `ctx.get('webServer')` inside a plain effect.
  //
  // This is not a style preference. `ctx.get` is a one-shot read: if the service
  // has not been provided yet at the moment `apply` runs, it returns `undefined`
  // and this plugin would conclude "there is no web server" and never try again.
  // The plugin still reports as running, the panel still loads, and every route
  // answers 404 — with the only trace being a `debug` line nobody reads. That is
  // exactly how this shipped and failed once.
  //
  // `ctx.inject` is declarative: the callback runs when `webServer` is available
  // and runs again if it comes back, so boot order stops mattering. The callback
  // receives a context on which `webServer` is typed as present.
  ctx.inject(['webServer'], (webCtx) => {
    const routes = createRoutes({
      namespace,
      runtime,
      store,
      secrets,
      dispatcher,
      llm: ctx.get('llm'),
      get settings() { return ctx.get('settings'); },
      logger,
      onDirty: persist,
      onStatusChange: (listener) => {
        statusListeners.add(listener);
        return () => statusListeners.delete(listener);
      },
      providerCatalog: providerCatalogWithModels,
      resolveModelFor: (pool) => modelForProvider(pool.provider),
      recordProbe: (poolId, ref, result, model) => {
        const rt = runtime();
        recordProbeForModel(store.pool(poolId), ref, result, Date.now(), retryForPool(rt.config, poolId), model);
        persist();
      },
      pollReport: () => pollReport,
      setPollReport: (report) => { pollReport = report; },
      sessionModel: (sessionId) => sessionRoutes.get(sessionId) ?? null,
      lastError: () => lastError,
      maxKeysPerPool: 64,
    });

    // Registration is itself an effect on the injected context, so the routes are
    // released if this plugin unloads *or* if the web server is torn down and
    // re-provided — in which case the callback simply runs again.
    webCtx.effect(() => {
      // `webCtx.webServer` is the injected property; `get` is the fallback for a
      // context that exposes services only through the lookup. Both are checked
      // rather than assumed, because reading `undefined.register` here would
      // throw inside the effect and be reported as a mysterious activation
      // failure instead of a missing service.
      const server = webCtx.webServer ?? webCtx.get?.('webServer') ?? ctx.get('webServer');
      if (!server || typeof server.register !== 'function') {
        logger.warn?.('[dsh-multi-key] the web server was injected but exposes no register(); the panel will report the bridge as unavailable');
        return () => {};
      }
      const registered = [];
      try {
        for (const route of routes) {
          const dispose = server.register(route);
          if (typeof dispose !== 'function') {
          // A registration that hands back no disposer cannot be undone, so it
          // is treated as a failure rather than banked and forgotten.
            throw new Error(`[dsh-multi-key] webServer.register returned no disposer for ${route.path}`);
          }
          registered.push(dispose);
        }
      } catch (error) {
        for (const dispose of registered.reverse()) {
          try { dispose(); } catch { /* continue rolling back the other routes */ }
        }
        throw error;
      }
      // `info`, not `debug`: the one time this went wrong, the evidence was a
      // log line nobody could see.
      logger.info?.(`[dsh-multi-key] bridge ready: ${registered.length} routes on the web server`);
      return () => {
        for (const dispose of registered.splice(0)) {
          try {
            dispose();
          } catch {
            // a route already gone is not an error
          }
        }
      };
    }, 'dsh-multi-key: bridge routes');
  });

  // ------------------------------------------------------------ settings page

  ctx.inject(['settings'], (sctx) => {
    const settings = sctx.get('settings');
    if (typeof settings?.configure !== 'function') return;
    // The plugin ships its own page, so the generated form is suppressed. The
    // values still live in the entry's volatile Config; only the presentation
    // moves to our panel. Registering the policy on a child context names the
    // fiber it belongs to, so a late-mounting Settings service still picks it up.
    sctx.effect(() => settings.configure({ auto: false }, ctx.fiber), 'dsh-multi-key: page policy');
  });

  // ------------------------------------------------------------ config reload

  ctx.effect(() => ctx.on('loader/volatile-update', () => {
    invalidateRuntime();
    // Reconcile per-pool key state with the configured keys, so a removed key
    // does not linger in the panel or the counters. The config is read AFTER
    // invalidation, so the new generation is the one reconciled against.
    const rt = runtime();
    let changed = false;
    for (const pool of Object.values(rt.config.pools)) {
      const state = store.pool(pool.id);
      const before = Object.keys(state.keys).length;
      reconcileKeys(pool, state);
      if (Object.keys(state.keys).length !== before) changed = true;
      changed = true; // a config change is always worth persisting
    }
    if (changed) persist();
  }), 'dsh-multi-key: volatile-update');

  // ---------------------------------------------------- prune stale fallbacks

  ctx.effect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      for (const [key, armed] of pendingFallback) {
        if (now - armed.at > FALLBACK_TTL_MS) pendingFallback.delete(key);
      }
      for (const [key, at] of usedFallback) {
        if (now - at > FALLBACK_TTL_MS) usedFallback.delete(key);
      }
    }, 60000);
    if (typeof timer.unref === 'function') timer.unref();
    return () => clearInterval(timer);
  }, 'dsh-multi-key: prune arming records');

  // -------------------------------------------------- coalesce cooldown expiry

  ctx.effect(() => {
    // The dispatcher records state transitions; this sweep makes an elapsed
    // cooldown visible in the panel even when no request is in flight.
    const timer = setInterval(() => {
      const rt = runtime();
      if (Object.keys(rt.config.pools).length === 0) return;
      let changed = false;
      const now = Date.now();
      for (const pool of Object.values(rt.config.pools)) {
        const state = store.pool(pool.id);
        if (sweepCooldowns(state, retryForPool(rt.config, pool), now).length > 0) changed = true;
      }
      if (changed) {
        persist();
        fireStatusChange();
      }
    }, 15000);
    if (typeof timer.unref === 'function') timer.unref();
    return () => clearInterval(timer);
  }, 'dsh-multi-key: cooldown sweep');

  // A short activation summary, so a misconfiguration is visible in the log
  // without opening the UI.
  {
    const rt = runtime();
    const poolCount = Object.keys(rt.config.pools).length;
    const keyCount = Object.values(rt.config.pools).reduce((total, pool) => total + pool.entries.length, 0);
    if (poolCount > 0) {
      logger.warn?.(`[dsh-multi-key] active: ${poolCount} pool(s), ${keyCount} key(s), secret backend "${secrets.kind}"`);
      if (rt.config.security.tailChars !== DEFAULT_TAIL_CHARS) {
        logger.debug?.(`[dsh-multi-key] showing ${rt.config.security.tailChars} trailing characters of each key`);
      }
    } else {
      logger.debug?.('[dsh-multi-key] loaded with no key pools configured yet');
    }
  }
}
