// lib/util.js — tiny helpers with no dependencies beyond node:.
//
// Deliberately self-contained: the package declares no runtime dependencies and
// no `@deepseek-ai/*` peer, so it installs without a compatibility check and
// keeps working across DSH rc versions that move those packages around.
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

/** Placeholder shown when a value is too short to identify safely. */
export const TAIL_PLACEHOLDER = '***';

/**
 * Identify a secret by its suffix without ever holding it for longer than the
 * call. A value no longer than the tail length identifies nothing, so it
 * degrades to the placeholder instead of leaking the whole secret.
 *
 * @param {unknown} value - the secret.
 * @param {number} chars - suffix length to keep.
 * @returns {string} the suffix, or {@link TAIL_PLACEHOLDER}.
 */
export function keyTail(value, chars = 6) {
  if (typeof value !== 'string' || value.length === 0) return TAIL_PLACEHOLDER;
  const plain = value.trim();
  if (plain.length <= chars) return TAIL_PLACEHOLDER;
  return plain.slice(-chars);
}

/**
 * Resolve the harness home the same way `@deepseek-ai/dsh-home-paths` does, but
 * without importing it: explicit > `$DSH_HOME` > `~/.dsh`, and a blank
 * `$DSH_HOME` counts as unset rather than as the current directory.
 *
 * @param {string} [configured] - explicit override.
 * @returns {string} absolute harness home.
 */
export function resolveHome(configured) {
  if (typeof configured === 'string' && configured.trim() !== '') {
    return resolve(expandTilde(configured.trim()));
  }
  const fromEnv = process.env.DSH_HOME;
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return resolve(expandTilde(fromEnv.trim()));
  return join(homedir(), '.dsh');
}

function expandTilde(path) {
  if (path === '~') return homedir();
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(homedir(), path.slice(2));
  return path;
}

/**
 * Join a path under the harness home. The plugin must never write to the
 * current working directory or to a profile directory — both are documents the
 * harness owns and both are wrong for plugin state.
 *
 * @param {...string} segments - path segments.
 * @returns {string} absolute path.
 */
export function homePath(...segments) {
  return join(resolveHome(), ...segments);
}

/** Stable short hash, used to build credential refs and state keys. */
export function shortHash(value) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, 8);
}

/** Random hex token. */
export function token(bytes = 8) {
  return randomBytes(bytes).toString('hex');
}

/** True when `value` is a non-null non-array object. */
export function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Clamp a number into a range, falling back when not finite. */
export function clamp(value, min, max, fallback) {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
}

/** A promise that resolves after `ms`, or rejects early on abort. */
export function delay(ms, signal) {
  return new Promise((resolvePromise, rejectPromise) => {
    if (signal?.aborted) {
      rejectPromise(signal.reason ?? new Error('aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolvePromise();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      rejectPromise(signal.reason ?? new Error('aborted'));
    }
    signal?.addEventListener?.('abort', onAbort, { once: true });
    // A pending cooldown must never hold the process open.
    if (typeof timer.unref === 'function') timer.unref();
  });
}

/** Run `fn` and swallow any throw, returning `fallback` instead. */
export function bestEffort(fn, fallback) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

/**
 * Parse a JSON file, returning `undefined` when it is missing, empty, or not
 * valid JSON. Used for state and sealed-secret documents, where a corrupt file
 * must degrade to defaults rather than abort activation.
 *
 * @param {string} path - file to read.
 * @returns {unknown} the parsed value, or `undefined`.
 */
export function readJsonIfPresent(path) {
  try {
    const text = readFileSync(path, 'utf8');
    if (text.trim() === '') return undefined;
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Run an async `fn` and swallow any rejection, returning `fallback` instead. */
export async function bestEffortAsync(fn, fallback) {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

/**
 * Best-effort loopback check for a bridge request. Mirrors the fence the
 * published key-rotation plugin uses: an admin route that can write credentials
 * must not be drivable from a remote page.
 *
 * @param {{ socket?: { remoteAddress?: string }, headers?: Record<string, unknown> } | null} request
 * @returns {boolean} true when the request appears local.
 */
export function isLoopbackRequest(request) {
  const address = request?.socket?.remoteAddress ?? '';
  if (address === '' ) return false;
  return address === '127.0.0.1'
    || address === '::1'
    || address === '::ffff:127.0.0.1'
    || address.startsWith('127.')
    || address === '::ffff:0:0';
}

/**
 * Reject cross-origin browser writes. A same-origin page sends an Origin that
 * matches Host; a remote page's Origin does not. Requests with no Origin at all
 * (curl, the plugin's own tests) are allowed and rely on the loopback check.
 *
 * @param {{ headers?: Record<string, unknown> } | null} request
 * @returns {boolean} true when the Origin is absent or same-origin.
 */
export function isSameOrigin(request) {
  const origin = request?.headers?.origin;
  if (typeof origin !== 'string' || origin === '') return true;
  if (origin === 'null') return false;
  const host = request?.headers?.host;
  if (typeof host !== 'string' || host === '') return false;
  try {
    const parsed = new URL(origin);
    return parsed.host === host;
  } catch {
    return false;
  }
}

/** True when the request may drive an admin route. */
export function isTrustedRequest(request, requireLocal) {
  if (requireLocal && !isLoopbackRequest(request)) return false;
  return isSameOrigin(request);
}

export { dirname, join, resolve };
