// lib/config.js — the plugin's Config schema and its volatile read surface.
//
// Why the `Config` export exists at all: the harness only projects *volatile*
// fields into a live settings form (`dsh-settings` skips entries whose schema
// declares no volatile subtree). We declare `Config` not because the loader
// validates against it — it does, which is a bonus — but because `.volatile()`
// is the switch that makes these values editable while the plugin keeps
// running, instead of requiring a restart.
//
// Two constraints from schemastery 3.18 are load-bearing here and are the
// reason the shape below looks the way it does:
//
//   1. `volatile()` is only accepted on a **fixed object path** and must not be
//      enclosed by another volatile field:
//        "volatile fields require a fixed object path without an enclosing
//         volatile field"
//      So `Config.pools` is the single volatile root and may be a `dict`; a
//      nested `volatile()` under it would throw at resolve time.
//   2. A volatile field arrives at `apply()` as a `Volatile` box, not as its
//      value. Read it with `.get()`, and never cache the value across
//      operations — the loader mutates the box in place and re-announces it.
//
// Plain objects are also accepted by schemastery as inferred schemas, so
// `Schema.object(...)` is a convenience rather than a requirement.
import Schema from '@deepseek-ai/schemastery';
import { isDailyTime } from './cooldown.js';

/** Loader entry id and settings namespace. The two are the same string. */
export const NS = 'dsh-multi-key';

/** Credential reference prefix. Refs must match /^[A-Za-z_][A-Za-z0-9_]*$/. */
export const REF_PREFIX = 'DSH_MK';

export const DEFAULT_TAIL_CHARS = 6;

/** Defaults for a pool's concurrent-dispatch policy. */
export const DEFAULT_PARALLEL = Object.freeze({ enabled: false, strategy: 'fill', waitMs: 30000 });

/** Refs are what the credentials seam accepts; values are secrets. */
const RefSchema = Schema.string().pattern(/^[A-Za-z_][A-Za-z0-9_]*$/);

/** One key slot inside one pool. */
const KeyEntrySchema = Schema.object({
  /** Credential reference holding the key value. Never the value itself. */
  ref: RefSchema.required(),
  /** Human label shown in the panel. Empty falls back to the ref. */
  name: Schema.string().default(''),
  /** Lower runs first. Ties keep array order. */
  priority: Schema.number().default(100),
  /** A disabled key is never selected and never probed. */
  enabled: Schema.boolean().default(true),
  /** Simultaneous requests this key may serve. 0 = unlimited. */
  maxConcurrency: Schema.number().default(0),
  /** Whether this key joins multi-key concurrent dispatch (not just failover). */
  parallel: Schema.boolean().default(true),
});

/**
 * One pool's concurrent-dispatch policy.
 *
 * `fill` keeps the configured priority order and only moves to the next key
 * when the current one is at its cap; `balance` sends each request to the
 * participating key with the fewest requests in flight. `waitMs` is the queue
 * budget when every participating key is at its cap: 0 fails immediately.
 */
const PoolParallelSchema = Schema.object({
  enabled: Schema.boolean().default(false),
  strategy: Schema.union(['fill', 'balance']).default('fill'),
  waitMs: Schema.number().default(30000),
});

/**
 * One pool's own rotation knobs, overriding the global `retry` block.
 *
 * Every field is **optional**: an absent (or `null`) field inherits the global
 * value, which is what lets one pool tighten its switching while the rest keep
 * the shared defaults. Schemastery passes `null` through untouched and leaves
 * absent fields absent, so `resolveConfig` can tell "inherit" from a real `0`.
 */
const PoolRetrySchema = Schema.object({
  cooldownMs: Schema.number(),
  cooldownMaxMs: Schema.number(),
  quotaCooldownMs: Schema.number(),
  cooldownDailyAt: Schema.string(),
  quotaDailyAt: Schema.string(),
  requeueAfterCooldown: Schema.boolean(),
  modelBound: Schema.boolean(),
  maxSwitchesPerStep: Schema.number(),
  switchEveryCalls: Schema.number(),
});

/** One pool: one provider route, many keys. */
const PoolSchema = Schema.object({
  enabled: Schema.boolean().default(true),
  /** Registered provider route, e.g. `hajimi`. */
  provider: Schema.string().required(),
  /** `priority` orders by `priority`; `round-robin` ignores it. */
  strategy: Schema.union(['priority', 'round-robin']).default('priority'),
  probeModel: Schema.string().default(''),
  entries: Schema.array(KeyEntrySchema).default([]),
  /** Per-pool rotation overrides; missing fields inherit `retry`. */
  retry: PoolRetrySchema.default({}),
  /** Per-pool concurrent dispatch; off by default. */
  parallel: PoolParallelSchema.default({}),
});

const SettingsSchema = Schema.object({
  pools: Schema.dict(PoolSchema).default({}),
  fallbackModel: Schema.object({
    enabled: Schema.boolean().default(false),
    provider: Schema.string().default(''),
    model: Schema.string().default(''),
  }).default({ enabled: false, provider: '', model: '' }),
  retry: Schema.object({
    /** Cooldown after a transient failure (5xx, socket, timeout). */
    cooldownMs: Schema.number().default(60000),
    /** Ceiling for the exponential growth of `cooldownMs`. */
    cooldownMaxMs: Schema.number().default(600000),
    /** Cooldown after a quota/balance exhaustion. */
    quotaCooldownMs: Schema.number().default(1800000),
    /** Empty retains duration mode; HH:MM is the next local daily boundary. */
    cooldownDailyAt: Schema.string().default(''),
    quotaDailyAt: Schema.string().default(''),
    /** Re-admit an exhausted key once its cooldown elapses. */
    requeueAfterCooldown: Schema.boolean().default(true),
    /** Keep automatic key health and cooldowns independent for each model. */
    modelBound: Schema.boolean().default(false),
    /** 0 = as many keys as the pool has. */
    maxSwitchesPerStep: Schema.number().default(0),
    /** 0 = off. N > 0 = select a different key after N successful calls. */
    switchEveryCalls: Schema.number().default(0),
  }).default({}),
  probe: Schema.object({
    timeoutMs: Schema.number().default(60000),
    concurrency: Schema.number().default(1),
    intervalMs: Schema.number().default(3000),
    /** Probes use the real adapter; catalog listings cannot prove quota. */
    method: Schema.const('chat').default('chat'),
    maxTokens: Schema.number().default(16),
  }).default({}),
  security: Schema.object({
    /** Gate for the "reveal full key" action. Off by default — see README. */
    revealEnabled: Schema.boolean().default(false),
    /** Suffix length shown for key identification. */
    tailChars: Schema.number().default(DEFAULT_TAIL_CHARS),
    /** Refuse bridge writes that do not come from loopback. */
    requireLocalOrigin: Schema.boolean().default(true),
  }).default({}),
});

// Older schemastery (and the vendored client copy) may not implement volatile.
// Falling back to the plain schema keeps the plugin loadable; it only loses
// live editability, which the harness then reports as an absent form.
export const Config = typeof Schema.number().volatile === 'function'
  ? Schema.object(Object.fromEntries(
    Object.entries(SettingsSchema.dict).map(([name, field]) => [name, field.volatile()]),
  ))
  : SettingsSchema;

export { SettingsSchema };

/**
 * Unwrap `Volatile` boxes into a plain-JSON snapshot.
 *
 * Reads lazily: the loader mutates the boxes in place and re-announces them on
 * `loader/volatile-update`, so a snapshot is only valid for the operation that
 * took it. Callers that need identity across calls (the runtime memo below)
 * must compare the *raw* config object, not this snapshot.
 *
 * @param {unknown} value - config value, possibly holding Volatile boxes.
 * @returns {unknown} a plain, detached value.
 */
export function plain(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(plain);
  // Volatile boxes are frozen objects carrying a `.get()`; probe for it without
  // treating arrays (handled above) or plain records as boxes.
  if (typeof value.get === 'function') {
    try {
      return plain(value.get());
    } catch {
      return undefined;
    }
  }
  const out = {};
  for (const [key, item] of Object.entries(value)) out[key] = plain(item);
  return out;
}

const asBool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
const asNum = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const asStr = (value, fallback) => (typeof value === 'string' ? value : fallback);

/** The rotation fields one pool may override, with their validation. */
const RETRY_OVERRIDE_FIELDS = {
  cooldownMs: (value) => (Number.isFinite(value) ? Math.max(0, value) : undefined),
  cooldownMaxMs: (value) => (Number.isFinite(value) ? Math.max(0, value) : undefined),
  quotaCooldownMs: (value) => (Number.isFinite(value) ? Math.max(0, value) : undefined),
  cooldownDailyAt: (value) => (typeof value === 'string' && (value === '' || isDailyTime(value)) ? value : undefined),
  quotaDailyAt: (value) => (typeof value === 'string' && (value === '' || isDailyTime(value)) ? value : undefined),
  requeueAfterCooldown: (value) => (typeof value === 'boolean' ? value : undefined),
  modelBound: (value) => (typeof value === 'boolean' ? value : undefined),
  maxSwitchesPerStep: (value) => (Number.isFinite(value) ? Math.max(0, Math.floor(value)) : undefined),
  switchEveryCalls: (value) => (Number.isFinite(value) ? Math.max(0, Math.floor(value)) : undefined),
};

/**
 * Keep only the rotation overrides a pool actually declares.
 *
 * `null`, absent and invalid values drop out, so the effective policy can be
 * computed as "global, then these fields". A declared `0` or `''` is a real
 * value (off / no daily rule) and must survive — that is why the check is on
 * the value's type rather than on truthiness.
 *
 * @param {unknown} raw - the pool's raw `retry` field.
 * @returns {object} the validated overrides, possibly empty.
 */
export function resolveRetryOverrides(raw) {
  const source = plain(raw);
  const out = {};
  if (!source || typeof source !== 'object') return out;
  for (const [field, validate] of Object.entries(RETRY_OVERRIDE_FIELDS)) {
    const value = validate(source[field]);
    if (value !== undefined) out[field] = value;
  }
  return out;
}

/**
 * Normalize one pool's concurrent-dispatch policy.
 *
 * `plain()` handles both the raw object from the patch file and the Volatile
 * box the loader hands back for a live edit. The wait budget is clamped to ten
 * minutes so a malformed document cannot park a request indefinitely.
 *
 * @param {unknown} raw - the pool's `parallel` field.
 * @returns {{enabled: boolean, strategy: 'fill'|'balance', waitMs: number}}
 */
export function resolveParallel(raw) {
  const value = plain(raw);
  if (!value || typeof value !== 'object') return { ...DEFAULT_PARALLEL };
  return {
    enabled: asBool(value.enabled, DEFAULT_PARALLEL.enabled),
    strategy: value.strategy === 'balance' ? 'balance' : 'fill',
    waitMs: Math.max(0, Math.min(600000, Math.floor(asNum(value.waitMs, DEFAULT_PARALLEL.waitMs)))),
  };
}

/**
 * The rotation policy one pool runs with: the global block, overridden by that
 * pool's own fields. Every rotation decision (selection, cooldown, switching)
 * must read this rather than the global block, or a per-pool knob is silently
 * ignored.
 *
 * @param {ResolvedConfig} cfg - resolved configuration.
 * @param {{id?: string, retry?: object}|string} pool - the pool, or its id.
 * @returns {object} the effective retry policy.
 */
export function retryForPool(cfg, pool) {
  const target = typeof pool === 'string' ? cfg?.pools?.[pool] : pool;
  const overrides = target?.retry;
  return overrides && Object.keys(overrides).length > 0 ? { ...cfg.retry, ...overrides } : cfg.retry;
}

/**
 * Normalize a raw config (possibly still holding Volatile boxes) into the
 * resolved shape the rest of the plugin uses. Defensive on every field: a
 * malformed or partially-written config must degrade, never throw, because
 * `apply()` runs on every config reload.
 *
 * @param {unknown} raw - the `config` argument from `apply()`.
 * @returns {ResolvedConfig} fully defaulted configuration.
 */
export function resolveConfig(raw) {
  const cfg = plain(raw) ?? {};
  const retry = cfg.retry ?? {};
  const probe = cfg.probe ?? {};
  const security = cfg.security ?? {};
  const fallback = cfg.fallbackModel ?? {};

  const pools = {};
  const rawPools = cfg.pools ?? {};
  for (const [id, rawPool] of Object.entries(rawPools)) {
    // `plain()` unwraps one level, but a Volatile holding a dict of Volatiles
    // needs a second pass before the fields are readable.
    const pool = plain(rawPool);
    if (!pool || typeof pool !== 'object') continue;
    const provider = asStr(pool.provider, '').trim();
    if (provider === '') continue;
    const entries = [];
    const seen = new Set();
    for (const rawEntry of Array.isArray(pool.entries) ? pool.entries : []) {
      const entry = plain(rawEntry);
      if (!entry || typeof entry !== 'object') continue;
      const ref = asStr(entry.ref, '').trim();
      // The credentials seam rejects anything outside this grammar, so a bad
      // ref is dropped here rather than failing a request later.
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(ref)) continue;
      if (seen.has(ref)) continue;
      seen.add(ref);
      entries.push({
        ref,
        name: asStr(entry.name, '').trim(),
        priority: asNum(entry.priority, 100),
        enabled: asBool(entry.enabled, true),
        maxConcurrency: Math.max(0, Math.floor(asNum(entry.maxConcurrency, 0))),
        parallel: asBool(entry.parallel, true),
      });
    }
    pools[id] = {
      id,
      provider,
      enabled: asBool(pool.enabled, true),
      strategy: pool.strategy === 'round-robin' ? 'round-robin' : 'priority',
      probeModel: asStr(pool.probeModel, '').trim(),
      entries,
      // Only the fields the user actually set: `null` and absent both mean
      // "inherit the global retry block", and a real `0` must survive.
      retry: resolveRetryOverrides(pool.retry),
      parallel: resolveParallel(pool.parallel),
    };
  }

  return {
    pools,
    fallbackModel: {
      enabled: asBool(fallback.enabled, false),
      provider: asStr(fallback.provider, '').trim(),
      model: asStr(fallback.model, '').trim(),
    },
    retry: {
      cooldownMs: Math.max(0, asNum(retry.cooldownMs, 60000)),
      cooldownMaxMs: Math.max(0, asNum(retry.cooldownMaxMs, 600000)),
      quotaCooldownMs: Math.max(0, asNum(retry.quotaCooldownMs, 1800000)),
      cooldownDailyAt: isDailyTime(retry.cooldownDailyAt) ? retry.cooldownDailyAt : '',
      quotaDailyAt: isDailyTime(retry.quotaDailyAt) ? retry.quotaDailyAt : '',
      requeueAfterCooldown: asBool(retry.requeueAfterCooldown, true),
      modelBound: asBool(retry.modelBound, false),
      maxSwitchesPerStep: Math.max(0, Math.floor(asNum(retry.maxSwitchesPerStep, 0))),
      switchEveryCalls: Math.max(0, Math.floor(asNum(retry.switchEveryCalls, 0))),
    },
    probe: {
      timeoutMs: Math.max(1000, asNum(probe.timeoutMs, 60000)),
      concurrency: Math.max(1, Math.min(16, Math.floor(asNum(probe.concurrency, 1)))),
      intervalMs: Math.max(0, Math.min(60000, asNum(probe.intervalMs, 3000))),
      method: 'chat',
      maxTokens: Math.max(1, Math.floor(asNum(probe.maxTokens, 16))),
    },
    security: {
      revealEnabled: asBool(security.revealEnabled, false),
      tailChars: Math.max(4, Math.min(12, Math.floor(asNum(security.tailChars, DEFAULT_TAIL_CHARS)))),
      requireLocalOrigin: asBool(security.requireLocalOrigin, true),
    },
  };
}

/**
 * Build the maps the dispatcher needs, once per config generation.
 *
 * @param {ResolvedConfig} cfg - resolved configuration.
 * @returns {{byProvider: Map<string, object>, byRef: Map<string, object>, refToPool: Map<string, string>}}
 */
export function indexPools(cfg) {
  const byProvider = new Map();
  const byRef = new Map();
  const refToPool = new Map();
  for (const pool of Object.values(cfg.pools)) {
    if (!pool.enabled || pool.entries.length === 0) continue;
    // First pool wins a provider so a misconfiguration cannot silently
    // double-rotate the same route twice.
    if (!byProvider.has(pool.provider)) byProvider.set(pool.provider, pool);
    for (const entry of pool.entries) {
      if (!byRef.has(entry.ref)) {
        byRef.set(entry.ref, { ...entry, poolId: pool.id, provider: pool.provider });
      }
      if (!refToPool.has(entry.ref)) refToPool.set(entry.ref, pool.id);
    }
  }
  return { byProvider, byRef, refToPool };
}
