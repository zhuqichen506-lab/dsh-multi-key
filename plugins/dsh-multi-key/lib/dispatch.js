// lib/dispatch.js — the transparent key-rotation layer.
//
// How rotation works without touching the provider route:
//
//   1. `credentials.resolve(ref)` is patched once, at activation. Every shipped
//      adapter resolves the credential for a request by calling it at the start
//      of that request's stream (`dsh-llm-pi-ai` line ~1852, and
//      `dsh-llm-deepseek-api-key`'s `resolveAuth`). A patch therefore changes
//      the key per request *without* changing `options.provider`.
//   2. This module's `llm/stream` listener wraps the call in an
//      `AsyncLocalStorage` scope carrying the credential ref it selected. When
//      the adapter resolves that ref inside the scope, the patched resolver
//      answers with the selected key's value.
//   3. The listener consumes the stream and, on a failure *before any content
//      delta*, selects the next key and re-enters `llm.stream()` — again with
//      the marker set, so the listener does not re-rotate its own call.
//
// Why the "before any content delta" rule: once a text/reasoning/tool-call
// delta has been yielded to the agent loop, re-running the request would
// produce the same content twice. Structural chunks (block-start, usage) carry
// no content, so they do not lock the attempt.
//
// Why the listener returns a `finish {kind:'error'}` chunk instead of throwing
// when the pool is exhausted: a thrown failure from inside `llm/stream` closes
// the turn directly (`dsh-agent-loop` README), while a terminal error finish
// flows into the `agent/request-finish` waterfall — which is where the
// provider's own retry policy and this plugin's fallback model get their chance.
import { AsyncLocalStorage } from 'node:async_hooks';
import { classifyFailure, cooldownFor, CLASS_AUTH } from './classify.js';
import { retryForPool } from './config.js';
import { selectDispatchKey, markSelected, recordSuccess, penalize, sweepCooldowns, poolStateForModel } from './pool.js';
import { keyTail } from './util.js';

/** Marks this plugin's own nested `llm.stream()` call so it is not re-wrapped. */
export const MARKER = '__dshMultiKeyInternal';

/** Content-bearing chunk types: once one is seen, the attempt is committed. */
const CONTENT_CHUNKS = new Set(['text-delta', 'reasoning-delta', 'tool-call-delta', 'block-end']);

/** A frozen terminal error finish, matching the adapter contract. */
export function finishError(code, message, details = {}) {
  return {
    type: 'finish',
    reason: { kind: 'error', failure: Object.freeze({ ...details, code, message }) },
  };
}

/**
 * Preserve the dispatch scope across an async iteration.
 *
 * An async generator's body does NOT inherit the `AsyncLocalStorage` scope of
 * its consumer: `iterator.next()` is what enters the generator, so the scope
 * must be re-entered on every `next()`/`return()` call. Without this, the
 * adapter's `await credentials.resolve(ref)` runs outside the scope and picks
 * whichever key the pool would choose globally instead of the one this attempt
 * selected — which silently defeats rotation.
 *
 * @param {AsyncIterable<unknown>} iterable - the inner stream.
 * @param {AsyncLocalStorage<object>} storage - the dispatch scope.
 * @param {object} store - the scope value.
 * @returns {AsyncGenerator<unknown>} a scope-preserving wrapper.
 */
export async function* preserveScope(iterable, storage, store) {
  if (!storage || typeof storage.getStore !== 'function') {
    yield* iterable;
    return;
  }
  const iterator = iterable[Symbol.asyncIterator]();
  const call = (method, arg) => storage.run(store, () => iterator[method](arg));
  try {
    for (;;) {
      const next = await call('next');
      if (next.done) return next.value;
      yield next.value;
    }
  } finally {
    if (typeof iterator.return === 'function') await call('return');
  }
}

/**
 * The rotation engine. One instance per plugin activation.
 */
export class Dispatcher {
  /**
   * @param {object} deps
   * @param {() => object} deps.runtime - current resolved runtime (config + index).
   * @param {{resolve: Function, set: Function, describe: Function}} deps.secrets
   * @param {import('./store.js').StateStore} deps.store
   * @param {() => void} deps.onDirty - signal that state needs persisting (debounced by the caller).
   * @param {(event: object) => void} [deps.onEvent] - switch/failure notifications.
   * @param {object} [deps.logger]
   */
  constructor(deps) {
    this.deps = deps;
    this.scope = new AsyncLocalStorage();
    this.sessionUsage = new Map();
    this.sessionSelections = new Map();
    this.inFlight = new Map();
    /**
     * Requests in flight per credential ref, across every conversation. This is
     * the counter the per-key `maxConcurrency` is enforced against; the
     * session-scoped map above exists only for the panel's activity display.
     */
    this.keyInFlight = new Map();
    /** Pending capacity waits, woken by a release or their own timeout. */
    this.waiters = new Set();
    /** Set by {@link dispose}; queued work must stop touching host services. */
    this.disposed = false;
    /** Frozen at activation; the patch installs this exact function object. */
    this.resolver = this.resolver.bind(this);
  }

  // ---------------------------------------------------------------- resolver

  /**
   * The patched `credentials.resolve`.
   *
   * Only answers when the requested ref belongs to a configured pool AND this
   * call happens inside a dispatch scope that selected a key from that pool.
   * Every other call delegates to the original resolver, so the plugin cannot
   * change the meaning of a ref it does not own.
   *
   * @param {string} ref - the credential reference the adapter asked for.
   * @param {(ref: string) => Promise<object|undefined>} original - the untouched resolver.
   * @returns {Promise<object|undefined>} `{ value, source }` or undefined.
   */
  async resolver(ref, original) {
    const store = this.scope.getStore();
    const selection = store?.selections?.get(ref);
    if (selection !== undefined) {
      if (selection === null) {
        // Explicitly "no key available": report the reference as unconfigured
        // rather than letting a stale value through. The dispatcher turns this
        // into a clear MISSING_CREDENTIAL-style failure.
        return undefined;
      }
      return { value: selection, source: 'dsh-multi-key' };
    }
    return original(ref);
  }

  scopeFor(pool, entry, value, probe = false) {
    const refs = new Set(pool.entries.map((key) => key.ref));
    for (const ref of this.deps.credentialRefsFor?.(pool.provider) ?? []) refs.add(ref);
    return { selections: new Map([...refs].map((ref) => [ref, value])), poolId: pool.id, ref: entry.ref, probe };
  }

  /** Session-only counters; no prompt, credential or probe data is retained. */
  usageFor(sessionId, poolId, ref) {
    return this.deps.store?.usageFor?.(sessionId, poolId, ref)
      ?? this.sessionUsage.get(JSON.stringify([sessionId, poolId, ref])) ?? { selections: 0, requests: 0 };
  }

  recordUsage(sessionId, poolId, ref, field) {
    if (typeof sessionId !== 'string' || !sessionId) return;
    if (this.deps.store?.recordUsage) this.deps.store.recordUsage(sessionId, poolId, ref, field);
    else {
      const id = JSON.stringify([sessionId, poolId, ref]);
      const row = { ...this.usageFor(sessionId, poolId, ref) };
      row[field] += 1;
      this.sessionUsage.set(id, row);
    }
    this.deps.onDirty?.();
  }

  selectedFor(sessionId, poolId) {
    return this.deps.store?.selectedFor?.(sessionId, poolId)
      ?? this.sessionSelections.get(JSON.stringify([sessionId, poolId])) ?? '';
  }

  selectFor(sessionId, poolId, ref) {
    if (typeof sessionId !== 'string' || !sessionId) return;
    if (this.deps.store?.selectFor) this.deps.store.selectFor(sessionId, poolId, ref);
    else if (this.selectedFor(sessionId, poolId) !== ref) {
      this.sessionSelections.set(JSON.stringify([sessionId, poolId]), ref);
      this.recordUsage(sessionId, poolId, ref, 'selections');
    }
    this.deps.onDirty?.();
  }

  inFlightFor(sessionId, poolId, ref) {
    return this.inFlight.get(JSON.stringify([sessionId, poolId, ref])) ?? 0;
  }

  trackFlight(sessionId, poolId, ref, delta) {
    const id = JSON.stringify([sessionId, poolId, ref]);
    const count = this.inFlightFor(sessionId, poolId, ref) + delta;
    if (count > 0) this.inFlight.set(id, count); else this.inFlight.delete(id);
    this.emit({ type: 'activity', pool: poolId, ref, sessionId });
  }

  /** Requests currently in flight on one credential, across all sessions. */
  globalInFlightFor(ref) {
    return this.keyInFlight.get(ref) ?? 0;
  }

  /**
   * Take one concurrency slot. Called synchronously right after selection and
   * before any `await`, so two requests cannot both claim the last slot.
   */
  reserve(ref) {
    this.keyInFlight.set(ref, this.globalInFlightFor(ref) + 1);
  }

  /** Return one slot and wake every waiter that may now be able to proceed. */
  release(ref) {
    const count = this.globalInFlightFor(ref) - 1;
    if (count > 0) this.keyInFlight.set(ref, count);
    else this.keyInFlight.delete(ref);
    this.wakeWaiters();
  }

  /** Wake capacity waiters; a broken waiter must never break a release. */
  wakeWaiters() {
    for (const wake of [...this.waiters]) {
      try { wake(); } catch { /* one waiter cannot block the others */ }
    }
  }

  /**
   * Stop every pending capacity wait and drop the runtime counters.
   *
   * Called from the plugin's disposer. Without this, a queued request could
   * keep a ref'd timer alive after the plugin unloaded, and its continuation
   * would touch services the host is tearing down. In-flight streams are left
   * to the host's own cancellation path; their `finally` releases are harmless
   * against the cleared maps.
   */
  dispose() {
    this.disposed = true;
    this.wakeWaiters();
    this.waiters.clear();
    this.inFlight.clear();
    this.keyInFlight.clear();
  }

  /**
   * Resolve when a slot is released, the budget elapses, or the caller aborts.
   * The listener and timer are always removed, so a long-lived AbortSignal
   * cannot accumulate closed-over waiters across many requests.
   *
   * @param {number} ms - maximum wait.
   * @param {AbortSignal} [signal] - caller cancellation.
   * @returns {Promise<void>} resolves in every outcome.
   */
  waitForChange(ms, signal) {
    if (!(ms > 0) || signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      let timer;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.waiters.delete(finish);
        signal?.removeEventListener?.('abort', finish);
        resolve();
      };
      timer = setTimeout(finish, Math.min(ms, 2147483647));
      // Deliberately not unref'd: this timer belongs to an active request, not
      // to background maintenance. An unref'd queue timer can be abandoned by a
      // minimal event loop before the wait budget is spent.
      this.waiters.add(finish);
      signal?.addEventListener?.('abort', finish, { once: true });
    });
  }

  // -------------------------------------------------------------- selection

  /**
   * Choose the key for one attempt inside a pool.
   *
   * Five outcomes, and the caller must distinguish all of them:
   *
   *   `undefined`                      — nothing is selectable (pool empty, or
   *                                      every key is cooling or already tried).
   *   `{ busy: true }`                  — every usable key is at its concurrency
   *                                      cap and the wait budget was spent.
   *   `{ aborted: true }`               — the caller cancelled while waiting.
   *   `{ entry, error, message }`       — a key was selected but its value could
   *                                      not be obtained. The caller penalizes
   *                                      `entry` and moves on; the request is
   *                                      never sent without a credential.
   *   `{ entry, value }`                — ready to dispatch, with one
   *                                      concurrency slot already reserved.
   *
   * The `entry` is present in the failure case on purpose: without it the caller
   * cannot attribute the failure to a key, and the pool would silently retry the
   * same broken key forever.
   *
   * Capacity is checked and reserved in the same synchronous turn (there is no
   * `await` between `selectDispatchKey` and `reserve`), which is what makes a
   * per-key cap hold under genuinely concurrent requests.
   *
   * @param {object} pool - resolved pool.
   * @param {object} retry - resolved retry config.
   * @param {Set<string>} tried - refs already attempted for this request.
   * @param {number} now - epoch milliseconds at the start of the attempt.
   * @param {object} state - the pool health namespace for this model.
   * @param {{signal?: AbortSignal, waitDeadline?: {at: number}}} [control] -
   *        cancellation and the per-request queue budget.
   * @returns {Promise<object|{busy: true}|{aborted: true}|undefined>} the pick.
   */
  async pick(pool, retry, tried, now, state = this.deps.store.pool(pool.id), control = {}) {
    const signal = control.signal;
    const waitDeadline = control.waitDeadline ?? { at: 0 };
    const waitMs = pool.parallel?.waitMs ?? 0;
    for (;;) {
      if (this.disposed) return { aborted: true };
      if (signal?.aborted) return { aborted: true };
      const at = Date.now();
      sweepCooldowns(state, retry, at);
      const choice = selectDispatchKey(
        pool, state, retry, at, tried,
        (ref) => this.globalInFlightFor(ref),
      );
      if (!choice) return undefined;
      if (choice.wait) {
        if (waitMs <= 0) return { busy: true };
        if (waitDeadline.at === 0) waitDeadline.at = at + waitMs;
        const remaining = waitDeadline.at - Date.now();
        if (remaining <= 0) return { busy: true };
        await this.waitForChange(remaining, signal);
        continue;
      }

      const entry = choice.entry;
      markSelected(pool, state, entry.ref, at);
      const global = this.deps.store.pool(pool.id);
      if (state !== global) {
        global.lastUsedRef = entry.ref;
        global.lastIndex = pool.entries.findIndex((candidate) => candidate.ref === entry.ref);
        global.updatedAt = at;
      }
      this.reserve(entry.ref);
      let value;
      try {
        value = await this.deps.secrets.get(entry.ref);
      } catch (error) {
        // A sealed backend that cannot decrypt fails closed; surface it as a
        // configuration problem rather than silently sending nothing.
        this.release(entry.ref);
        return { entry, error: 'CREDENTIAL_UNREADABLE', message: String(error?.message ?? error) };
      }
      if (value === undefined || value === '') {
        this.release(entry.ref);
        return { entry, error: 'MISSING_CREDENTIAL', message: entry.ref };
      }
      this.deps.store.setTail(entry.ref, keyTail(value, this.deps.runtime().config.security.tailChars));
      this.deps.onDirty();
      return { entry, value };
    }
  }

  // -------------------------------------------------------------- streaming

  /**
   * Wrap one `llm.stream()` call in rotation.
   *
   * @param {object} options - the original `GenerateOptions`.
   * @param {object} pool - the pool selected for this provider.
   * @param {() => AsyncIterable<object>} next - the untouched continuation.
   * @returns {AsyncIterable<object>} the rotated stream.
   */
  rotate(options, pool, next) {
    const self = this;
    const runtime = this.deps.runtime();
    // One pool may override the shared rotation knobs; every decision below
    // reads the effective policy, never the global block alone.
    const retry = retryForPool(runtime.config, pool);
    const state = poolStateForModel(this.deps.store.pool(pool.id), retry, options.model);
    const maxAttempts = retry.maxSwitchesPerStep > 0
      ? Math.min(retry.maxSwitchesPerStep, pool.entries.length)
      : pool.entries.length;

    return (async function* rotated() {
      const tried = new Set();
      // One queue budget per request, not one per attempt: a retry must not buy
      // a fresh full wait while the pool is still saturated.
      const waitDeadline = { at: 0 };
      let lastFinish;
      let lastVerdict;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        if (options.signal?.aborted) { yield finishError('ABORTED', 'aborted'); return; }
        const now = Date.now();
        const picked = await self.pick(pool, retry, tried, now, state, { signal: options.signal, waitDeadline });
        if (!picked) break;
        if (picked.aborted) { yield finishError('ABORTED', 'aborted'); return; }
        if (picked.busy) {
          yield finishError(
            'POOL_BUSY',
            `dsh-multi-key: every key in pool "${pool.id}" is at its concurrency limit`,
            { waitedMs: pool.parallel?.waitMs ?? 0, ...(lastVerdict?.code ? { lastCode: lastVerdict.code } : {}) },
          );
          return;
        }
        if (picked.error) {
          // Nothing usable behind this ref. Treat it as a failed key so the
          // panel shows it and rotation moves on.
          const verdict = { class: CLASS_AUTH, code: picked.error, soft: false };
          penalize(pool, state, picked.entry.ref, verdict, retry.quotaCooldownMs, now);
          self.deps.onDirty();
          self.emit({ type: 'key-unusable', pool: pool.id, ref: picked.entry.ref, code: picked.error });
          tried.add(picked.entry.ref);
          continue;
        }

        const { entry, value } = picked;
        if (options.signal?.aborted) {
          self.release(entry.ref);
          yield finishError('ABORTED', 'aborted');
          return;
        }
        let store;
        try {
          self.selectFor(options.sessionId, pool.id, entry.ref);
          tried.add(entry.ref);
          store = self.scopeFor(pool, entry, value);
        } catch (error) {
          // A slot taken before an unexpected setup failure must not leak.
          self.release(entry.ref);
          throw error;
        }

        let yieldedContent = false;
        let failure;
        const pending = [];
        // Monotonic timing only: never retain prompts, deltas or secret values.
        const clock = self.deps.clock ?? (() => performance.now());
        const startedAt = clock();
        let lastEventAt = startedAt;
        self.trackFlight(options.sessionId, pool.id, entry.ref, 1);
        try {
          // The adapter resolves `entry.ref` inside this scope. Other refs fall
          // through to the original resolver, so a provider configured with a
          // different apiKeyEnv still works.
          self.recordUsage(options.sessionId, pool.id, entry.ref, 'requests');
          self.emit({ type: 'request', pool: pool.id, ref: entry.ref, sessionId: options.sessionId });
          // Cordis next() consumes a shared middleware queue. Reusing it would
          // bypass downstream listeners on retries; re-enter with our marker.
          const inner = self.scope.run(store, () => attempt > 0 && self.deps.stream
            ? self.deps.stream({ ...options, [MARKER]: true }) : next());
          for await (const chunk of preserveScope(inner, self.scope, store)) {
            // The terminal error is not evidence of stream progress. Count
            // structural events too, just as the host's stream watchdog does.
            if (chunk?.type !== 'finish') lastEventAt = clock();
            if (chunk && CONTENT_CHUNKS.has(chunk.type)) {
              yieldedContent = true;
              for (const buffered of pending.splice(0)) yield buffered;
              yield chunk;
              continue;
            }
            if (chunk && chunk.type === 'finish') {
              const kind = chunk.reason?.kind;
              if (kind === 'error' || kind === 'aborted') {
                failure = { chunk, kind };
                break;
              }
              if (!['stop', 'max-tokens', 'tool-calls'].includes(kind)) {
                failure = { chunk: finishError('NO_FINISH', 'stream ended with an unknown terminal reason'), kind: 'error' };
                break;
              }
              // A clean finish: count the success and pass it through.
              recordSuccess(pool, state, entry.ref, Date.now());
              self.deps.onDirty();
              self.emit({ type: 'success', pool: pool.id, ref: entry.ref });
              for (const buffered of pending.splice(0)) yield buffered;
              yield chunk;
              return;
            }
            // Do not leak usage/block-start from an abandoned attempt into the
            // retry stream (duplicate usage/indices violate host invariants).
            if (yieldedContent) yield chunk; else pending.push(chunk);
          }
        } catch (error) {
          failure = { thrown: error, kind: 'thrown' };
        } finally {
          self.trackFlight(options.sessionId, pool.id, entry.ref, -1);
          // The global slot is held from selection through the end of this
          // attempt, including failure classification and the next key's pick.
          self.release(entry.ref);
        }

        if (!failure) {
          for (const buffered of pending.splice(0)) yield buffered;
          yield finishError('NO_FINISH', 'stream ended without a terminal chunk');
          return;
        }

        const input = failure.chunk ?? failure.thrown;
        const verdict = classifyFailure(input, { aborted: isAbort(input, options.signal) });
        if (verdict.decision !== 'abort') {
          const endedAt = clock();
          self.emit({
            type: 'request-failure', pool: pool.id, ref: entry.ref,
            provider: options.provider, model: options.model,
            code: verdict.code, status: verdict.status,
            elapsedMs: Math.max(0, Math.round(endedAt - startedAt)),
            idleMs: Math.max(0, Math.round(endedAt - lastEventAt)),
            yieldedContent,
            // Text can identify the local watchdog, not prove the remote hop.
            timeoutSource: /^pi-ai stream idle timeout after \d+ms$/i.test(verdict.message.trim())
              ? 'host-idle' : /upstream idle timeout exceeded/i.test(verdict.message)
                ? 'upstream-reported' : 'unspecified',
          });
        }
        // Recover a routable transient code when pi-ai erased upstream detail.
        if (failure.chunk && verdict.code && verdict.code !== failure.chunk.reason?.failure?.code) {
          failure.chunk = { ...failure.chunk, reason: { ...failure.chunk.reason,
            failure: { ...failure.chunk.reason.failure, code: verdict.code } } };
        }
        lastFinish = failure.chunk;
        lastVerdict = verdict;

        if (verdict.decision === 'abort') {
          // Cancellation is the caller's decision; never rotate across it.
          for (const buffered of pending.splice(0)) yield buffered;
          yield failure.chunk ?? finishError(verdict.code || 'ABORTED', verdict.message || 'aborted');
          return;
        }
        if (verdict.decision === 'surface') {
          for (const buffered of pending.splice(0)) yield buffered;
          // Either the request itself is wrong, or content already reached the
          // user and replaying it would duplicate output.
          if (failure.chunk) {
            yield failure.chunk;
            return;
          }
          yield finishError(verdict.code || 'UNKNOWN', verdict.message || String(failure.thrown), failureDetails(verdict));
          return;
        }

        const failedAt = Date.now();
        const cooldown = cooldownFor(verdict, keyStateOfFailures(state, entry.ref), retry, verdict.retryAfterMs, Math.random, failedAt);
        penalize(pool, state, entry.ref, verdict, cooldown, failedAt);
        self.deps.onDirty();
        self.emit({
          type: 'switch',
          pool: pool.id,
          ref: entry.ref,
          code: verdict.code,
          class: verdict.class,
          cooldownMs: cooldown,
          willRetry: !yieldedContent && attempt + 1 < maxAttempts,
        });

        if (yieldedContent) {
          // Keep accounting for a proven key failure, but never replay content.
          for (const buffered of pending.splice(0)) yield buffered;
          yield failure.chunk ?? finishError(verdict.code || 'UNKNOWN', verdict.message, failureDetails(verdict));
          return;
        }

        if (options.signal?.aborted) {
          yield failure.chunk ?? finishError('ABORTED', 'aborted');
          return;
        }
      }

      // Every key in the pool failed. Hand the terminal failure back to the
      // agent loop so the provider retry policy, the fallback model, or the
      // user's error card can act on it — the same shape an adapter would emit.
      if (lastFinish) {
        yield lastFinish;
        return;
      }
      const code = lastVerdict?.code || 'POOL_EXHAUSTED';
      yield finishError(
        code,
        lastVerdict?.message
          || `dsh-multi-key: every key in pool "${pool.id}" failed for ${options.provider}`,
        failureDetails(lastVerdict),
      );
    })();
  }

  /** Report one event to the caller's sink, never throwing into the stream. */
  emit(event) {
    try {
      this.deps.onEvent?.(event);
    } catch {
      // Observability must never break a model request.
    }
  }
}

function failureDetails(verdict) {
  return { ...(verdict?.status ? { status: verdict.status } : {}),
    ...(verdict?.retryAfterMs ? { providerRetryAfterMs: verdict.retryAfterMs } : {}) };
}

/** Consecutive failures already recorded for a ref (for backoff growth). */
function keyStateOfFailures(poolState, ref) {
  return Math.max(1, poolState.keys[ref]?.failCount ?? 0);
}

/** True when the failure is the caller's cancellation rather than a provider fault. */
function isAbort(input, signal) {
  if (signal?.aborted) return true;
  const code = typeof input?.code === 'string' ? input.code.toUpperCase() : '';
  const reasonKind = typeof input?.reason?.kind === 'string' ? input.reason.kind : '';
  const nested = input?.reason?.failure ?? input?.failure;
  const failureCode = typeof nested?.code === 'string' ? nested.code.toUpperCase() : '';
  return code === 'ABORTED' || reasonKind === 'aborted' || failureCode === 'ABORTED' || input?.name === 'AbortError';
}
