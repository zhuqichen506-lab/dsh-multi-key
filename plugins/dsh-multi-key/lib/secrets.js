// lib/secrets.js — where key values actually live.
//
// Two backends, in preference order:
//
//   1. The harness credentials seam (`ctx.credentials.set/resolve/unset`).
//      Values land in `$DSH_HOME/.credentials.yaml`, which the harness owns:
//      it enforces owner-only permissions, takes a cross-process write lock,
//      keeps a live-reload watcher, and reports `describe()` status for a
//      "configured" badge. This is the sanctioned store and the default.
//
//   2. A plugin-owned sealed file, used only when no credentials service is
//      mounted. AES-256-GCM with a key derived by scrypt from a machine-local
//      secret. It fails *closed*: a missing secret, a wrong key, or a failed
//      auth tag makes the value unreadable and the plugin says so, rather than
//      silently returning plaintext or ciphertext.
//
// What this module refuses to do, on purpose:
//
//   * It never encrypts a value on its way *into* the credentials seam. A ref
//     is a promise that the stored string is the secret; every other consumer
//     (the Models page, `llm-pi-ai`'s discovery probe, any third-party adapter)
//     reads it directly. Writing ciphertext there forces every reader through
//     this plugin's patch or leaves them with garbage. The published
//     key-rotation plugin does exactly that, and its own `decryptSecret()`
//     returns the ciphertext on a wrong key, which then reaches the provider as
//     a credential.
//
//   * It never returns a value it could not prove it decrypted. There is no
//     `return ciphertext` path here.
//
// Honest limits, which the README repeats: a process running as the same OS
// user can read either store. The credentials seam is a discretion boundary,
// not a security boundary — DSH ships no OS keychain provider, and the agent's
// own tool processes run as the user.
import {
  createCipheriv, createDecipheriv, randomBytes, scryptSync, timingSafeEqual,
} from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homePath, keyTail, readJsonIfPresent } from './util.js';
// Reuse the state store's writer so both documents share one durability policy
// (atomic rename, best-effort fsync, 0600 file / 0700 directory).
import { writeJsonDurable } from './store.js';

/** Sealed-file format version. */
const SEAL_VERSION = 1;
const ALG = 'aes-256-gcm';
const IV_BYTES = 12;
const SALT_BYTES = 16;
const KEY_BYTES = 32;
/** scrypt cost: N=2^15, r=8, p=1 — ~100 ms on a desktop, well inside a write path. */
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/** Environment variable that may carry the sealing password. */
export const SEAL_ENV = 'DSH_MULTI_KEY_SECRET';

/**
 * Secret backend over the harness credentials seam.
 *
 * @param {object} credentials - the `credentials` service (or a compatible object).
 */
export function createCredentialsBackend(credentials) {
  return {
    kind: 'credentials',
    /** @returns {Promise<string|undefined>} the value, or undefined when unset. */
    async get(ref) {
      const hit = await credentials.resolve(ref);
      const value = hit && typeof hit.value === 'string' ? hit.value : undefined;
      return value === '' ? undefined : value;
    },
    /** @returns {Promise<void>} */
    async set(ref, value) {
      await credentials.set(ref, value);
    },
    /** @returns {Promise<void>} */
    async remove(ref) {
      await credentials.unset(ref);
    },
    /** @returns {Promise<{configured: boolean, source?: string, writable: boolean}>} */
    async describe(ref) {
      const info = await credentials.describe(ref);
      return {
        configured: Boolean(info?.configured),
        source: typeof info?.source === 'string' ? info.source : undefined,
        writable: info?.writable !== false,
      };
    },
    /** Values are only ever read on demand; nothing is cached here. */
    clearCache() {},
  };
}

/**
 * Sealed-file secret backend. Selected only when the credentials seam is
 * absent, and named as such in `/status` so the panel can say so out loud.
 *
 * @param {{dir?: string}} [options] - directory override.
 */
export function createSealedBackend(options = {}) {
  const dir = options.dir ?? homePath('dsh-multi-key');
  const path = join(dir, 'secrets.json');
  const keyPath = join(dir, 'seal.key');
  /** @type {Buffer|undefined} */
  let cachedKey;
  let cachedPassword;

  /** The sealing password: environment first, then a local key file. */
  function password() {
    const fromEnv = process.env[SEAL_ENV];
    if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim();
    if (cachedPassword !== undefined) return cachedPassword;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!existsSync(keyPath)) {
      const generated = randomBytes(32).toString('base64url');
      // `wx` so two racing starts cannot silently replace each other's key.
      writeFileSync(keyPath, `${generated}\n`, { mode: 0o600, flag: 'wx', encoding: 'utf8' });
      if (process.platform !== 'win32') {
        try {
          chmodSync(keyPath, 0o600);
        } catch {
          // best effort; the mode above already covers a fresh file
        }
      }
    }
    cachedPassword = readFileSync(keyPath, 'utf8').trim();
    if (cachedPassword === '') throw new Error('dsh-multi-key: seal key file is empty');
    return cachedPassword;
  }

  /** Derive the AES key with a real KDF, never a bare hash. */
  function deriveKey(salt) {
    if (cachedKey !== undefined) return cachedKey;
    cachedKey = scryptSync(password(), salt, KEY_BYTES, SCRYPT);
    return cachedKey;
  }

  function readDocument() {
    const raw = readJsonIfPresent(path);
    if (!raw || typeof raw !== 'object') return { version: SEAL_VERSION, salt: '', records: {} };
    return {
      version: Number.isFinite(raw.version) ? raw.version : SEAL_VERSION,
      salt: typeof raw.salt === 'string' ? raw.salt : '',
      records: raw.records && typeof raw.records === 'object' ? raw.records : {},
    };
  }

  function seal(document, ref, value) {
    let salt = document.salt;
    if (salt === '') {
      salt = randomBytes(SALT_BYTES).toString('base64');
      document.salt = salt;
      cachedKey = undefined; // a new salt invalidates the derived key
    }
    const key = deriveKey(Buffer.from(salt, 'base64'));
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALG, key, iv);
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    document.records[ref] = {
      v: SEAL_VERSION,
      alg: ALG,
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      ct: ciphertext.toString('base64'),
      at: Date.now(),
    };
  }

  function unseal(document, ref) {
    const record = document.records[ref];
    if (!record || typeof record !== 'object') return undefined;
    if (record.alg !== ALG || typeof record.iv !== 'string' || typeof record.tag !== 'string' || typeof record.ct !== 'string') {
      throw new Error(`dsh-multi-key: sealed record for ${ref} has an unsupported shape`);
    }
    const key = deriveKey(Buffer.from(document.salt, 'base64'));
    const decipher = createDecipheriv(ALG, key, Buffer.from(record.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(record.tag, 'base64'));
    // Any failure here throws. There is deliberately no fallback that returns
    // the ciphertext: unreadable must be unreadable.
    return Buffer.concat([decipher.update(Buffer.from(record.ct, 'base64')), decipher.final()]).toString('utf8');
  }

  return {
    kind: 'sealed-file',
    path,
    async get(ref) {
      const document = readDocument();
      if (!(ref in document.records)) return undefined;
      return unseal(document, ref);
    },
    async set(ref, value) {
      const document = readDocument();
      seal(document, ref, value);
      writeJsonDurable(path, document);
    },
    async remove(ref) {
      const document = readDocument();
      if (!(ref in document.records)) return;
      delete document.records[ref];
      writeJsonDurable(path, document);
    },
    async describe(ref) {
      const document = readDocument();
      return { configured: ref in document.records, source: 'sealed-file', writable: true };
    },
    clearCache() {
      cachedKey = undefined;
      cachedPassword = undefined;
    },
  };
}

/**
 * Pick the backend once, at activation.
 *
 * @param {{settings?: object, dir?: string}} [options]
 * @returns {object} a secret backend.
 */
export function createSecretStore(options = {}) {
  const credentials = options.credentials;
  if (credentials && typeof credentials.resolve === 'function' && typeof credentials.set === 'function') {
    return createCredentialsBackend(credentials);
  }
  return createSealedBackend({ dir: options.dir });
}

/** Timing-safe string compare, used where a value is checked against itself. */
export function constantTimeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export { keyTail };
