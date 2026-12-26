// lib/probe.js — connectivity testing and full-pool polling.
//
// What "testing a key" means here, and why it is not a raw HTTP request:
//
//   The plugin must report the same three-way distinction the user asked for —
//   usable, exhausted (quota/rate limit), unreachable — and the honest way to
//   learn that is to make the *real* request the adapter would make. Going
//   through `llm.stream()` with a one-token prompt exercises the provider's own
//   URL building, headers, protocol and error shaping, so the classification
//   matches what a live model call would produce. A hand-rolled `GET /models`
//   would be cheaper but provider-specific, and several OpenAI-compatible
//   endpoints do not implement it at all.
//
// The probe reuses the dispatcher's credential-injection scope to send the
// specific key under test, so no separate HTTP client is needed and the key
// never becomes a stored credential just to be tested.
//
// Cost note: a probe spends one minimal completion per key. Model directory
// responses do not prove that an account can complete a request.
import { classifyFailure, CLASS_QUOTA, CLASS_RATE_LIMIT, CLASS_AUTH, CLASS_UNREACHABLE } from './classify.js';
import { retryForPool } from './config.js';
import { poolStateForModel, recordProbeForModel } from './pool.js';
import { MARKER, preserveScope } from './dispatch.js';
import { setTimeout as delay } from 'node:timers/promises';

/** The one-token prompt a probe sends. */
const PROBE_TEXT = 'ping';

/** Outcome vocabulary shared with `pool.recordProbe` and the panel. */
export const PROBE_OK = 'ok';
export const PROBE_QUOTA = 'quota';
export const PROBE_RATE_LIMIT = 'rate-limit';
export const PROBE_AUTH = 'auth';
export const PROBE_UNREACHABLE = 'unreachable';
export const PROBE_ERROR = 'error';

/**
 * Map a rotation verdict onto a probe outcome.
 *
 * @param {object} verdict - a `classifyFailure` result.
 * @param {unknown} error - the thrown value, if any, for extra evidence.
 * @returns {string} one of the PROBE_* constants.
 */
export function outcomeOf(verdict, error) {
  if (verdict.decision === 'abort') return PROBE_ERROR;
  if (verdict.class === CLASS_QUOTA) return PROBE_QUOTA;
  if (verdict.class === CLASS_RATE_LIMIT) return PROBE_RATE_LIMIT;
  if (verdict.class === CLASS_AUTH) return PROBE_AUTH;
  if (verdict.class === CLASS_UNREACHABLE) return PROBE_UNREACHABLE;
  // A transport failure that carried no status at all is, from the user's point
  // of view, "cannot connect" rather than "this key is bad".
  if (error !== undefined && verdict.decision === 'surface') return PROBE_ERROR;
  return PROBE_ERROR;
}

/** Build the minimal request a probe sends. */
function probeOptions(pool, model, maxTokens) {
  return {
    provider: pool.provider,
    model,
    messages: [{
      role: 'user',
      content: [{ type: 'text', text: PROBE_TEXT }],
    }],
    maxTokens,
  };
}

/**
 * Probe one key: send one minimal request through the real adapter using
 * exactly this credential.
 *
 * @param {object} deps - `{ llm, scope }` where `scope` is the dispatcher's AsyncLocalStorage.
 * @param {object} pool - the pool the key belongs to.
 * @param {object} entry - the key entry.
 * @param {string} value - the key's plaintext, held only for this call.
 * @param {{model: string, maxTokens: number, timeoutMs: number, signal?: AbortSignal}} options
 * @returns {Promise<{outcome: string, latencyMs: number, code?: string, message?: string, status?: number}>}
 */
export async function probeKey(deps, pool, entry, value, options) {
  const started = Date.now();
  const controller = new AbortController();
  const onOuterAbort = () => controller.abort(options.signal?.reason);
  if (options.signal) {
    if (options.signal.aborted) controller.abort(options.signal.reason);
    else options.signal.addEventListener('abort', onOuterAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(new Error('probe timeout')), options.timeoutMs);

  const store = deps.scopeFor?.(pool, entry, value, true)
    ?? { selections: new Map(pool.entries.map((key) => [key.ref, value])), poolId: pool.id, ref: entry.ref, probe: true };
  let verdict;
  let thrown;
  let succeeded = false;
  let onAbort;
  try {
    const aborted = new Promise((_, reject) => {
      onAbort = () => reject(Object.assign(new Error('probe aborted or timed out'), { code: 'TIMEOUT' }));
      if (controller.signal.aborted) onAbort();
      else controller.signal.addEventListener('abort', onAbort, { once: true });
    });
    const consume = async () => {
    const callOptions = { ...probeOptions(pool, options.model, options.maxTokens), signal: controller.signal, [MARKER]: true };
    const stream = await deps.scope.run(store, () => deps.llm.stream(callOptions));
    // Consume only until the terminal chunk: a probe never renders content.
    for await (const chunk of preserveScope(stream, deps.scope, store)) {
      if (chunk?.type === 'finish') {
        const kind = chunk.reason?.kind;
        if (kind === 'error') verdict = classifyFailure(chunk);
        else if (kind === 'aborted') verdict = { decision: 'abort', class: 'unknown', code: 'ABORTED', message: 'aborted' };
        else succeeded = kind === 'stop' || kind === 'max-tokens' || kind === 'tool-calls';
        break;
      }
    }
    };
    await Promise.race([consume(), aborted]);
  } catch (error) {
    thrown = error;
    verdict = classifyFailure(error, { aborted: options.signal?.aborted === true });
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener?.('abort', onOuterAbort);
    controller.signal.removeEventListener('abort', onAbort);
  }

  const latencyMs = Date.now() - started;
  if (succeeded && !controller.signal.aborted) return { outcome: PROBE_OK, latencyMs };
  if (verdict === undefined) {
    // The stream ended without a finish chunk. Treat it as a provider fault
    // rather than success: a probe that cannot prove the key works must not
    // report it as healthy.
    return { outcome: PROBE_ERROR, latencyMs, code: 'NO_FINISH', message: 'stream ended without a terminal chunk' };
  }
  if (verdict.decision === 'switch') {
    // Only an explicit quota/auth/transport verdict counts as a key problem;
    // an unclassified failure is still worth reporting as an error.
    const outcome = outcomeOf(verdict, thrown);
    return {
      outcome,
      latencyMs,
      code: verdict.code,
      message: verdict.message,
      status: verdict.status,
      retryAfterMs: verdict.retryAfterMs,
    };
  }
  if (verdict.decision === 'abort') {
    return { outcome: PROBE_ERROR, latencyMs, code: 'ABORTED', message: 'probe aborted' };
  }
  // A 400/404 is not a working completion. Report it without claiming success.
  return { outcome: PROBE_ERROR, latencyMs, code: verdict.code, message: verdict.message, status: verdict.status };
}

/**
 * Poll every key in a pool, bounded by concurrency, and report progress.
 *
 * Yields a frame per finished key so the panel can stream results, then a final
 * summary. The generator never throws: a probe failure is data.
 *
 * @param {object} deps - `{ llm, scope, secrets, store, runtime, onDirty, logger }`.
 * @param {string} poolId - the pool to poll.
 * @param {{signal?: AbortSignal, model?: string}} [runOptions]
 * @returns {AsyncGenerator<object>} frames: `{type:'key'|'summary'|'error', ...}`.
 */
export async function* pollPool(deps, poolId, runOptions = {}) {
  const runtime = deps.runtime();
  const pool = runtime.config.pools[poolId];
  if (!pool) {
    yield { type: 'error', code: 'NO_SUCH_POOL', message: `dsh-multi-key: no pool "${poolId}"` };
    return;
  }
  const model = runOptions.model || pool.probeModel || defaultModelFor(runtime, pool);
  if (!model) {
    yield { type: 'error', code: 'NO_MODEL', message: `dsh-multi-key: pool "${poolId}" has no model to probe with; add a model to provider "${pool.provider}" or set one in the pool settings` };
    return;
  }

  const entries = pool.entries.filter((entry) => entry.enabled);
  const state = deps.store.pool(poolId);
  const retry = retryForPool(runtime.config, pool);
  const healthState = poolStateForModel(state, retry, model);
  const startedAt = Date.now();
  const results = [];
  let cursor = 0;
  let nextStartAt = 0;
  const concurrency = Math.max(1, Math.min(runtime.config.probe.concurrency, entries.length || 1));

  yield { type: 'started', pool: poolId, provider: pool.provider, model, total: entries.length, concurrency, startedAt };

  /** Resolve one key's plaintext, then probe it. */
  const runOne = async (entry) => {
    const stateVersion = healthState.keys[entry.ref]?.healthRevision ?? 0;
    const finish = (result) => {
      const testedAt = Date.now();
      recordProbeForModel(state, entry.ref, { ...result, stateVersion }, testedAt, retry, model);
      return { ref: entry.ref, name: entry.name, ...result, testedAt };
    };
    let value;
    try {
      value = await deps.secrets.get(entry.ref);
    } catch (error) {
      return finish({
        outcome: PROBE_AUTH,
        latencyMs: 0,
        code: 'CREDENTIAL_UNREADABLE',
        message: String(error?.message ?? error),
      });
    }
    if (value === undefined || value === '') {
      return finish({ outcome: PROBE_AUTH, latencyMs: 0, code: 'MISSING_CREDENTIAL', message: entry.ref });
    }
    const result = await probeKey(deps, pool, entry, value, {
      model,
      maxTokens: runtime.config.probe.maxTokens,
      timeoutMs: runtime.config.probe.timeoutMs,
      signal: runOptions.signal,
    });
    return finish(result);
  };

  // A simple promise queue: frames are drained as workers finish, so a caller
  // that reads slowly cannot deadlock the pool, and the summary is produced
  // only after every worker has settled.
  const frames = [];
  let notify = null;
  const push = (frame) => {
    frames.push(frame);
    notify?.();
  };
  const waitForFrame = () => new Promise((resolve) => {
    notify = resolve;
  });

  const runOneWorker = async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= entries.length) return;
      if (runOptions.signal?.aborted) return;
      // Pace launches even with multiple workers: avoid shared-limit bursts.
      const startAt = Math.max(Date.now(), nextStartAt);
      nextStartAt = startAt + (runtime.config.probe.intervalMs ?? 0);
      try {
        if (startAt > Date.now()) await delay(startAt - Date.now(), undefined, { signal: runOptions.signal });
      } catch (error) { if (runOptions.signal?.aborted) return; throw error; }
      const result = await runOne(entries[index]);
      results.push(result);
      deps.onDirty();
      push({ type: 'key', pool: poolId, result });
    }
  };

  const allWorkers = Promise.all(Array.from({ length: concurrency }, runOneWorker));

  for (;;) {
    while (frames.length > 0) yield frames.shift();
    if (runOptions.signal?.aborted) break;
    const settled = await Promise.race([
      allWorkers.then(() => true),
      waitForFrame().then(() => false),
    ]);
    if (settled) break;
  }
  await allWorkers;
  while (frames.length > 0) yield frames.shift();

  const summary = summarizePoll(poolId, pool, results, startedAt, runOptions.signal?.aborted === true);
  deps.onDirty();
  yield summary;
}

/** Tally a poll into the report the user asked for. */
export function summarizePoll(poolId, pool, results, startedAt, aborted = false) {
  const counts = { ok: 0, quota: 0, auth: 0, unreachable: 0, error: 0, 'rate-limit': 0 };
  for (const result of results) {
    if (result.outcome in counts) counts[result.outcome] += 1;
    else counts.error += 1;
  }
  const latencies = results.filter((r) => r.outcome === PROBE_OK && r.latencyMs > 0).map((r) => r.latencyMs);
  latencies.sort((a, b) => a - b);
  return {
    type: 'summary',
    pool: poolId,
    provider: pool.provider,
    startedAt,
    finishedAt: Date.now(),
    durationMs: Date.now() - startedAt,
    aborted,
    total: pool.entries.length,
    probed: results.length,
    counts,
    medianLatencyMs: latencies.length === 0 ? 0 : latencies[Math.floor(latencies.length / 2)],
    // The panel renders the same four buckets the status chip uses, so the
    // report and the badge can never disagree.
    usable: counts.ok,
    exhausted: counts.quota,
    cooling: counts['rate-limit'],
    inconclusive: counts.error,
    unreachable: counts.unreachable + counts.auth,
    entries: results,
  };
}

/** Pick a sensible default model for a probe: the pool's provider's first. */
function defaultModelFor(runtime, pool) {
  return runtime.defaultModelByProvider?.get(pool.provider) ?? '';
}
