// lib/classify.js — turn a provider failure into a rotation decision.
//
// The harness hands us `LlmFailure { message, code, status?, providerRetryAfterMs?, requestId? }`
// where `code` is a *stable machine-routable* class. The shipped codes live in
// `@deepseek-ai/dsh-llm/lib/types/error.js` (QUOTA, CONTEXT_WINDOW_EXCEEDED,
// INVALID_CREDENTIAL, EMPTY_RESPONSE, IMAGE_OFFLOAD_REQUIRED, ACCOUNT_QUOTA)
// and the adapters add their own (AUTH, RATE_LIMIT, SERVER, TIMEOUT, TRANSPORT,
// MISSING_CREDENTIAL, UNSUPPORTED_OPTION, ...). Provider wording for "out of
// credit" is not standardized, so message patterns are a fallback, never the
// primary signal.
//
// Decisions, and what each one means for the dispatcher:
//
//   'switch'  — this key is the problem; penalize it and try the next one.
//   'surface' — not a proven key problem; leave recovery to the host.
//   'abort'   — the caller cancelled; never rotate across a cancellation.
//
// `class` distinguishes *why* a key was penalized so the panel can colour it:
//
//   'quota'       — 额度耗尽 (the light-pink bucket)
//   'rate-limit'  — temporary limit, not a bad credential
//   'unreachable' — 完全无法连接
//   'transient'   — a server-side blip; short cooldown, no reputation damage
//
// Each verdict also carries `soft`, meaning "do not grow the penalty
// exponentially" — a 502 says nothing about the key's quality.

import { nextDailyAt } from './cooldown.js';

/** Failure classes, in the vocabulary the UI renders. */
export const CLASS_QUOTA = 'quota';
export const CLASS_RATE_LIMIT = 'rate-limit';
export const CLASS_UNREACHABLE = 'unreachable';
export const CLASS_TRANSIENT = 'transient';
export const CLASS_AUTH = 'auth';
export const CLASS_UNKNOWN = 'unknown';

const AUTH_CODES = new Set([
  'AUTH', 'UNAUTHENTICATED', 'INVALID_CREDENTIAL',
  'MISSING_CREDENTIAL', 'CREDENTIAL', 'UNAUTHORIZED',
]);

const QUOTA_CODES = new Set([
  'QUOTA', 'ACCOUNT_QUOTA', 'RESOURCE_EXHAUSTED',
  'INSUFFICIENT_QUOTA', 'INSUFFICIENT_BALANCE', 'BILLING', 'PAYMENT_REQUIRED',
]);

const TRANSIENT_CODES = new Set([
  'SERVER', 'INTERNAL', 'UNAVAILABLE', 'TIMEOUT', 'TRANSPORT', 'EMPTY_RESPONSE',
  'DEADLINE_EXCEEDED', 'OVERLOADED', 'SERVER_BUSY', 'CONNECT', 'SOCKET',
  'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN', 'ENOTFOUND',
  'ECONNABORTED', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT', 'FETCH_ERROR', 'NETWORK',
]);

/** Codes where a different key cannot possibly help. */
const SURFACE_CODES = new Set([
  'CONTEXT_WINDOW_EXCEEDED', 'UNSUPPORTED_OPTION', 'UNSUPPORTED_CONTENT',
  'INVALID_ARGS', 'INVALID_REQUEST', 'BAD_REQUEST', 'NO_ADAPTER',
  'IMAGE_OFFLOAD_REQUIRED', 'MODEL_NOT_FOUND', 'UNKNOWN_MODEL',
  'DUPLICATE_ADAPTER', 'UNSUPPORTED_MODEL',
]);

const ABORT_CODES = new Set(['ABORTED', 'CANCELLED', 'CANCELED']);

const AUTH_STATUS = new Set([401, 407]);
const QUOTA_STATUS = new Set([402]);
const TRANSIENT_STATUS = new Set([408, 425, 500, 502, 503, 504, 507, 508, 522, 524, 599]);
const SURFACE_STATUS = new Set([400, 403, 404, 405, 409, 413, 414, 415, 422, 431]);

/** Provider prose that reliably means "this credential is spent". */
const QUOTA_PROSE = /insufficient[\s_-]*(?:quota|balance|credits?|funds)|(?:quota|usage[\s_-]*limit|credit|balance)[\s_-]*(?:exceeded|exhausted|depleted|reached|used[\s_-]*up)|out[\s_-]*of[\s_-]*(?:credits?|budget|funds)|exceeded[\s_-]*(?:your|the)[\s_-]*(?:current[\s_-]*)?quota|free[\s_-]*tier[\s_-]*(?:limit|exceeded)|billing[\s_-]*(?:hard[\s_-]*)?limit/i;

/** Provider prose that reliably means "this credential is not usable". */
const AUTH_PROSE = /invalid[\s_-]*(?:api[\s_-]*)?(?:key|token)|(?:api[\s_-]*)?(?:key|token)[\s_-]*(?:is[\s_-]*)?(?:invalid|expired|revoked|disabled|deactivated)|incorrect[\s_-]*api[\s_-]*key|unauthori[sz]ed|authentication[\s_-]*failed|account[\s_-]*(?:disabled|suspended|banned)/i;

/** Provider prose that means "the network path itself is broken". */
const UNREACHABLE_PROSE = /enotfound|getaddrinfo|eai_again|dns|name[\s_-]*resolution|econnrefused|connection[\s_-]*refused|econnreset|socket[\s_-]*hang[\s_-]*up|premature[\s_-]*close|other[\s_-]*side[\s_-]*closed|tls|ssl|certificate|proxy|network[\s_-]*(?:error|unreachable)|fetch[\s_-]*failed|unable[\s_-]*to[\s_-]*(?:connect|resolve)/i;

/** Provider prose that means "slow/overloaded, try again". */
const TRANSIENT_PROSE = /overloaded|server[\s_-]*busy|temporarily[\s_-]*unavailable|too[\s_-]*many[\s_-]*requests|rate[\s_-]*limit|timed?[\s_-]*out|timeout|try[\s_-]*again[\s_-]*later|upstream[\s_-]*(?:error|timeout)/i;

function normalizeCode(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toUpperCase().replace(/[\s-]+/g, '_');
}

/**
 * Pull the failure out of anything the harness or an adapter may hand us: a
 * `finish` chunk, a `{ failure }` wrapper, a thrown `LlmError`/`HarnessError`,
 * or a bare object.
 *
 * @param {unknown} input - a chunk, error, or failure.
 * @returns {{code: string, message: string, status: number, retryAfterMs?: number}}
 */
export function readFailure(input) {
  if (input === null || input === undefined) {
    return { code: '', message: '', status: 0 };
  }
  // A `finish` chunk carries `reason.failure`; a waterfall payload carries
  // `failure`; an error carries its own fields.
  const reason = isRecord(input) && isRecord(input.reason) ? input.reason : undefined;
  let failure = isRecord(reason?.failure) ? reason.failure
    : isRecord(input) && isRecord(input.failure) ? input.failure
      : input;

  // Preserve wrapper fields while inspecting nested provider errors/causes.
  const fields = [failure];
  const seen = new Set(fields);
  for (let depth = 0; depth < 4; depth += 1) {
    const nested = failure?.error ?? failure?.cause;
    if (!isRecord(nested) || seen.has(nested)) break;
    fields.push(nested); seen.add(nested); failure = nested;
  }
  const first = (names) => {
    for (const row of [...fields].reverse()) {
      for (const name of names) if (row?.[name] !== undefined) return row[name];
    }
  };
  let code = normalizeCode(
    first(['code', 'reason', 'name']) ?? '',
  ) || normalizeCode(isRecord(reason) ? reason.kind : '');
  let message = String(
    first(['message']) ?? (typeof input === 'string' ? input : input?.message) ?? '',
  );
  const typed = normalizeCode(failure?.metadata?.error_type ?? failure?.error_type);
  // The host wraps its idle watchdog reason in a public TIMEOUT LlmError.
  // Its cause carries the private LLM_STREAM_IDLE_TIMEOUT code; preferring
  // that nested code would accidentally bypass the host's retryable TIMEOUT.
  const watchdog = fields.find((row) => normalizeCode(row?.code) === 'TIMEOUT'
    && /^pi-ai stream idle timeout after \d+ms$/i.test(String(row?.message ?? '').trim()));
  if (watchdog) { code = 'TIMEOUT'; message = watchdog.message; }
  const status = [...fields].reverse().map((row) =>
    toStatus(row?.status ?? row?.statusCode ?? row?.httpStatus) || toStatus(row?.code))
    .find((value) => value >= 400) ?? toStatus(first(['status', 'statusCode', 'httpStatus']));
  const retryAfterMs = toRetryAfter(
    first(['providerRetryAfterMs', 'retryAfterMs']),
  );
  const out = { code: watchdog ? code : typed || code, message, status };
  if (retryAfterMs !== undefined) out.retryAfterMs = retryAfterMs;
  return out;
}

function isRecord(value) {
  return typeof value === 'object' && value !== null;
}

function toStatus(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === 'string' && /^\d{3}$/.test(value.trim())) return Number(value.trim());
  return 0;
}

function toRetryAfter(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.trunc(value);
  return undefined;
}

/**
 * Decide what to do about one failure.
 *
 * @param {unknown} input - a `finish` chunk, thrown error, or failure object.
 * @param {{aborted?: boolean}} [context] - extra facts the caller knows.
 * @returns {{decision: 'switch'|'surface'|'abort', class: string, code: string,
 *            message: string, status: number, soft: boolean, retryAfterMs?: number,
 *            reason: string}}
 */
export function classifyFailure(input, context = {}) {
  const { code, message, status, retryAfterMs } = readFailure(input);
  const base = { code, message, status };
  if (retryAfterMs !== undefined) base.retryAfterMs = retryAfterMs;

  if (context.aborted === true || ABORT_CODES.has(code)) {
    return { ...base, decision: 'abort', class: CLASS_UNKNOWN, soft: false, reason: 'aborted' };
  }

  // A 403 can be a moderation/permission failure, not an invalid API key.
  if (['CONTENT_POLICY_VIOLATION', 'REFUSAL', 'PERMISSION_DENIED'].includes(code)
    || /content[_\s-]*filter|moderation|guardrail|prompt injection|safety block/i.test(message)) {
    return { ...base, decision: 'surface', class: CLASS_UNKNOWN, soft: false, reason: 'request' };
  }
  // Daily free quotas are different from a recoverable per-minute limit.
  const dailyQuota = /(?:daily|per[\s_-]*day|requests?\s*(?:\/|per)\s*day)[\s\S]*(?:limit|quota|exceed)|(?:limit|quota)[\s\S]*(?:daily|per[\s_-]*day)/i.test(message);
  const quota = dailyQuota || QUOTA_CODES.has(code) || QUOTA_STATUS.has(status) || QUOTA_PROSE.test(message);
  if (!quota && (status === 429 || ['RATE_LIMIT', 'RATE_LIMIT_EXCEEDED'].includes(code)
    || /rate[\s_-]*limit|too[\s_-]*many[\s_-]*requests/i.test(message))) {
    return { ...base, code: 'RATE_LIMIT', decision: 'switch', class: CLASS_RATE_LIMIT, soft: true, reason: 'rate-limit' };
  }

  // Balance/allowance exhaustion is checked BEFORE the "malformed request"
  // bucket because providers disagree about the status code they attach to it:
  // an exhausted OpenAI-compatible endpoint typically answers 429, but some
  // answer 400 or even 403 with "insufficient quota" in the body. Classifying
  // that as a client error would stop rotation exactly when it is most useful,
  // and would burn a pool of perfectly good keys on one spent credential.
  if (QUOTA_CODES.has(code) || code === 'PAYMENT_REQUIRED' || QUOTA_STATUS.has(status) || QUOTA_PROSE.test(message) || dailyQuota) {
    return { ...base, code: QUOTA_CODES.has(code) ? code : 'QUOTA', decision: 'switch', class: CLASS_QUOTA, soft: false, reason: 'quota' };
  }

  // Credential is present but not usable. Still a key problem: the next key in
  // the pool may be fine, so we rotate — but mark it as a strong, long-lived
  // penalty rather than a transient blip.
  if (AUTH_CODES.has(code) || code === 'AUTHENTICATION' || AUTH_STATUS.has(status) || AUTH_PROSE.test(message)) {
    return { ...base, code: AUTH_CODES.has(code) ? code : 'AUTH', decision: 'switch', class: CLASS_AUTH, soft: false, reason: 'auth' };
  }

  // The request itself is malformed: another key changes nothing.
  if (SURFACE_CODES.has(code) || SURFACE_STATUS.has(status)) {
    return { ...base, decision: 'surface', class: CLASS_UNKNOWN, soft: false, reason: 'request' };
  }

  // Shared upstream faults are not evidence against a credential.
  if (TRANSIENT_CODES.has(code) || ['PROVIDER_OVERLOADED', 'PROVIDER_UNAVAILABLE', 'SERVER_ERROR'].includes(code)
    || TRANSIENT_STATUS.has(status) || TRANSIENT_PROSE.test(message)
    || /^Provider finish_reason: (?:error|network_error)$/i.test(message.trim())) {
    const genericStreamError = /^Provider finish_reason: (?:error|network_error)$/i.test(message.trim());
    const unreachable = !genericStreamError && UNREACHABLE_PROSE.test(message);
    return {
      ...base,
      // A timeout/overloaded upstream is not evidence against a credential.
      // Let the host's bounded retry/backoff own this, rather than key-fanout.
      code: code === 'PI_AI_ERROR' || !code || code === 'ERROR'
        ? unreachable ? 'TRANSPORT' : /timed?[\s_-]*out|timeout/i.test(message) ? 'TIMEOUT' : 'SERVER' : code,
      decision: unreachable ? 'switch' : 'surface',
      class: unreachable ? CLASS_UNREACHABLE : CLASS_TRANSIENT,
      soft: true,
      reason: unreachable ? 'unreachable' : 'transient',
    };
  }

  if (UNREACHABLE_PROSE.test(message)) {
    return { ...base, decision: 'switch', class: CLASS_UNREACHABLE, soft: true, reason: 'unreachable' };
  }

  // Unknown errors must not condemn every key by blind fanout.
  return { ...base, decision: 'surface', class: CLASS_UNKNOWN, soft: true, reason: 'unclassified' };
}

/**
 * Cooldown for one penalized key. Quota and auth penalties last a long time by
 * default; transient ones grow exponentially from a small base so a flapping
 * provider recovers quickly without hammering it.
 *
 * @param {{class: string, soft: boolean}} verdict - a {@link classifyFailure} result.
 * @param {number} failCount - consecutive non-soft failures for this key (>0).
 * @param {object} retry - resolved `retry` config.
 * @param {number} [retryAfterMs] - provider-supplied hint, in milliseconds.
 * @param {() => number} [random] - injectable RNG for jitter.
 * @returns {number} milliseconds to keep the key out of rotation.
 */
export function cooldownFor(verdict, failCount, retry, retryAfterMs, random = Math.random, now = Date.now()) {
  const jitter = (ms) => {
    if (!Number.isFinite(ms) || ms <= 0) return 0;
    // Full ±12.5% jitter: a pool that failed together must not retry together.
    const spread = (random() * 2 - 1) * 0.125;
    return Math.max(250, Math.round(ms * (1 + spread)));
  };

  // Daily deadlines are exact, never jittered. Auth rejection is not a daily
  // quota reset. A provider's longer Retry-After always wins.
  const daily = verdict.class === CLASS_AUTH ? 0
    : nextDailyAt(verdict.class === CLASS_QUOTA ? retry.quotaDailyAt : retry.cooldownDailyAt, now);
  if (daily > now) return Math.max(daily - now, Number.isFinite(retryAfterMs) ? retryAfterMs : 0);
  // Never jitter below Retry-After or clip it to a local cooldown ceiling.
  if (Number.isFinite(retryAfterMs) && retryAfterMs > 0) return Math.ceil(retryAfterMs);
  if (verdict.class === CLASS_RATE_LIMIT) return jitter(Math.max(1000, retry.cooldownMs));

  if (verdict.class === CLASS_QUOTA || verdict.class === CLASS_AUTH) {
    const base = verdict.class === CLASS_AUTH
      // An auth failure is durable; one hour is a floor, not a target.
      ? Math.max(retry.quotaCooldownMs, 3600000)
      : retry.quotaCooldownMs;
    return jitter(base);
  }
  if (verdict.soft) {
    return jitter(Math.min(retry.cooldownMs, 10000));
  }
  const steps = Math.max(0, Math.min(failCount - 1, 8));
  const grown = retry.cooldownMs * (2 ** steps);
  return jitter(Math.min(grown, retry.cooldownMaxMs));
}
