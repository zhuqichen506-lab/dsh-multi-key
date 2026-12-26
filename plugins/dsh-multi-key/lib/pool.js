// lib/pool.js — pure pool state: selection, penalties, cooldowns.
//
// Everything here is a pure function over plain JSON. That is deliberate: the
// selection rules are the part of the plugin most likely to be wrong, and
// keeping them free of I/O, timers and Cordis makes them directly testable and
// makes the persisted state trivially serializable.
//
// Status vocabulary (shared with the panel's colours):
//
//   'healthy'      — usable; selected normally
//   'cooling'      — penalized, waiting out a cooldown
//   'exhausted'    — used, then rejected for quota/balance: the pink bucket
//   'unreachable'  — could not be reached at all (DNS/TLS/refused)
//   'auth'         — credential rejected: invalid/revoked
//   'disabled'     — turned off by the user
//
// `unreachable` and `auth` are distinct from `exhausted` because the panel must
// separate "完全无法连接" from "额度耗尽类异常", and because they earn different
// cooldowns.

import { CLASS_AUTH, CLASS_QUOTA, CLASS_RATE_LIMIT, CLASS_TRANSIENT, CLASS_UNREACHABLE, cooldownFor } from './classify.js';

export const STATUS_HEALTHY = 'healthy';
export const STATUS_COOLING = 'cooling';
export const STATUS_EXHAUSTED = 'exhausted';
export const STATUS_UNREACHABLE = 'unreachable';
export const STATUS_AUTH = 'auth';
export const STATUS_DISABLED = 'disabled';

/** Fresh state for one key. */
export function newKeyState() {
  return {
    status: STATUS_HEALTHY,
    reason: '',
    lastErrorAt: 0,
    availableAt: 0,
    failCount: 0,
    successCount: 0,
    callsSinceSwitch: 0,
    switchCount: 0,
    lastUsedAt: 0,
    lastProbeAt: 0,
    lastProbeMs: 0,
    lastProbeResult: '',
    healthRevision: 0,
    /**
     * Set when the user asserted this key's status by hand.
     *
     * It exists so the automatic behaviours cannot overrule a human:
     * `sweepCooldowns` will not revive the key when a cooldown elapses, and
     * `recordSuccess`/`recordProbe` leave the asserted status in place while
     * still counting what happened. `manual.until` bounds the assertion for the
     * two failure states; `0` means "until cleared".
     */
    manual: null,
  };
}

function newRotationState() {
  return {
    pointer: 0,
    lastIndex: -1,
    lastUsedRef: '',
    lastSwitchAt: 0,
    lastReason: '',
    switches: 0,
    transfers: 0,
    keys: {},
    updatedAt: 0,
  };
}

/** Fresh state for one pool. */
export function newPoolState() {
  return { ...newRotationState(), models: Object.create(null) };
}

function normalizeRotationState(raw) {
  const base = newRotationState();
  if (!raw || typeof raw !== 'object') return base;
  const state = {
    ...base,
    pointer: Number.isFinite(raw.pointer) ? Math.max(0, Math.trunc(raw.pointer)) : 0,
    lastIndex: Number.isFinite(raw.lastIndex) ? Math.trunc(raw.lastIndex) : -1,
    lastUsedRef: typeof raw.lastUsedRef === 'string' ? raw.lastUsedRef : '',
    lastSwitchAt: Number.isFinite(raw.lastSwitchAt) ? raw.lastSwitchAt : 0,
    lastReason: typeof raw.lastReason === 'string' ? raw.lastReason : '',
    switches: Number.isFinite(raw.switches) ? raw.switches : 0,
    transfers: Number.isFinite(raw.transfers) ? raw.transfers : 0,
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
    keys: {},
  };
  const keys = raw.keys && typeof raw.keys === 'object' ? raw.keys : {};
  for (const [ref, value] of Object.entries(keys)) {
    state.keys[ref] = { ...newKeyState(), ...(value && typeof value === 'object' ? value : {}) };
  }
  return state;
}

/** Coerce a persisted blob into a complete state object. */
export function normalizePoolState(raw) {
  const state = normalizeRotationState(raw);
  state.models = Object.create(null);
  if (raw?.models && typeof raw.models === 'object') {
    for (const [model, value] of Object.entries(raw.models)) state.models[model] = normalizeRotationState(value);
  }
  return state;
}

/** Return the health namespace used by one request. */
export function poolStateForModel(poolState, retry, model) {
  if (retry?.modelBound !== true || typeof model !== 'string' || model.trim() === '') return poolState;
  const models = poolState.models ??= Object.create(null);
  if (!models[model]) {
    const scoped = newRotationState();
    scoped.pointer = poolState.pointer;
    scoped.lastIndex = poolState.lastIndex;
    scoped.lastUsedRef = poolState.lastUsedRef;
    for (const [ref, global] of Object.entries(poolState.keys)) {
      if (!isManual(global)) continue;
      scoped.keys[ref] = {
        ...newKeyState(),
        status: global.status,
        reason: global.reason,
        lastErrorAt: global.lastErrorAt,
        availableAt: global.availableAt,
        manual: { ...global.manual },
      };
    }
    models[model] = scoped;
  }
  return models[model];
}

/** Get (creating if needed) the state record for one key. */
export function keyStateOf(poolState, ref) {
  let state = poolState.keys[ref];
  if (!state) {
    state = newKeyState();
    poolState.keys[ref] = state;
  }
  return state;
}

/**
 * Re-admit keys whose cooldown has elapsed.
 *
 * With `requeueAfterCooldown` on, a cooled key returns to `healthy` so it takes
 * part in rotation again — that is what makes a periodically-resetting quota or
 * a per-minute rate limit usable without a restart. With it off, a penalized
 * key stays out and only an explicit probe or a manual re-enable brings it back.
 *
 * @param {object} poolState - mutable pool state.
 * @param {object} retry - resolved `retry` config.
 * @param {number} now - epoch milliseconds.
 * @returns {string[]} refs that came back into rotation.
 */
export function sweepCooldowns(poolState, retry, now) {
  const revived = [];
  for (const [ref, state] of Object.entries(poolState.keys)) {
    // A hand-asserted failure is not a cooldown to wait out: it stays until the
    // user clears it, or until its own bound elapses.
    if (state.manual !== null && state.manual !== undefined) {
      if (state.manual.until > 0 && state.manual.until <= now) {
        state.manual = null;
      } else {
        continue;
      }
    }
    if (state.availableAt > 0 && state.availableAt <= now) {
      if (retry.requeueAfterCooldown || state.status === STATUS_COOLING) {
        state.status = STATUS_HEALTHY;
        state.reason = '';
        state.availableAt = 0;
        state.callsSinceSwitch = 0;
        revived.push(ref);
      }
    }
  }
  return revived;
}

/** True when a key may take a request right now. */
export function isAvailable(entry, state, now, retry) {
  if (!entry.enabled) return false;
  // A hand-asserted failure outranks every automatic rule, including an elapsed
  // cooldown: the user said this key is bad, and only the user clears that.
  if (isManual(state)) {
    return state.manual.until > 0 && state.manual.until <= now;
  }
  if (state.availableAt > 0) {
    if (state.availableAt > now) return false;
    // Cooldown elapsed; requeue policy decides.
    if (!retry.requeueAfterCooldown && ![STATUS_HEALTHY, STATUS_COOLING].includes(state.status)) return false;
  }
  return state.status === STATUS_HEALTHY || state.status === STATUS_COOLING;
}

/**
 * Candidate order for one pool.
 *
 * `priority` keeps a stable least-priority-first order, so the same key keeps
 * serving until it is penalized. `round-robin` rotates from the pointer.
 *
 * @param {object} pool - resolved pool config.
 * @param {object} poolState - mutable pool state.
 * @returns {object[]} entries in attempt order.
 */
export function candidateOrder(pool, poolState) {
  const entries = pool.entries.slice();
  if (pool.strategy === 'round-robin') {
    const start = poolState.pointer % Math.max(1, entries.length);
    return entries.slice(start).concat(entries.slice(0, start));
  }
  // Priority: smaller number first; array order breaks ties, which is what
  // makes "move up / move down" in the UI meaningful.
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => (a.entry.priority - b.entry.priority) || (a.index - b.index))
    .map((item) => item.entry);
}

/**
 * Pick the key to use for the next attempt.
 *
 * Semantics that matter:
 *
 *   * **priority** is sticky. The best-priority usable key serves until it is
 *     penalized, so a healthy pool does not spread a conversation across
 *     accounts for no reason. Moving a key up in the UI therefore has an
 *     observable effect on the very next request.
 *   * **round-robin** advances a cursor in `poolState.pointer`, which is
 *     persisted, so rotation survives a restart.
 *   * **`switchEveryCalls`** overrides both: once the key that served the last
 *     request reaches N successes, the next request goes to a different key.
 *     That is the load-balancing rule, and it is the only case where the
 *     currently-serving key is deliberately skipped.
 *
 * This is the legacy, single-key chooser. Concurrent dispatch uses
 * {@link selectDispatchKey} instead, which adds capacity and participation.
 *
 * @param {object} pool - resolved pool config.
 * @param {object} poolState - mutable pool state.
 * @param {object} retry - resolved `retry` config.
 * @param {number} now - epoch milliseconds.
 * @param {Set<string>} [tried] - refs already attempted for this request.
 * @returns {object|undefined} the chosen entry.
 */
export function selectKey(pool, poolState, retry, now, tried) {
  const skip = tried ?? new Set();
  const ordered = candidateOrder(pool, poolState);
  if (ordered.length === 0) return undefined;

  // `candidateOrder` rotates the round-robin list so the cursor sits at index
  // 0; every other strategy keeps configuration order and starts at 0 too.
  const startIndex = 0;
  const isUsable = (entry) => !skip.has(entry.ref)
    && isAvailable(entry, keyStateOf(poolState, entry.ref), now, retry);

  const currentRef = poolState.lastUsedRef;
  const every = retry.switchEveryCalls;

  /** Record the selection so a later success can advance the cursor. */
  const claim = (entry) => {
    poolState.lastIndex = pool.entries.findIndex((candidate) => candidate.ref === entry.ref);
    poolState.lastUsedRef = entry.ref;
    return entry;
  };

  const incumbent = currentRef === ''
    ? undefined
    : ordered.find((entry) => entry.ref === currentRef);

  /** True once the incumbent has served a full share and should hand over. */
  const shareComplete = (() => {
    if (!incumbent) return false;
    const state = keyStateOf(poolState, currentRef);
    // Cumulative count, so the rule keeps firing for the pool's whole life:
    // `count % every === 0` marks each share boundary.
    return state.callsSinceSwitch > 0 && state.callsSinceSwitch % every === 0;
  })();

  if (every > 0) {
    // Load balancing. Rotation must be relative to the incumbent: in `priority`
    // order the first usable entry IS the incumbent, so a head-first scan would
    // hand every request back to it and the rule would never fire.
    if (incumbent && isUsable(incumbent) && !shareComplete) return incumbent;
    // Hand over. Scan the order starting after the incumbent so the pool cycles
    // through keys instead of landing back on the one that just finished its
    // share.
    const after = incumbent ? (ordered.indexOf(incumbent) + 1) % ordered.length : 0;
    for (let offset = 0; offset < ordered.length; offset += 1) {
      const entry = ordered[(after + offset) % ordered.length];
      if (entry.ref === currentRef) continue; // the demoted incumbent is last resort
      if (!isUsable(entry)) continue;
      poolState.transfers += 1;
      return claim(entry);
    }
    // Nothing else can serve: keep the incumbent rather than failing, and do
    // not count it as a transfer because nothing changed.
    if (incumbent && isUsable(incumbent)) return incumbent;
    return undefined;
  }

  // Sticky: the first usable entry in order wins. `priority` therefore has an
  // immediately observable effect, and round-robin rotates because the cursor
  // advanced in `recordSuccess`.
  for (let offset = 0; offset < ordered.length; offset += 1) {
    const entry = ordered[(startIndex + offset) % ordered.length];
    if (isUsable(entry)) return claim(entry);
  }
  return undefined;
}

/**
 * How many requests one key may serve at once. `0` (or a missing value) means
 * unlimited, which is the pre-concurrency behaviour.
 *
 * @param {object} entry - a pool entry.
 * @returns {number} a positive cap, or Infinity.
 */
export function concurrencyCap(entry) {
  const value = entry?.maxConcurrency;
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : Infinity;
}

/**
 * Read one key's current in-flight count.
 *
 * The dispatcher passes a function backed by its global counter; tests and the
 * panel may pass a Map or a plain record.
 *
 * @param {Function|Map|object|undefined} load - the load source.
 * @param {string} ref - credential ref.
 * @returns {number} non-negative in-flight count.
 */
export function inFlightOf(load, ref) {
  if (typeof load === 'function') return load(ref) ?? 0;
  if (load && typeof load.get === 'function') return load.get(ref) ?? 0;
  return load?.[ref] ?? 0;
}

/** True while one key still has a free concurrent slot. */
export function hasCapacity(entry, load) {
  return inFlightOf(load, entry.ref) < concurrencyCap(entry);
}

/** Entries ordered by priority, with array order breaking ties. */
export function priorityOrder(entries) {
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => (a.entry.priority - b.entry.priority) || (a.index - b.index))
    .map((item) => item.entry);
}

/**
 * Choose a key for one dispatch attempt, honouring per-key caps and the pool's
 * concurrent-dispatch policy.
 *
 * Outcomes:
 *
 *   `undefined`        — nothing is usable (empty pool, or every key is cooling,
 *                        disabled, or already tried by this request).
 *   `{ entry }`        — this key has a free slot; the caller must reserve it
 *                        synchronously, before awaiting the credential.
 *   `{ wait: true }`   — a usable key exists but has no free slot. The caller
 *                        may wait for `pool.parallel.waitMs` and try again.
 *
 * Policy:
 *
 *   * **Single-key mode** (`parallel.enabled` off, or no key marked
 *     `parallel`): the legacy preferred key is chosen regardless of its load.
 *     If it is full, the request waits for that key instead of quietly
 *     spreading to another account.
 *   * **`fill`**: participating keys in priority order. The first key is used
 *     until its cap, then the next one.
 *   * **`balance`**: the participating key with the fewest requests in flight;
 *     priority order breaks ties.
 *   * **Unmarked keys** never receive a first attempt while a participating key
 *     is usable. They take over only after this request has already failed on
 *     a key (`tried` non-empty), or when no participating key is usable at all.
 *
 * @param {object} pool - resolved pool config.
 * @param {object} poolState - mutable pool state.
 * @param {object} retry - resolved `retry` config.
 * @param {number} now - epoch milliseconds.
 * @param {Set<string>} [tried] - refs already attempted for this request.
 * @param {Function|Map|object} [load] - per-ref in-flight counts.
 * @returns {{entry?: object, wait?: boolean}|undefined} the decision.
 */
export function selectDispatchKey(pool, poolState, retry, now, tried, load) {
  const skip = tried ?? new Set();
  const usable = (entry) => !skip.has(entry.ref)
    && isAvailable(entry, keyStateOf(poolState, entry.ref), now, retry);
  const free = (entry) => hasCapacity(entry, load);
  const ready = (entry) => usable(entry) && free(entry);

  const policy = pool.parallel;
  const primary = policy?.enabled === true
    ? pool.entries.filter((entry) => entry.parallel !== false)
    : [];

  // Single-key mode: keep the familiar selection and wait for that one key.
  if (primary.length === 0) {
    const entry = selectKey(pool, poolState, retry, now, skip);
    if (!entry) return undefined;
    return free(entry) ? { entry } : { wait: true };
  }

  const primaryUsable = primary.filter(usable);
  if (primaryUsable.length > 0) {
    const primaryFree = primaryUsable.filter(free);
    if (primaryFree.length > 0) {
      if (policy.strategy === 'balance') {
        const rank = new Map(priorityOrder(primary).map((entry, index) => [entry.ref, index]));
        const best = primaryFree.slice().sort((a, b) => (inFlightOf(load, a.ref) - inFlightOf(load, b.ref))
          || ((rank.get(a.ref) ?? 0) - (rank.get(b.ref) ?? 0)))[0];
        return { entry: best };
      }
      const best = priorityOrder(primaryFree)[0];
      return { entry: best };
    }
    // Every participating key is full. A retry may spill to an unmarked key;
    // a first attempt waits, because distributing it would defeat the subset.
    if (skip.size > 0) {
      const fallback = candidateOrder(pool, poolState).find(ready);
      if (fallback) return { entry: fallback };
    }
    return { wait: true };
  }

  // No participating key is usable at all. Use any usable key: this is either
  // a retry after failures or a pool whose participating keys are all cooling.
  const fallback = candidateOrder(pool, poolState).find(ready);
  if (fallback) return { entry: fallback };
  return pool.entries.some(usable) ? { wait: true } : undefined;
}

/**
 * Penalize a key after a failure.
 *
 * @param {object} pool - resolved pool config.
 * @param {object} poolState - mutable pool state.
 * @param {string} ref - the key that failed.
 * @param {object} verdict - a {@link classifyFailure} result.
 * @param {number} cooldownMs - computed cooldown.
 * @param {number} now - epoch milliseconds.
 * @returns {object} the updated key state.
 */
export function penalize(pool, poolState, ref, verdict, cooldownMs, now) {
  const state = keyStateOf(poolState, ref);
  state.healthRevision += 1;
  if (!verdict.soft) state.failCount += 1;
  state.status = statusForClass(verdict.class);
  state.reason = verdict.code || verdict.class;
  state.lastErrorAt = now;
  state.availableAt = now + Math.max(0, cooldownMs);
  state.callsSinceSwitch = 0;

  const index = pool.entries.findIndex((entry) => entry.ref === ref);
  // The next attempt resumes at the key after the one that just failed, which
  // is what turns a failure into a rotation instead of a retry of the same key.
  if (index >= 0) {
    poolState.lastIndex = index;
    poolState.pointer = (index + 1) % Math.max(1, pool.entries.length);
  }
  poolState.lastReason = state.reason;
  poolState.lastSwitchAt = now;
  poolState.switches += 1;
  poolState.updatedAt = now;
  return state;
}

/** Map a failure class onto the status the panel colours. */
export function statusForClass(failureClass) {
  switch (failureClass) {
    case CLASS_QUOTA: return STATUS_EXHAUSTED;
    case CLASS_UNREACHABLE: return STATUS_UNREACHABLE;
    case CLASS_AUTH: return STATUS_AUTH;
    case CLASS_TRANSIENT: return STATUS_COOLING;
    case CLASS_RATE_LIMIT: return STATUS_COOLING;
    default: return STATUS_COOLING;
  }
}

/**
 * Assert one key's status by hand.
 *
 * The user is allowed to say "this key is out of credit" or "this key cannot be
 * reached" without waiting for a request to prove it — that is how a known-bad
 * key is taken out of rotation before it costs a failed attempt. The assertion
 * is recorded on the key so automatic revival cannot undo it, and it is bounded
 * by `until` when the user wants it to lapse.
 *
 * @param {object} poolState - mutable pool state.
 * @param {string} ref - the key to assert.
 * @param {'unreachable'|'exhausted'|'healthy'} status - the asserted status.
 *        `healthy` clears the assertion and any cooldown.
 * @param {{now: number, until?: number, reason?: string}} options - `until` is an
 *        epoch millisecond bound; `0` or omitted means "until cleared".
 * @returns {object} the updated key state.
 */
export function setManualState(poolState, ref, status, options) {
  const state = keyStateOf(poolState, ref);
  state.healthRevision += 1;
  const now = options?.now ?? Date.now();
  if (status === STATUS_HEALTHY) {
    state.manual = null;
    state.status = STATUS_HEALTHY;
    state.reason = '';
    state.availableAt = 0;
    state.failCount = 0;
    state.callsSinceSwitch = 0;
    state.lastProbeResult = '';
    poolState.updatedAt = now;
    return state;
  }
  const until = Number.isFinite(options?.until) && options.until > 0 ? options.until : 0;
  state.manual = { status, until, at: now };
  state.status = status;
  state.reason = options?.reason ?? 'manual';
  // An unbounded assertion reports no cooldown: the panel would otherwise show
  // a countdown for a state that only the user can clear. The assertion itself
  // is what holds the key out of rotation, so a zero `availableAt` is not a
  // hole; the selection filter reads `manual` through `isAvailable`.
  state.availableAt = until;
  state.callsSinceSwitch = 0;
  poolState.updatedAt = now;
  return state;
}

/** Manual assertions stay global even when automatic health is model-bound. */
export function setManualStateEveryModel(poolState, ref, status, options) {
  const state = setManualState(poolState, ref, status, options);
  for (const modelState of Object.values(poolState.models ?? {})) setManualState(modelState, ref, status, options);
  return state;
}

/** True when the user has asserted this key's status. */
export function isManual(state) {
  return state?.manual !== null && state?.manual !== undefined;
}

/**
 * Record a success: clear the penalty, count the call, advance the pointer for
 * the load-balancing rule.
 *
 * A hand-asserted status survives the call — the user said the key is bad, and
 * one successful request through a different mechanism does not prove otherwise.
 *
 * @param {object} pool - resolved pool config.
 * @param {object} poolState - mutable pool state.
 * @param {string} ref - the key that served the request.
 * @param {number} now - epoch milliseconds.
 * @returns {object} the updated key state.
 */
export function recordSuccess(pool, poolState, ref, now) {
  const state = keyStateOf(poolState, ref);
  state.healthRevision += 1;
  state.successCount += 1;
  state.callsSinceSwitch += 1;
  state.lastUsedAt = now;
  poolState.lastUsedRef = ref;
  poolState.updatedAt = now;
  const index = pool.entries.findIndex((entry) => entry.ref === ref);
  if (index >= 0) {
    poolState.lastIndex = index;
    // Advance the round-robin cursor past the key that just served a request,
    // so the next request starts its search one entry later.
    poolState.pointer = (index + 1) % Math.max(1, pool.entries.length);
  }
  if (!isManual(state)) {
    state.failCount = 0;
    state.status = STATUS_HEALTHY;
    state.reason = '';
    state.availableAt = 0;
  }
  return state;
}

/** Record that a key was chosen (before the outcome is known). */
export function markSelected(pool, poolState, ref, now) {
  const state = keyStateOf(poolState, ref);
  state.healthRevision += 1;
  state.lastUsedAt = now;
  poolState.lastUsedRef = ref;
  const index = pool.entries.findIndex((entry) => entry.ref === ref);
  if (index >= 0) poolState.lastIndex = index;
  poolState.updatedAt = now;
  return state;
}

/**
 * Apply an explicit probe result, which is the only way a key returns to
 * rotation when `requeueAfterCooldown` is off.
 *
 * @param {object} poolState - mutable pool state.
 * @param {string} ref - the key that was probed.
 * @param {{outcome: string, latencyMs?: number, reason?: string}} result - probe outcome,
 *   where `outcome` is one of `ok | quota | unreachable | auth | error`.
 * @param {number} now - epoch milliseconds.
 * @param {number} retryCooldownMs - cooldown applied when the probe failed.
 * @returns {object} the updated key state.
 */
export function recordProbe(poolState, ref, result, now, retryCooldownMs) {
  const state = keyStateOf(poolState, ref);
  state.lastProbeAt = now;
  state.lastProbeMs = Number.isFinite(result.latencyMs) ? result.latencyMs : 0;
  state.lastProbeResult = result.outcome;
  // A failed model/probe is not proof that a credential is invalid. Preserve
  // existing health on timeout, request errors and unknown provider failures.
  if (isManual(state) || result.code === 'ABORTED' || result.outcome === 'error'
    || (result.stateVersion !== undefined && result.stateVersion !== state.healthRevision)) {
    poolState.updatedAt = now;
    return state;
  }
  state.healthRevision += 1;
  if (result.outcome === 'ok') {
    state.status = STATUS_HEALTHY;
    state.reason = '';
    state.availableAt = 0;
    state.failCount = 0;
  } else {
    state.status = result.outcome === 'quota' ? STATUS_EXHAUSTED
      : result.outcome === 'unreachable' ? STATUS_UNREACHABLE
        : result.outcome === 'auth' ? STATUS_AUTH
          : STATUS_COOLING;
    state.reason = result.code ?? result.reason ?? result.outcome;
    const retry = typeof retryCooldownMs === 'object' ? retryCooldownMs : null;
    const failureClass = result.outcome === 'quota' ? CLASS_QUOTA
      : result.outcome === 'auth' ? CLASS_AUTH
         : result.outcome === 'unreachable' ? CLASS_UNREACHABLE
           : result.outcome === 'rate-limit' ? CLASS_RATE_LIMIT : CLASS_TRANSIENT;
    const duration = retry ? cooldownFor({ class: failureClass, soft: true }, 1, retry, result.retryAfterMs, Math.random, now) : retryCooldownMs;
    state.availableAt = now + Math.max(0, duration);
  }
  poolState.updatedAt = now;
  return state;
}

/** Record a probe in its model namespace and keep the unscoped summary current. */
export function recordProbeForModel(poolState, ref, result, now, retry, model) {
  const scoped = poolStateForModel(poolState, retry, model);
  if (scoped === poolState) return recordProbe(poolState, ref, result, now, retry);
  recordProbe(poolState, ref, { ...result, stateVersion: undefined }, now, retry);
  return recordProbe(scoped, ref, result, now, retry);
}

/**
 * Drop state for refs no longer configured, and seed fresh state for new ones.
 * Keeps a renamed/removed key from leaking into the panel forever.
 */
export function reconcileKeys(pool, poolState) {
  const live = new Set(pool.entries.map((entry) => entry.ref));
  for (const ref of Object.keys(poolState.keys)) {
    if (!live.has(ref)) delete poolState.keys[ref];
  }
  for (const entry of pool.entries) keyStateOf(poolState, entry.ref);
  if (poolState.pointer >= pool.entries.length) poolState.pointer = 0;
  for (const modelState of Object.values(poolState.models ?? {})) {
    for (const ref of Object.keys(modelState.keys)) {
      if (!live.has(ref)) delete modelState.keys[ref];
    }
    for (const entry of pool.entries) keyStateOf(modelState, entry.ref);
    if (modelState.pointer >= pool.entries.length) modelState.pointer = 0;
  }
}

/**
 * A compact health summary for the status chip.
 *
 * @param {object} pool - resolved pool config.
 * @param {object} poolState - pool state.
 * @param {object} retry - resolved `retry` config.
 * @param {number} now - epoch milliseconds.
 * @returns {{total: number, enabled: number, available: number, exhausted: number,
 *            unreachable: number, auth: number, cooling: number, disabled: number}}
 */
export function summarize(pool, poolState, retry, now) {
  const summary = {
    total: pool.entries.length,
    enabled: 0,
    available: 0,
    exhausted: 0,
    unreachable: 0,
    auth: 0,
    cooling: 0,
    disabled: 0,
  };
  for (const entry of pool.entries) {
    const state = keyStateOf(poolState, entry.ref);
    if (!entry.enabled) {
      summary.disabled += 1;
      continue;
    }
    summary.enabled += 1;
    if (isAvailable(entry, state, now, retry)) {
      summary.available += 1;
      continue;
    }
    if (state.status === STATUS_EXHAUSTED) summary.exhausted += 1;
    else if (state.status === STATUS_UNREACHABLE) summary.unreachable += 1;
    else if (state.status === STATUS_AUTH) summary.auth += 1;
    else summary.cooling += 1;
  }
  return summary;
}
