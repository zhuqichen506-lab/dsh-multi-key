// lib/store.js — durable plugin runtime state.
//
// Where it lives: `$DSH_HOME/dsh-multi-key/state.json`. Not the profile
// directory and not the current working directory — both are documents the
// harness owns, and a plugin writing there both pollutes them and loses the
// user's `$DSH_HOME` override. (The published key-rotation plugin writes into
// `$DSH_HOME/profiles/<name>/` because it falls back to `process.cwd()`; this
// file deliberately does not repeat that.)
//
// What goes here: derived runtime facts only — which key is next, how each key
// has behaved, probe results, and the last-seen suffixes used to *identify* a
// key in the panel. The authoritative configuration lives in the profile
// patch, and the secret values live in the credentials seam. Losing this file
// costs a little history, never a credential and never a setting.
//
// Durability: temp file + `rename` (atomic), then `fsync` on the file and on
// the directory so a power loss cannot leave a truncated document. Writes are
// debounced by the caller; this class only owns the write itself.
import { mkdirSync, openSync, closeSync, fsyncSync, renameSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homePath, isObject, token } from './util.js';
import { normalizePoolState, newPoolState } from './pool.js';

/** State document version; bump only with a migration. */
export const STATE_VERSION = 2;

/** Directory name under the harness home. */
export const STATE_DIRNAME = 'dsh-multi-key';

function emptyDocument() {
  return { version: STATE_VERSION, savedAt: 0, pools: {}, circuit: {}, tails: {}, sessionUsage: {}, usageRevision: 2, sessionSelections: {} };
}

/**
 * Coerce any parsed value into a complete state document. A corrupt or
 * older-shaped file degrades to defaults instead of failing activation: a
 * plugin that refuses to load because of its own cache is worse than one that
 * forgets a cooldown.
 *
 * @param {unknown} raw - parsed JSON.
 * @returns {object} a complete document.
 */
export function normalizeDocument(raw) {
  const base = emptyDocument();
  if (!isObject(raw)) return base;
  const doc = {
    version: STATE_VERSION,
    savedAt: Number.isFinite(raw.savedAt) ? raw.savedAt : 0,
    pools: {},
    circuit: {},
    tails: {},
    sessionUsage: {},
    usageRevision: 2,
    sessionSelections: {},
  };
  if (isObject(raw.pools)) {
    for (const [id, value] of Object.entries(raw.pools)) doc.pools[id] = normalizePoolState(value);
  }
  if (isObject(raw.circuit)) {
    for (const [provider, value] of Object.entries(raw.circuit)) {
      if (!isObject(value)) continue;
      doc.circuit[provider] = {
        state: value.state === 'open' || value.state === 'half-open' ? value.state : 'closed',
        fails: Number.isFinite(value.fails) ? value.fails : 0,
        openedAt: Number.isFinite(value.openedAt) ? value.openedAt : 0,
        failures: Number.isFinite(value.failures) ? value.failures : 0,
      };
    }
  }
  if (isObject(raw.tails)) {
    for (const [ref, value] of Object.entries(raw.tails)) {
      if (typeof value === 'string' && value.length > 0 && value.length <= 16) doc.tails[ref] = value;
    }
  }
  if (isObject(raw.sessionUsage)) {
    for (const [id, row] of Object.entries(raw.sessionUsage)) {
      if (!isObject(row)) continue;
      doc.sessionUsage[id] = Object.fromEntries(['selections', 'requests'].map((field) => [field,
        field === 'selections' && raw.usageRevision !== 2 ? 0 : Number.isSafeInteger(row[field]) && row[field] >= 0 ? row[field] : 0]));
      // Preserve the old per-attempt count, without claiming it was a handover.
      if (raw.usageRevision !== 2) doc.sessionUsage[id].legacySelections = row.selections ?? 0;
      else if (Number.isSafeInteger(row.legacySelections)) doc.sessionUsage[id].legacySelections = row.legacySelections;
    }
  }
  if (raw.usageRevision === 2 && isObject(raw.sessionSelections)) {
    for (const [id, ref] of Object.entries(raw.sessionSelections)) {
      if (typeof ref === 'string') doc.sessionSelections[id] = ref;
    }
  }
  return doc;
}

/** Read a JSON file, returning `undefined` when absent or unreadable. */
function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

/**
 * Atomic, durable JSON write.
 *
 * @param {string} path - target file.
 * @param {unknown} value - JSON-serializable value.
 * @returns {void}
 */
export function writeJsonDurable(path, value) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${process.pid}.${token(4)}.tmp`;
  const text = `${JSON.stringify(value, null, 2)}\n`;
  try {
    writeFileSync(temp, text, { mode: 0o600, flag: 'wx' });
    syncFile(temp);
    renameSync(temp, path);
    // Durability of the rename itself, where the platform supports it.
    syncDirectory(dirname(path));
  } catch (error) {
    try {
      rmSync(temp, { force: true });
    } catch {
      // nothing to clean up
    }
    throw error;
  }
}

/**
 * Flush one file's contents to stable storage.
 *
 * Best-effort on purpose: Windows can refuse `fsync` on a handle that another
 * process holds open (EPERM/EACCES/EBUSY), and a plugin whose state write fails
 * because a virus scanner peeked at its temp file would be worse than one that
 * loses the last cooldown. The `rename` in {@link writeJsonDurable} is what
 * actually makes the update atomic; this only narrows the crash window.
 *
 * @param {string} path - file to flush.
 * @returns {boolean} true when the flush succeeded.
 */
export function syncFile(path) {
  let handle;
  try {
    handle = openSync(path, 'r');
    fsyncSync(handle);
    return true;
  } catch {
    return false;
  } finally {
    if (handle !== undefined) {
      try {
        closeSync(handle);
      } catch {
        // already closed
      }
    }
  }
}

/** Flush a directory entry, so a completed rename survives a power loss. */
function syncDirectory(path) {
  if (process.platform === 'win32') return false;
  let handle;
  try {
    handle = openSync(path, 'r');
    fsyncSync(handle);
    return true;
  } catch {
    return false;
  } finally {
    if (handle !== undefined) {
      try {
        closeSync(handle);
      } catch {
        // already closed
      }
    }
  }
}

/**
 * The plugin's runtime state store.
 *
 * Holds the document in memory and exposes it synchronously, because the
 * dispatcher sits on the hot path of every model request and must not await a
 * file read to pick a key.
 */
export class StateStore {
  /**
   * @param {{dir?: string, filename?: string}} [options] - path overrides.
   */
  constructor(options = {}) {
    const dir = options.dir ?? homePath(STATE_DIRNAME);
    this.dir = dir;
    this.path = options.filename ?? join(dir, 'state.json');
    this.doc = normalizeDocument(readJson(this.path));
    this.dirty = false;
    this.lastError = '';
  }

  /** The pool state record for `id`, created on first use. */
  pool(id) {
    let state = this.doc.pools[id];
    if (!state) {
      state = newPoolState();
      this.doc.pools[id] = state;
    }
    return state;
  }

  /** Read-only view of every pool's state. */
  pools() {
    return this.doc.pools;
  }

  /** Last-seen identifying suffix for a credential ref. */
  usageFor(sessionId, poolId, ref) {
    const row = this.doc.sessionUsage[JSON.stringify([sessionId, poolId, ref])];
    return { selections: row?.selections ?? 0, requests: row?.requests ?? 0 };
  }

  selectedFor(sessionId, poolId) {
    return this.doc.sessionSelections[JSON.stringify([sessionId, poolId])] ?? '';
  }

  selectFor(sessionId, poolId, ref) {
    const id = JSON.stringify([sessionId, poolId]);
    if (this.doc.sessionSelections[id] === ref) return;
    this.doc.sessionSelections[id] = ref;
    this.recordUsage(sessionId, poolId, ref, 'selections');
  }

  recordUsage(sessionId, poolId, ref, field) {
    if (!['selections', 'requests'].includes(field)) return;
    const id = JSON.stringify([sessionId, poolId, ref]);
    const row = { ...this.doc.sessionUsage[id], ...this.usageFor(sessionId, poolId, ref) };
    row[field] += 1;
    this.doc.sessionUsage[id] = row;
    this.dirty = true;
  }

  tailOf(ref) {
    return this.doc.tails[ref] ?? '';
  }

  /** Remember a suffix (never the value) so the panel can identify the key. */
  setTail(ref, tail) {
    if (typeof tail !== 'string' || tail.length === 0 || tail.length > 16) return;
    if (this.doc.tails[ref] === tail) return;
    this.doc.tails[ref] = tail;
    this.dirty = true;
  }

  /** Forget a ref entirely. */
  forgetRef(ref) {
    for (const [id, selected] of Object.entries(this.doc.sessionSelections)) {
      if (selected === ref) { delete this.doc.sessionSelections[id]; this.dirty = true; }
    }
    for (const id of Object.keys(this.doc.sessionUsage)) {
      try {
        if (JSON.parse(id)[2] === ref) { delete this.doc.sessionUsage[id]; this.dirty = true; }
      } catch { /* ignore an older malformed cache key */ }
    }
    if (ref in this.doc.tails) {
      delete this.doc.tails[ref];
      this.dirty = true;
    }
    for (const state of Object.values(this.doc.pools)) {
      if (ref in state.keys) {
        delete state.keys[ref];
        this.dirty = true;
      }
      for (const modelState of Object.values(state.models ?? {})) {
        if (ref in modelState.keys) {
          delete modelState.keys[ref];
          this.dirty = true;
        }
      }
    }
  }

  /** The circuit record for a provider route. */
  circuit(provider) {
    let record = this.doc.circuit[provider];
    if (!record) {
      record = { state: 'closed', fails: 0, openedAt: 0, failures: 0 };
      this.doc.circuit[provider] = record;
    }
    return record;
  }

  /** Mark the document as needing a write. */
  touch() {
    this.dirty = true;
  }

  /**
   * Persist when dirty.
   *
   * @returns {{ok: boolean, error?: string}} the outcome.
   */
  flush() {
    if (!this.dirty) return { ok: true };
    this.doc.savedAt = Date.now();
    try {
      writeJsonDurable(this.path, this.doc);
      this.dirty = false;
      this.lastError = '';
      return { ok: true };
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      return { ok: false, error: this.lastError };
    }
  }
}
