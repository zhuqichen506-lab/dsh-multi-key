// tools/selfcheck.mjs — verify the plugin's pure logic and its Config schema
// without booting DSH.
//
// Two things are checked:
//   1. The pure modules (util / classify / pool / store) behave as designed.
//   2. The Config schema actually resolves through the *vendored* schemastery
//      that ships inside DSH, which is the copy the plugin will see at
//      activation. A schema that throws at import time would take the whole
//      plugin down, so this is the highest-value check available offline.
//
// Run: node tools/selfcheck.mjs
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const profileDir = process.env.DSH_PROFILE_DIR;
const profileRequire = createRequire(profileDir ? join(profileDir, 'package.json')
  : join(import.meta.dirname, '..', 'plugins', 'dsh-multi-key', 'package.json'));

let failures = 0;
let checks = 0;
function check(name, fn) {
  checks += 1;
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures += 1;
    console.log(`  FAIL ${name}\n       ${error instanceof Error ? error.message : String(error)}`);
  }
}
async function checkAsync(name, fn) {
  checks += 1;
  try {
    await fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures += 1;
    console.log(`  FAIL ${name}\n       ${error instanceof Error ? error.message : String(error)}`);
  }
}

// Resolve against this file's own directory, so the suite works from any cwd.
// (`join(new URL(...).pathname)` walks up the wrong tree and silently imports a
// different file or none at all.)
const pluginRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'plugins', 'dsh-multi-key');
const pluginRequire = createRequire(join(pluginRoot, 'package.json'));
const mod = (name) => pathToFileURL(join(pluginRoot, 'lib', name)).href;

const util = await import(mod('util.js'));
const classify = await import(mod('classify.js'));
const pool = await import(mod('pool.js'));
const store = await import(mod('store.js'));

console.log('\n# util');
check('keyTail keeps the last N characters', () => {
  assert.equal(util.keyTail('sk-abcdef123456', 6), '123456');
});
check('keyTail degrades to *** for a short value', () => {
  assert.equal(util.keyTail('abc', 6), '***');
  assert.equal(util.keyTail('', 6), '***');
  assert.equal(util.keyTail(undefined, 6), '***');
});
check('keyTail never returns the whole value at the boundary', () => {
  assert.equal(util.keyTail('abcdef', 6), '***');
  assert.equal(util.keyTail('abcdefg', 6), 'bcdefg');
});
check('resolveHome honours DSH_HOME', () => {
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = join(tmpdir(), 'dsh-home-fixture');
  try {
    assert.equal(util.resolveHome(), join(tmpdir(), 'dsh-home-fixture'));
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
  }
});
check('resolveHome treats a blank DSH_HOME as unset', () => {
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = '   ';
  try {
    assert.match(util.resolveHome(), /\.dsh$/);
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
  }
});
check('isTrustedRequest rejects a foreign Origin but allows same-origin', () => {
  assert.equal(util.isTrustedRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: {} }, true), true);
  assert.equal(util.isTrustedRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: { origin: 'http://evil.test', host: '127.0.0.1:19387' } }, true), false);
  assert.equal(util.isTrustedRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: { origin: 'http://127.0.0.1:19387', host: '127.0.0.1:19387' } }, true), true);
  assert.equal(util.isTrustedRequest({ socket: { remoteAddress: '10.0.0.5' }, headers: {} }, true), false);
  assert.equal(util.isTrustedRequest({ socket: { remoteAddress: '10.0.0.5' }, headers: {} }, false), true);
});

console.log('\n# classify');
// Forward the context argument too: dropping it silently made the abort case
// untestable, and the assertion that caught it was reading the wrong branch.
const verdict = (failure, context) => classify.classifyFailure(failure, context);
check('QUOTA code rotates and lands in the quota bucket', () => {
  const v = verdict({ code: 'QUOTA', message: 'insufficient balance' });
  assert.equal(v.decision, 'switch');
  assert.equal(v.class, 'quota');
  assert.equal(v.soft, false);
});
check('HTTP 429 rotates as temporary rate-limit', () => {
  const v = verdict({ status: 429, message: 'too many requests', code: 'RATE_LIMIT' });
  assert.equal(v.decision, 'switch');
  assert.equal(v.class, 'rate-limit');
});
check('401 rotates as auth', () => {
  const v = verdict({ status: 401, message: 'unauthorized' });
  assert.equal(v.decision, 'switch');
  assert.equal(v.class, 'auth');
});
check('prose-only quota wording is caught', () => {
  const v = verdict({ status: 400, message: 'You exceeded your current quota, please check your plan and billing details' });
  assert.equal(v.decision, 'switch');
  assert.equal(v.class, 'quota');
});
check('502 surfaces as a soft transient failure, not a bad key', () => {
  const v = verdict({ status: 502, message: 'bad gateway', code: 'SERVER' });
  assert.equal(v.decision, 'surface');
  assert.equal(v.soft, true);
  assert.equal(v.class, 'transient');
});
check('a DNS failure is classed unreachable', () => {
  const v = verdict({ code: 'TRANSPORT', message: 'getaddrinfo ENOTFOUND api.example.test', status: 0 });
  assert.equal(v.decision, 'switch');
  assert.equal(v.class, 'unreachable');
  assert.equal(v.soft, true);
});
check('context overflow does NOT rotate', () => {
  const v = verdict({ code: 'CONTEXT_WINDOW_EXCEEDED', message: 'context length exceeded' });
  assert.equal(v.decision, 'surface');
});
check('HTTP 400 does NOT rotate', () => {
  assert.equal(verdict({ status: 400, message: 'bad request' }).decision, 'surface');
});
check('an abort never rotates', () => {
  assert.equal(verdict({ code: 'ABORTED', message: 'aborted' }).decision, 'abort');
  assert.equal(verdict({ message: 'x' }, { aborted: true }).decision, 'abort');
});
check('a finish chunk is understood as a failure carrier', () => {
  const v = verdict({ type: 'finish', reason: { kind: 'error', failure: { code: 'QUOTA', message: 'no balance', status: 402 } } });
  assert.equal(v.decision, 'switch');
  assert.equal(v.class, 'quota');
  assert.equal(v.status, 402);
});
check('an Error instance is understood', () => {
  const error = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
  const v = verdict(error);
  assert.equal(v.decision, 'switch');
  assert.equal(v.class, 'unreachable');
});
check('cooldownFor grows exponentially and respects the ceiling', () => {
  const retry = { cooldownMs: 1000, cooldownMaxMs: 4000, quotaCooldownMs: 60000, requeueAfterCooldown: true };
  const noJitter = () => 0.5; // (random()*2-1) === 0 => no jitter
  const soft = { class: 'transient', soft: true };
  assert.equal(classify.cooldownFor(soft, 1, retry, undefined, noJitter), 1000);
  const hard = { class: 'unknown', soft: false };
  assert.equal(classify.cooldownFor(hard, 1, retry, undefined, noJitter), 1000);
  assert.equal(classify.cooldownFor(hard, 2, retry, undefined, noJitter), 2000);
  assert.equal(classify.cooldownFor(hard, 3, retry, undefined, noJitter), 4000);
  assert.equal(classify.cooldownFor(hard, 4, retry, undefined, noJitter), 4000);
});
check('cooldownFor honours a provider retry-after hint', () => {
  const retry = { cooldownMs: 1000, cooldownMaxMs: 10000, quotaCooldownMs: 60000, requeueAfterCooldown: true };
  const asked = classify.cooldownFor({ class: 'transient', soft: true }, 1, retry, 5000, () => 0.5);
  assert.equal(asked, 5000);
});
check('cooldownFor gives auth an hour-long floor', () => {
  const retry = { cooldownMs: 1000, cooldownMaxMs: 10000, quotaCooldownMs: 1000, requeueAfterCooldown: true };
  const auth = classify.cooldownFor({ class: 'auth', soft: false }, 1, retry, undefined, () => 0.5);
  assert.equal(auth, 3600000);
});

console.log('\n# pool');
const retryCfg = { cooldownMs: 60000, cooldownMaxMs: 600000, quotaCooldownMs: 1800000, requeueAfterCooldown: true, maxSwitchesPerStep: 0, switchEveryCalls: 0 };
const makePool = (entries, strategy = 'priority') => ({ id: 'p', provider: 'prov', enabled: true, strategy, entries });

check('priority order runs smallest priority first', () => {
  const p = makePool([
    { ref: 'A', name: '', priority: 300, enabled: true },
    { ref: 'B', name: '', priority: 100, enabled: true },
    { ref: 'C', name: '', priority: 200, enabled: true },
  ]);
  const s = pool.newPoolState();
  const order = pool.candidateOrder(p, s).map((e) => e.ref);
  assert.deepEqual(order, ['B', 'C', 'A']);
});
check('array order breaks a priority tie', () => {
  const p = makePool([
    { ref: 'A', name: '', priority: 100, enabled: true },
    { ref: 'B', name: '', priority: 100, enabled: true },
  ]);
  const s = pool.newPoolState();
  assert.deepEqual(pool.candidateOrder(p, s).map((e) => e.ref), ['A', 'B']);
});
check('selectKey picks the top-priority usable key', () => {
  const p = makePool([
    { ref: 'A', name: '', priority: 100, enabled: true },
    { ref: 'B', name: '', priority: 200, enabled: true },
  ]);
  const s = pool.newPoolState();
  assert.equal(pool.selectKey(p, s, retryCfg, 1000).ref, 'A');
});
check('selectKey skips a key that is mid-cooldown', () => {
  const p = makePool([
    { ref: 'A', name: '', priority: 100, enabled: true },
    { ref: 'B', name: '', priority: 200, enabled: true },
  ]);
  const s = pool.newPoolState();
  pool.penalize(p, s, 'A', { class: 'quota', code: 'QUOTA', soft: false }, 60000, 1000);
  assert.equal(pool.selectKey(p, s, retryCfg, 2000).ref, 'B');
});
check('selectKey skips a disabled key', () => {
  const p = makePool([
    { ref: 'A', name: '', priority: 100, enabled: false },
    { ref: 'B', name: '', priority: 200, enabled: true },
  ]);
  const s = pool.newPoolState();
  assert.equal(pool.selectKey(p, s, retryCfg, 1000).ref, 'B');
});
check('selectKey skips keys already tried in this request', () => {
  const p = makePool([
    { ref: 'A', name: '', priority: 100, enabled: true },
    { ref: 'B', name: '', priority: 200, enabled: true },
  ]);
  const s = pool.newPoolState();
  assert.equal(pool.selectKey(p, s, retryCfg, 1000, new Set(['A'])).ref, 'B');
});
check('selectKey returns undefined when everything is cooling', () => {
  const p = makePool([{ ref: 'A', name: '', priority: 100, enabled: true }]);
  const s = pool.newPoolState();
  pool.penalize(p, s, 'A', { class: 'quota', code: 'QUOTA', soft: false }, 60000, 1000);
  assert.equal(pool.selectKey(p, s, retryCfg, 2000), undefined);
});
check('an elapsed cooldown re-admits the key when requeue is on', () => {
  const p = makePool([
    { ref: 'A', name: '', priority: 100, enabled: true },
    { ref: 'B', name: '', priority: 200, enabled: true },
  ]);
  const s = pool.newPoolState();
  pool.penalize(p, s, 'A', { class: 'quota', code: 'QUOTA', soft: false }, 60000, 1000);
  assert.equal(pool.selectKey(p, s, retryCfg, 2000).ref, 'B');
  const revived = pool.sweepCooldowns(s, retryCfg, 61001);
  assert.deepEqual(revived, ['A']);
  assert.equal(pool.selectKey(p, s, retryCfg, 61001).ref, 'A');
});
check('with requeue off a cooled key stays out until probed', () => {
  const retryOff = { ...retryCfg, requeueAfterCooldown: false };
  const p = makePool([{ ref: 'A', name: '', priority: 100, enabled: true }]);
  const s = pool.newPoolState();
  pool.penalize(p, s, 'A', { class: 'quota', code: 'QUOTA', soft: false }, 60000, 1000);
  pool.sweepCooldowns(s, retryOff, 999999);
  assert.equal(pool.selectKey(p, s, retryOff, 999999), undefined);
  pool.recordProbe(s, 'A', { outcome: 'ok', latencyMs: 120 }, 999999, 60000);
  assert.equal(pool.selectKey(p, s, retryOff, 999999).ref, 'A');
});
check('soft failures do not grow the penalty counter', () => {
  const p = makePool([{ ref: 'A', name: '', priority: 100, enabled: true }]);
  const s = pool.newPoolState();
  pool.penalize(p, s, 'A', { class: 'transient', code: 'SERVER', soft: true }, 1000, 1000);
  pool.penalize(p, s, 'A', { class: 'transient', code: 'SERVER', soft: true }, 1000, 2000);
  assert.equal(pool.keyStateOf(s, 'A').failCount, 0);
});
check('a hard failure grows the penalty counter', () => {
  const p = makePool([{ ref: 'A', name: '', priority: 100, enabled: true }]);
  const s = pool.newPoolState();
  pool.penalize(p, s, 'A', { class: 'quota', code: 'QUOTA', soft: false }, 1000, 1000);
  assert.equal(pool.keyStateOf(s, 'A').failCount, 1);
});
check('a success clears the penalty and counts the call', () => {
  const p = makePool([
    { ref: 'A', name: '', priority: 100, enabled: true },
    { ref: 'B', name: '', priority: 200, enabled: true },
  ]);
  const s = pool.newPoolState();
  pool.penalize(p, s, 'A', { class: 'quota', code: 'QUOTA', soft: false }, 60000, 1000);
  pool.recordSuccess(p, s, 'A', 2000);
  assert.equal(pool.keyStateOf(s, 'A').status, 'healthy');
  assert.equal(pool.keyStateOf(s, 'A').failCount, 0);
  assert.equal(pool.keyStateOf(s, 'A').successCount, 1);
});
check('switchEveryCalls rotates in even shares', () => {
  const retryEvery = { ...retryCfg, switchEveryCalls: 2 };
  const p = makePool([
    { ref: 'A', name: '', priority: 100, enabled: true },
    { ref: 'B', name: '', priority: 200, enabled: true },
  ]);
  const s = pool.newPoolState();
  const sequence = [];
  for (let call = 0; call < 4; call += 1) {
    const picked = pool.selectKey(p, s, retryEvery, 1000 + call);
    sequence.push(picked.ref);
    pool.recordSuccess(p, s, picked.ref, 1100 + call);
  }
  // Each key serves a full share of 2 before handing over; the rule is a cycle,
  // so it keeps firing beyond the first handover.
  assert.deepEqual(sequence, ['A', 'A', 'B', 'B']);
  const again = pool.selectKey(p, s, retryEvery, 1200);
  assert.equal(again.ref, 'A', 'rotation continues past the second key');
});
check('switchEveryCalls=1 alternates every request', () => {
  const retryEvery = { ...retryCfg, switchEveryCalls: 1 };
  const p = makePool([
    { ref: 'A', name: '', priority: 100, enabled: true },
    { ref: 'B', name: '', priority: 200, enabled: true },
  ]);
  const s = pool.newPoolState();
  const sequence = [];
  for (let call = 0; call < 4; call += 1) {
    const picked = pool.selectKey(p, s, retryEvery, 1000 + call);
    sequence.push(picked.ref);
    pool.recordSuccess(p, s, picked.ref, 1100 + call);
  }
  assert.deepEqual(sequence, ['A', 'B', 'A', 'B']);
});
check('switchEveryCalls keeps the incumbent when every other key is cooling', () => {
  const retryEvery = { ...retryCfg, switchEveryCalls: 1 };
  const p = makePool([
    { ref: 'A', name: '', priority: 100, enabled: true },
    { ref: 'B', name: '', priority: 200, enabled: true },
  ]);
  const s = pool.newPoolState();
  const first = pool.selectKey(p, s, retryEvery, 1000);
  pool.recordSuccess(p, s, first.ref, 1001);
  // B is mid-cooldown: the pool must keep serving from A, not fail.
  pool.penalize(p, s, 'B', { class: 'quota', code: 'QUOTA', soft: false }, 60000, 1002);
  assert.equal(pool.selectKey(p, s, retryEvery, 1003).ref, 'A');
});
check('round-robin advances from the pointer', () => {
  const p = makePool([
    { ref: 'A', name: '', priority: 100, enabled: true },
    { ref: 'B', name: '', priority: 200, enabled: true },
    { ref: 'C', name: '', priority: 300, enabled: true },
  ], 'round-robin');
  const s = pool.newPoolState();
  assert.equal(pool.selectKey(p, s, retryCfg, 1000).ref, 'A');
  pool.recordSuccess(p, s, 'A', 1001);
  assert.equal(pool.selectKey(p, s, retryCfg, 1002).ref, 'B');
  pool.recordSuccess(p, s, 'B', 1003);
  assert.equal(pool.selectKey(p, s, retryCfg, 1004).ref, 'C');
});
check('a missing or zero maxConcurrency means unlimited', () => {
  assert.equal(pool.concurrencyCap({ maxConcurrency: 3 }), 3);
  assert.equal(pool.concurrencyCap({ maxConcurrency: 0 }), Infinity);
  assert.equal(pool.concurrencyCap({}), Infinity);
  assert.equal(pool.hasCapacity({ ref: 'A', maxConcurrency: 2 }, new Map([['A', 1]])), true);
  assert.equal(pool.hasCapacity({ ref: 'A', maxConcurrency: 2 }, new Map([['A', 2]])), false);
  assert.equal(pool.hasCapacity({ ref: 'A', maxConcurrency: 0 }, new Map([['A', 999]])), true);
});
check('single-key dispatch waits for its preferred key instead of spilling', () => {
  const p = makePool([
    { ref: 'A', name: '', priority: 100, enabled: true, maxConcurrency: 1 },
    { ref: 'B', name: '', priority: 200, enabled: true, maxConcurrency: 1 },
  ]);
  const s = pool.newPoolState();
  const load = new Map([['A', 1]]);
  assert.deepEqual(pool.selectDispatchKey(p, s, retryCfg, 1000, new Set(), load), { wait: true },
    'B has a free slot, but parallel dispatch is off: A must not be bypassed');
  load.delete('A');
  assert.equal(pool.selectDispatchKey(p, s, retryCfg, 1000, new Set(), load).entry.ref, 'A');
});
check('parallel fill uses the first key until its cap, then the next', () => {
  const p = {
    ...makePool([
      { ref: 'A', name: '', priority: 100, enabled: true, maxConcurrency: 2 },
      { ref: 'B', name: '', priority: 200, enabled: true, maxConcurrency: 2 },
    ]),
    parallel: { enabled: true, strategy: 'fill', waitMs: 30000 },
  };
  const s = pool.newPoolState();
  const load = new Map();
  assert.equal(pool.selectDispatchKey(p, s, retryCfg, 1000, new Set(), load).entry.ref, 'A');
  load.set('A', 1);
  assert.equal(pool.selectDispatchKey(p, s, retryCfg, 1000, new Set(), load).entry.ref, 'A',
    'fill keeps the first key until it reaches its cap');
  load.set('A', 2);
  assert.equal(pool.selectDispatchKey(p, s, retryCfg, 1000, new Set(), load).entry.ref, 'B');
  load.set('B', 2);
  assert.deepEqual(pool.selectDispatchKey(p, s, retryCfg, 1000, new Set(), load), { wait: true });
});
check('parallel balance picks the least busy participating key', () => {
  const p = {
    ...makePool([
      { ref: 'A', name: '', priority: 100, enabled: true, maxConcurrency: 3 },
      { ref: 'B', name: '', priority: 200, enabled: true, maxConcurrency: 3 },
      { ref: 'C', name: '', priority: 300, enabled: true, maxConcurrency: 3 },
    ]),
    parallel: { enabled: true, strategy: 'balance', waitMs: 30000 },
  };
  const s = pool.newPoolState();
  assert.equal(pool.selectDispatchKey(p, s, retryCfg, 1000, new Set(), new Map()).entry.ref, 'A');
  assert.equal(pool.selectDispatchKey(p, s, retryCfg, 1000, new Set(), new Map([['A', 2], ['B', 1]])).entry.ref, 'C');
  assert.equal(pool.selectDispatchKey(p, s, retryCfg, 1000, new Set(), new Map([['A', 1], ['B', 1], ['C', 1]])).entry.ref, 'A',
    'priority order breaks a load tie');
});
check('unmarked keys only take over after a failed attempt', () => {
  const p = {
    ...makePool([
      { ref: 'A', name: '', priority: 100, enabled: true, maxConcurrency: 1, parallel: false },
      { ref: 'B', name: '', priority: 200, enabled: true, maxConcurrency: 1 },
    ]),
    parallel: { enabled: true, strategy: 'fill', waitMs: 30000 },
  };
  const s = pool.newPoolState();
  const load = new Map([['B', 1]]);
  assert.deepEqual(pool.selectDispatchKey(p, s, retryCfg, 1000, new Set(), load), { wait: true },
    'a first attempt must not spill onto an unmarked key');
  const retried = pool.selectDispatchKey(p, s, retryCfg, 1000, new Set(['B']), load);
  assert.equal(retried.entry.ref, 'A', 'after B failed, the unmarked key is the failover');
});
check('a pool with no participating key stays single-key', () => {
  const p = {
    ...makePool([
      { ref: 'A', name: '', priority: 100, enabled: true, maxConcurrency: 1, parallel: false },
      { ref: 'B', name: '', priority: 200, enabled: true, maxConcurrency: 1, parallel: false },
    ]),
    parallel: { enabled: true, strategy: 'balance', waitMs: 30000 },
  };
  const s = pool.newPoolState();
  const load = new Map([['A', 1]]);
  assert.deepEqual(pool.selectDispatchKey(p, s, retryCfg, 1000, new Set(), load), { wait: true });
});
check('reconcileKeys drops state for a removed ref', () => {
  const p = makePool([{ ref: 'A', name: '', priority: 100, enabled: true }]);
  const s = pool.newPoolState();
  pool.keyStateOf(s, 'GONE').failCount = 9;
  pool.reconcileKeys(p, s);
  assert.equal('GONE' in s.keys, false);
  assert.equal('A' in s.keys, true);
});
check('summarize counts each bucket separately', () => {
  const p = makePool([
    { ref: 'A', name: '', priority: 100, enabled: true },
    { ref: 'B', name: '', priority: 200, enabled: true },
    { ref: 'C', name: '', priority: 300, enabled: true },
    { ref: 'D', name: '', priority: 400, enabled: false },
  ]);
  const s = pool.newPoolState();
  pool.penalize(p, s, 'B', { class: 'quota', code: 'QUOTA', soft: false }, 60000, 1000);
  pool.penalize(p, s, 'C', { class: 'unreachable', code: 'TRANSPORT', soft: true }, 60000, 1000);
  const summary = pool.summarize(p, s, retryCfg, 2000);
  assert.deepEqual(summary, {
    total: 4, enabled: 3, available: 1, exhausted: 1, unreachable: 1, auth: 0, cooling: 0, disabled: 1,
  });
});

console.log('\n# store');
const tempDir = mkdtempSync(join(tmpdir(), 'dsh-mk-selfcheck-'));
try {
  check('a missing state file degrades to an empty document', () => {
    const s = new store.StateStore({ dir: tempDir });
    assert.deepEqual(s.pools(), {});
    assert.equal(s.tailOf('X'), '');
  });
  check('state round-trips through a durable write', () => {
    const s = new store.StateStore({ dir: tempDir });
    const p = makePool([{ ref: 'A', name: '', priority: 1, enabled: true }]);
    const ps = s.pool('p');
    pool.penalize(p, ps, 'A', { class: 'quota', code: 'QUOTA', soft: false }, 60000, 1000);
    s.setTail('A', '123456');
    s.touch();
    assert.equal(s.flush().ok, true);
    const reloaded = new store.StateStore({ dir: tempDir });
    assert.equal(reloaded.pool('p').keys.A.status, 'exhausted');
    assert.equal(reloaded.tailOf('A'), '123456');
  });
  check('a clean store is never rewritten', () => {
    const s = new store.StateStore({ dir: tempDir });
    assert.equal(s.dirty, false);
    assert.deepEqual(s.flush(), { ok: true });
  });
  check('a corrupt state file degrades instead of throwing', () => {
    const s = new store.StateStore({ dir: tempDir, filename: join(tempDir, 'broken.json') });
    assert.deepEqual(s.pools(), {});
    assert.equal(store.normalizeDocument({ pools: { p: 'nonsense' } }).pools.p !== undefined, true);
    assert.equal(store.normalizeDocument(null).version, store.STATE_VERSION);
  });
  check('forgetRef removes the tail and every pool record', () => {
    const s = new store.StateStore({ dir: tempDir });
    s.setTail('A', 'abcdef');
    s.pool('p').keys.A = pool.newKeyState();
    s.forgetRef('A');
    assert.equal(s.tailOf('A'), '');
    assert.equal('A' in s.pool('p').keys, false);
  });
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}

console.log('\n# config schema (vendored schemastery)');
// Prefer the copy vendored into the running profile, because that is what the
// plugin actually loads. A profile that has not installed its bundles yet (or
// a fresh checkout) falls back to the plugin's declared devDependency, so the
// offline suite stays runnable without pretending either copy is present.
let schemaPath;
try {
  schemaPath = profileRequire.resolve('@deepseek-ai/schemastery');
} catch {
  schemaPath = pluginRequire.resolve('@deepseek-ai/schemastery');
}
console.log(`  using ${schemaPath}`);
await checkAsync('Config imports and resolves a full document', async () => {
  const configModule = await import(pathToFileURL(join(pluginRoot, 'lib', 'config.js')).href);
  const Config = configModule.Config;
  assert.equal(typeof Config, 'function');
  const resolved = Config({
    pools: {
      hajimi: {
        provider: 'hajimi',
        entries: [
          { ref: 'DSH_MK_HAJIMI_1', name: '主账号', priority: 10 },
          { ref: 'DSH_MK_HAJIMI_2', name: '备用', priority: 20, enabled: false },
        ],
      },
    },
    fallbackModel: { enabled: true, provider: 'deepseek-account', model: 'deepseek-flash' },
    retry: { cooldownMs: 30000 },
    security: { revealEnabled: true, tailChars: 6 },
  });
  assert.equal(typeof resolved.pools.get, 'function', 'pools must be a Volatile box');
  const pools = resolved.pools.get();
  assert.equal(Array.isArray(pools.hajimi.entries), true);
  assert.equal(pools.hajimi.entries[0].ref, 'DSH_MK_HAJIMI_1');
  assert.equal(pools.hajimi.entries[0].priority, 10);
  assert.equal(pools.hajimi.entries[1].enabled, false);
  assert.equal(pools.hajimi.strategy, 'priority');
  assert.equal(resolved.retry.get().cooldownMs, 30000);
  assert.equal(resolved.security.get().revealEnabled, true);
});
await checkAsync('Config rejects an illegal credential ref', async () => {
  const configModule = await import(pathToFileURL(join(pluginRoot, 'lib', 'config.js')).href);
  assert.throws(() => configModule.Config({ pools: { p: { provider: 'x', entries: [{ ref: 'bad-ref' }] } } }));
});
await checkAsync('resolveConfig produces the resolved shape and drops duplicates', async () => {
  const configModule = await import(pathToFileURL(join(pluginRoot, 'lib', 'config.js')).href);
  const resolved = configModule.Config({ pools: { p: { provider: 'x', entries: [{ ref: 'OK_1' }, { ref: 'OK_1' }, { ref: 'OK_2', priority: 5 }] } } });
  // `resolved.pools.get()` is already the pool *map*; wrapping it in another
  // `{ p: ... }` would nest a second level and hide the pool from resolveConfig.
  const cfg = configModule.resolveConfig({
    pools: resolved.pools.get(),
    retry: resolved.retry.get(),
    probe: resolved.probe.get(),
    security: resolved.security.get(),
    fallbackModel: resolved.fallbackModel.get(),
  });
  assert.deepEqual(Object.keys(cfg.pools), ['p']);
  assert.deepEqual(cfg.pools.p.entries.map((e) => e.ref), ['OK_1', 'OK_2']);
  assert.equal(cfg.pools.p.entries[1].priority, 5);
  assert.equal(cfg.retry.cooldownMs, 60000);
  assert.equal(cfg.security.revealEnabled, false);
  assert.equal(cfg.security.tailChars, 6);
});
await checkAsync('resolveConfig drops a ref that bypassed the schema', async () => {
  const configModule = await import(pathToFileURL(join(pluginRoot, 'lib', 'config.js')).href);
  // The loader validates, but a hand-edited patch or a future schema change
  // could still deliver a bad ref; the dispatcher must not be handed one.
  const cfg = configModule.resolveConfig({
    pools: { p: { provider: 'x', entries: [{ ref: 'OK_1' }, { ref: 'bad ref' }, { ref: '' }] } },
  });
  assert.deepEqual(cfg.pools.p.entries.map((e) => e.ref), ['OK_1']);
});
await checkAsync('resolveConfig drops a pool with no provider', async () => {
  const configModule = await import(pathToFileURL(join(pluginRoot, 'lib', 'config.js')).href);
  const cfg = configModule.resolveConfig({ pools: { p: { entries: [{ ref: 'OK_1' }] }, q: { provider: 'x', entries: [] } } });
  assert.deepEqual(Object.keys(cfg.pools), ['q']);
});
await checkAsync('resolveConfig tolerates a Volatile-free (plain) config', async () => {
  const configModule = await import(pathToFileURL(join(pluginRoot, 'lib', 'config.js')).href);
  const cfg = configModule.resolveConfig({
    pools: { p: { provider: 'x', entries: [{ ref: 'OK_1', priority: 5 }] } },
  });
  assert.equal(cfg.pools.p.entries[0].priority, 5);
  assert.equal(cfg.pools.p.enabled, true);
});
await checkAsync('Config declares per-key concurrency and a pool parallel policy', async () => {
  const configModule = await import(pathToFileURL(join(pluginRoot, 'lib', 'config.js')).href);
  const resolved = configModule.Config({
    pools: {
      p: {
        provider: 'x',
        parallel: { enabled: true, strategy: 'balance', waitMs: 5000 },
        entries: [{ ref: 'OK_1', maxConcurrency: 3, parallel: false }],
      },
    },
  });
  const pool = resolved.pools.get().p;
  assert.equal(pool.entries[0].maxConcurrency, 3);
  assert.equal(pool.entries[0].parallel, false);
  assert.deepEqual(pool.parallel, { enabled: true, strategy: 'balance', waitMs: 5000 });
});
await checkAsync('resolveConfig defaults and sanitizes concurrency fields', async () => {
  const configModule = await import(pathToFileURL(join(pluginRoot, 'lib', 'config.js')).href);
  const defaults = configModule.resolveConfig({ pools: { p: { provider: 'x', entries: [{ ref: 'OK_1' }] } } });
  assert.equal(defaults.pools.p.entries[0].maxConcurrency, 0);
  assert.equal(defaults.pools.p.entries[0].parallel, true);
  assert.deepEqual(defaults.pools.p.parallel, { enabled: false, strategy: 'fill', waitMs: 30000 });

  const sanitized = configModule.resolveConfig({
    pools: {
      p: {
        provider: 'x',
        parallel: { strategy: 'nope', waitMs: -5 },
        entries: [{ ref: 'OK_1', maxConcurrency: -2, parallel: 'yes' }],
      },
    },
  });
  assert.equal(sanitized.pools.p.entries[0].maxConcurrency, 0, 'negative caps clamp to unlimited');
  assert.equal(sanitized.pools.p.entries[0].parallel, true);
  assert.deepEqual(sanitized.pools.p.parallel, { enabled: false, strategy: 'fill', waitMs: 0 });
});
await checkAsync('indexPools maps providers and refs', async () => {
  const configModule = await import(pathToFileURL(join(pluginRoot, 'lib', 'config.js')).href);
  const cfg = configModule.resolveConfig({
    pools: {
      a: { provider: 'prov', entries: [{ ref: 'K1' }] },
      b: { provider: 'prov', entries: [{ ref: 'K2' }] },
      c: { provider: 'other', entries: [{ ref: 'K3' }] },
    },
  });
  const index = configModule.indexPools(cfg);
  assert.equal(index.byProvider.get('prov').id, 'a', 'first pool wins a provider');
  assert.equal(index.byProvider.get('other').id, 'c');
  assert.deepEqual([...index.byRef.keys()].sort(), ['K1', 'K2', 'K3']);
  assert.equal(index.refToPool.get('K3'), 'c');
});
await checkAsync('resolveConfig keeps only the rotation overrides a pool declares', async () => {
  const configModule = await import(pathToFileURL(join(pluginRoot, 'lib', 'config.js')).href);
  const cfg = configModule.resolveConfig({
    retry: { cooldownMs: 60000, maxSwitchesPerStep: 0, switchEveryCalls: 0 },
    pools: {
      a: {
        provider: 'x',
        entries: [],
        retry: { switchEveryCalls: 3, cooldownMs: 0, quotaCooldownMs: 'nope', quotaDailyAt: '25:00', cooldownDailyAt: '08:00' },
      },
      b: { provider: 'y', entries: [] },
    },
  });
  // A declared 0 and a declared '' are values; a bad type or a non-time is not.
  assert.deepEqual(cfg.pools.a.retry, { cooldownMs: 0, cooldownDailyAt: '08:00', switchEveryCalls: 3 });
  assert.deepEqual(cfg.pools.b.retry, {}, 'an absent override block must stay empty');
  const effective = configModule.retryForPool(cfg, cfg.pools.a);
  assert.equal(effective.switchEveryCalls, 3);
  assert.equal(effective.cooldownMs, 0, 'an override of 0 is a real value, not "inherit"');
  assert.equal(effective.maxSwitchesPerStep, 0, 'a field the pool does not set follows the global policy');
  assert.equal(effective.quotaCooldownMs, 1800000);
  assert.equal(configModule.retryForPool(cfg, 'b'), cfg.retry, 'a pool without overrides shares the global block');
});
await checkAsync('the Config schema accepts a partial per-pool retry override', async () => {
  const configModule = await import(pathToFileURL(join(pluginRoot, 'lib', 'config.js')).href);
  const out = configModule.Config({ pools: { p: { provider: 'x', entries: [], retry: { switchEveryCalls: 2 } } } });
  const pools = out.pools.get();
  assert.deepEqual(pools.p.retry, { switchEveryCalls: 2 }, 'a partial override must not be filled with defaults');
});

console.log('\n# module wiring');
// Importing index.js is the closest thing to an activation check available
// without booting DSH: it exercises every top-level import, the Config schema
// build, and the plugin's export shape. A missing or misspelled import fails
// here rather than silently disabling the plugin in the profile.
await checkAsync('the bundle manifest follows the plugin spec of the current host', async () => {
  // The spec reads display metadata and icons from the manifest without
  // activating anything, so a wrong shape here costs a whole plugin row.
  const manifest = JSON.parse(readFileSync(join(pluginRoot, 'package.json'), 'utf8'));
  assert.equal(manifest.dsh.manifestVersion, 1, 'the manifest format identifier is 1');
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml');
  assert.ok(existsSync(join(pluginRoot, 'cordis.patch.yml')), 'the declared patch must exist');
  assert.equal(manifest.dsh.client.platform, 'web');
  assert.equal(manifest.dsh.client.immediately, true);
  assert.ok(Array.isArray(manifest.dsh.client.inject) && manifest.dsh.client.inject.length > 0,
    'activation order is declared through dsh.client.inject');
  for (const entry of ['.', './client', './icon', './locale/*.json']) {
    assert.equal(typeof manifest.exports[entry], 'string', `the manifest must export ${entry}`);
    const target = manifest.exports[entry].replace(/^\.\//, '');
    assert.ok(existsSync(join(pluginRoot, target.includes('*') ? target.split('/')[0] : target)),
      `the exported ${entry} must exist`);
  }
  assert.equal(typeof manifest.engines.dsh, 'string', 'engines.dsh sits beside engines.node, not inside dsh');
  assert.equal(manifest.engines.dsh, '^0.4.1-alpha.1', 'engines.dsh must accept the verified 0.4.1-alpha.1 host');
  assert.match(manifest.peerDependencies['@deepseek-ai/cordis'], /4\.3\.1/, 'cordis peer must target the host Cordis 4.3.1 line');
  assert.match(manifest.peerDependencies['@deepseek-ai/schemastery'], /3\.21\.1/, 'schemastery peer must target the host schemastery 3.21.1 line');
  assert.match(manifest.peerDependencies.react, /19\.3/, 'react peer must include the host React 19 runtime');
  assert.equal(manifest.dsh.engines, undefined);
  for (const file of ['index.js', 'client.js', 'icon.svg', 'cordis.patch.yml', 'lib']) {
    assert.ok(manifest.files.includes(file), `files must ship ${file}`);
  }
  const icon = readFileSync(join(pluginRoot, 'icon.svg'), 'utf8');
  assert.match(icon, /^\s*(<\?xml|<svg)/, 'the icon must be real SVG bytes, not just an accepted filename');
  for (const locale of ['en', 'zh']) {
    const dict = JSON.parse(readFileSync(join(pluginRoot, 'locale', `${locale}.json`), 'utf8'));
    assert.ok(dict.meta?.title && dict.meta?.description, `${locale} needs meta.title and meta.description`);
  }
});
await checkAsync('index.js imports and exports the plugin contract', async () => {
  const plugin = await import(pathToFileURL(join(pluginRoot, 'index.js')).href);
  assert.equal(plugin.name, 'dsh-multi-key');
  assert.equal(Array.isArray(plugin.inject), true);
  assert.equal(plugin.inject.includes('llm'), true);
  assert.equal(typeof plugin.apply, 'function');
  assert.equal(typeof plugin.Config, 'function');
});
await checkAsync('lib/bridge.js exposes the route table factory', async () => {
  const bridge = await import(pathToFileURL(join(pluginRoot, 'lib', 'bridge.js')).href);
  assert.equal(typeof bridge.createRoutes, 'function');
  assert.equal(typeof bridge.classifyForUi, 'function');
});
await checkAsync('lib/dispatch.js exposes the rotation engine', async () => {
  const dispatch = await import(pathToFileURL(join(pluginRoot, 'lib', 'dispatch.js')).href);
  assert.equal(typeof dispatch.Dispatcher, 'function');
  assert.equal(typeof dispatch.MARKER, 'string');
  assert.equal(typeof dispatch.preserveScope, 'function');
  assert.equal(typeof dispatch.finishError, 'function');
});
await checkAsync('lib/probe.js exposes polling and a stable outcome vocabulary', async () => {
  const probe = await import(pathToFileURL(join(pluginRoot, 'lib', 'probe.js')).href);
  assert.equal(typeof probe.pollPool, 'function');
  assert.equal(typeof probe.probeKey, 'function');
  assert.equal(typeof probe.summarizePoll, 'function');
  assert.deepEqual(
    [probe.PROBE_OK, probe.PROBE_QUOTA, probe.PROBE_AUTH, probe.PROBE_UNREACHABLE, probe.PROBE_ERROR],
    ['ok', 'quota', 'auth', 'unreachable', 'error'],
  );
});
await checkAsync('lib/secrets.js picks a backend without a credentials service', async () => {
  const secrets = await import(pathToFileURL(join(pluginRoot, 'lib', 'secrets.js')).href);
  const backend = secrets.createSecretStore({});
  assert.equal(backend.kind, 'sealed-file');
  const viaCredentials = secrets.createSecretStore({
    credentials: { resolve: async () => undefined, set: async () => {}, unset: async () => {}, describe: async () => ({ configured: false }) },
  });
  assert.equal(viaCredentials.kind, 'credentials');
});
await checkAsync('the sealed backend round-trips a value and fails closed', async () => {
  const secrets = await import(pathToFileURL(join(pluginRoot, 'lib', 'secrets.js')).href);
  const dir = mkdtempSync(join(tmpdir(), 'dsh-mk-seal-'));
  try {
    const backend = secrets.createSealedBackend({ dir });
    assert.equal(await backend.get('DSH_MK_TEST_1'), undefined);
    await backend.set('DSH_MK_TEST_1', 'sk-super-secret-value');
    assert.equal(await backend.get('DSH_MK_TEST_1'), 'sk-super-secret-value');
    const raw = readFileSync(join(dir, 'secrets.json'), 'utf8');
    assert.equal(raw.includes('sk-super-secret-value'), false, 'the plaintext must not appear on disk');
    await backend.remove('DSH_MK_TEST_1');
    assert.equal(await backend.get('DSH_MK_TEST_1'), undefined);
    // A wrong key must throw, never return ciphertext.
    await backend.set('DSH_MK_TEST_2', 'another-secret');
    const keyPath = join(dir, 'seal.key');
    writeFileSync(keyPath, 'different-password\n', { mode: 0o600 });
    backend.clearCache();
    await assert.rejects(() => backend.get('DSH_MK_TEST_2'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
await checkAsync('classifyForUi separates the four buckets the panel colours', async () => {
  const bridge = await import(pathToFileURL(join(pluginRoot, 'lib', 'bridge.js')).href);
  const retry = { cooldownMs: 60000, cooldownMaxMs: 600000, quotaCooldownMs: 1800000, requeueAfterCooldown: true, maxSwitchesPerStep: 0, switchEveryCalls: 0 };
  const now = 10000;
  const healthy = pool.newKeyState();
  assert.equal(bridge.classifyForUi({ ref: 'A', enabled: true }, healthy, now, retry, 'A').bucket, 'usable');
  assert.equal(bridge.classifyForUi({ ref: 'A', enabled: true }, healthy, now, retry, 'A').inUse, true);
  const exhausted = { ...pool.newKeyState(), status: 'exhausted', availableAt: now + 1000 };
  assert.equal(bridge.classifyForUi({ ref: 'B', enabled: true }, exhausted, now, retry, 'A').bucket, 'exhausted');
  const unreachable = { ...pool.newKeyState(), status: 'unreachable', availableAt: now + 1000 };
  assert.equal(bridge.classifyForUi({ ref: 'C', enabled: true }, unreachable, now, retry, 'A').bucket, 'unreachable');
  const auth = { ...pool.newKeyState(), status: 'auth', availableAt: now + 1000 };
  assert.equal(bridge.classifyForUi({ ref: 'D', enabled: true }, auth, now, retry, 'A').bucket, 'unreachable');
  assert.equal(bridge.classifyForUi({ ref: 'E', enabled: false }, pool.newKeyState(), now, retry, 'A').bucket, 'disabled');
});

// ---------------------------------------------------------------- client half
//
// The browser bundle is plain JavaScript and is never compiled here, so the
// checks below are the only thing standing between a typo and a silently blank
// slot entry. The loader global is stubbed exactly as the real one behaves:
// executing the script registers one factory, and nothing else runs until it is
// materialized.
console.log('\n# client bundle');

/**
 * The slot names this DSH build actually declares, taken from the live slot
 * catalog (`Slots.listSubTree`) of the running 0.2.0-rc.2 composition.
 *
 * This list exists because `ctx.slots.inject(unknownKey, …)` is a silent no-op:
 * it neither throws nor runs the callback, so a contribution into a
 * nonexistent slot leaves the plugin looking installed while contributing
 * nothing. That is exactly the bug that shipped — the settings page targeted
 * `settings.plugin.item`, which is not a slot in this build.
 */
const SLOT_NAMES = new Set([
  'conversation.session.header.utilities',
  'plugins.row.config',
  'settings.section',
]);

/** A minimal React stand-in: enough surface to render the plugin's components. */
function createFakeReact() {
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    Component: class Component {
      constructor(props) { this.props = props; this.state = {}; }
      setState(next) { this.state = { ...this.state, ...next }; }
      render() { return null; }
    },
  };
  return React;
}

/** Execute the client bundle with a stubbed loader and collect its plugin. */
async function loadClientPlugin() {
  const registrations = [];
  globalThis.window = {
    __ModuleLoader__: {
      load: (registration) => registrations.push(registration),
    },
  };
  const navigatorStub = { languages: ['en-US'] };
  const documentStub = {
    head: { appendChild() {} },
    createElement: () => ({ setAttribute() {}, remove() {}, textContent: '' }),
    addEventListener() {},
    removeEventListener() {},
    hidden: false,
  };
  const source = readFileSync(join(pluginRoot, 'client.js'), 'utf8');
  // Evaluate as a classic script, exactly as the loader injects the file, and
  // pass every global the bundle may touch explicitly so the host process's own
  // `navigator`/`document` are never shadowed.
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', 'navigator', 'console', 'globalThis', source)(
    globalThis.window, documentStub, navigatorStub, console, globalThis,
  );
  assert.equal(registrations.length, 1, 'the bundle must register exactly one module');
  const registration = registrations[0];
  assert.equal(registration.id, 'dsh-multi-key', 'the factory id must equal the package name');
  assert.equal(typeof registration.factory, 'function');
  const exports = registration.factory((request) => {
    if (request === 'react') return createFakeReact();
    throw new Error(`client bundle must not require "${request}"`);
  });
  return exports;
}

await checkAsync('client.js registers one factory with the plugin contract', async () => {
  const plugin = await loadClientPlugin();
  assert.equal(plugin.name, 'dsh-multi-key');
  assert.equal(typeof plugin.apply, 'function');
  assert.equal(Array.isArray(plugin.inject), true);
  assert.equal(plugin.inject.includes('slots'), true);
});

await checkAsync('client.js requires nothing but react', async () => {
  // The throwing require above is the assertion: any other dependency — in
  // particular a Harness Client package — fails the load.
  await loadClientPlugin();
});

await checkAsync('every slot the bundle names is one this build declares', async () => {
  // Textual, so it also catches a seat that is only referenced on a path the
  // stub above does not take. `ctx.slots.inject` with an unknown key is a
  // silent no-op, which is how an unreachable settings page once shipped.
  const source = readFileSync(join(pluginRoot, 'client.js'), 'utf8');
  const named = new Set();
  for (const match of source.matchAll(/injectSeat\(\s*ctx\s*,\s*'([^']+)'/g)) named.add(match[1]);
  for (const match of source.matchAll(/ctx\.slots\.inject\(\s*'([^']+)'/g)) named.add(match[1]);
  assert.ok(named.size >= 3, `expected at least three seats, found ${named.size}`);
  const unknown = [...named].filter((name) => !SLOT_NAMES.has(name));
  assert.deepEqual(unknown, [], `undeclared slot(s) referenced: ${unknown.join(', ')}`);
});

await checkAsync('client apply registers the header chip and disposes cleanly', async () => {
  const plugin = await loadClientPlugin();
  const registered = [];
  const effectDisposers = [];
  const slots = {
    // The guard reads this to refuse a slot this build does not declare, so the
    // stub advertises exactly the three seats the plugin legitimately uses.
    catalog: SLOT_NAMES,
    inject(owner, factory) {
      registered.push({ owner, registration: factory() });
      return () => {};
    },
    register(options, component) {
      assert.equal(typeof component, 'function');
      // Record the declaration shape so the assertions below can check it, and
      // hand back a real disposer like the live service does.
      return Object.assign(() => {}, { options });
    },
  };
  const ctx = {
    slots,
    locale: { register: () => () => {} },
    effect: (callback) => {
      const dispose = callback();
      if (typeof dispose === 'function') effectDisposers.push(dispose);
      return () => {};
    },
  };
  // The plugin starts a poll interval and an immediate tick. Neither may touch
  // the real clock or the network in a test, so both are stubbed for the call
  // and restored afterwards.
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  const realFetch = globalThis.fetch;
  const realEventSource = globalThis.EventSource;
  let intervalCount = 0;
  globalThis.setInterval = () => { intervalCount += 1; return { unref() {} }; };
  globalThis.clearInterval = () => {};
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ active: true, usable: 0, pools: [] }) });
  delete globalThis.EventSource;
  try {
    plugin.apply(ctx);
  } finally {
    globalThis.setInterval = realSetInterval;
    globalThis.clearInterval = realClearInterval;
    globalThis.fetch = realFetch;
    if (realEventSource !== undefined) globalThis.EventSource = realEventSource;
  }

  const headerRegistration = registered.find((entry) => entry.registration?.options?.name === 'conversation.session.header.utilities'
    || entry.owner === 'conversation.session.header.utilities');
  assert.ok(headerRegistration, 'the chip must be injected into the session header utilities slot');
  assert.equal(intervalCount, 1, 'the poll interval must be created exactly once per apply');
  // Every effect must have returned a disposer, otherwise the plugin leaks a
  // stylesheet, an interval, an EventSource, a slot registration or a global.
  // Expected: styles, dictionaries, polling, three seats, and internals cleanup.
  assert.equal(effectDisposers.length, 7, 'every registered resource must be disposable');
  // The chip must land in a list slot, whose registration requires an id.
  assert.equal(typeof headerRegistration.registration.options.id, 'string');

  // Every seat must target a slot name, and the settings page must be a real
  // one. This is the regression guard for the bug that shipped: a contribution
  // into an undeclared slot (`settings.plugin.item`) is a silent no-op, so the
  // plugin looked installed while offering no way to configure it.
  const seats = registered.filter((entry) => entry.registration?.options?.name !== undefined);
  const seatNames = seats.map((entry) => entry.registration.options.name).sort();
  assert.deepEqual(
    seatNames,
    ['conversation.session.header.utilities', 'plugins.row.config', 'settings.section'],
    'the panel must be reachable from the settings sidebar as well as the chip',
  );
  for (const entry of seats) {
    assert.ok(SLOT_NAMES.has(entry.registration.options.name),
      `"${entry.registration.options.name}" is not a slot this build declares`);
  }
  assert.ok(globalThis.__dshMultiKeyClientInternals, 'client internals should be mounted while active');
  for (const dispose of effectDisposers) {
    assert.equal(typeof dispose, 'function');
    dispose();
  }
  assert.equal(globalThis.__dshMultiKeyClientInternals, undefined, 'dispose must clear global client internals');
});

// ---------------------------------------------------------------------------
// End-to-end rotation
//
// The unit checks above prove the pure rules. These drive the actual Dispatcher
// through a fake adapter and a fake credentials service, which is the only way
// to prove the parts that cannot be tested in isolation: that the patched
// resolver answers with the key selected for *this attempt* even though it is
// called from inside an async generator (the scope-propagation trap
// `preserveScope` exists for), that a failure before the first content delta
// switches keys, that a failure after one does not, and that an exhausted pool
// ends with a terminal error finish.
console.log('\n# end-to-end rotation');

const PLANS = Symbol('plans');

/**
 * Drive one rotated call.
 *
 * The fake adapter resolves its credential *inside* its own async generator
 * body, exactly as `dsh-llm-pi-ai` does, and reports what it received. That is
 * the assertion that matters: a leaked dispatch scope would make it resolve the
 * wrong key (or none) while every pure unit check still passed.
 *
 * @param {object[]} plans - one entry per adapter value: `{ok}`, `{failBefore,code}`,
 *   `{failAfter,code}`, `{throwBefore,code}`, or `{code,status,message}`.
 * @param {{retry?: object, values?: object, harness?: object}} [options] - overrides,
 *   or an existing `harness` to append adapter values to (so two sequential
 *   requests share one store).
 */
async function driveRotation(plans, options = {}) {
  const dispatchModule = await import(pathToFileURL(join(pluginRoot, 'lib', 'dispatch.js')).href);
  const storeModule = await import(pathToFileURL(join(pluginRoot, 'lib', 'store.js')).href);

  const existing = options.harness;
  const dir = existing?.dir ?? mkdtempSync(join(tmpdir(), 'dsh-mk-e2e-'));
  const store = existing?.store ?? new storeModule.StateStore({ dir });
  const values = options.values ?? existing?.values ?? { DSH_MK_A: 'key-aaa-111111', DSH_MK_B: 'key-bbb-222222' };

  const cfg = existing?.cfg ?? {
    pools: {
      p1: {
        id: 'p1',
        provider: 'prov',
        enabled: true,
        strategy: 'priority',
        entries: [
          { ref: 'DSH_MK_A', name: 'A', priority: 10, enabled: true },
          { ref: 'DSH_MK_B', name: 'B', priority: 20, enabled: true },
        ],
      },
    },
    fallbackModel: { enabled: false, provider: '', model: '' },
    retry: {
      cooldownMs: 60000,
      cooldownMaxMs: 600000,
      quotaCooldownMs: 1800000,
      requeueAfterCooldown: true,
      maxSwitchesPerStep: 0,
      switchEveryCalls: 0,
      ...(options.retry ?? {}),
    },
    probe: { timeoutMs: 5000, concurrency: 2, method: 'chat', maxTokens: 1 },
    security: { revealEnabled: false, tailChars: 6, requireLocalOrigin: true },
  };
  const pool = cfg.pools.p1;
  const index = {
    byProvider: new Map([['prov', pool]]),
    byRef: new Map(),
    refToPool: new Map([['DSH_MK_A', 'p1'], ['DSH_MK_B', 'p1']]),
  };
  const runtime = () => ({ config: cfg, index, defaultModelByProvider: new Map([['prov', 'm1']]) });

  const events = existing?.events ?? [];
  const dispatcher = existing?.dispatcher ?? new dispatchModule.Dispatcher({
    runtime,
    secrets: {
      kind: 'credentials',
      async get(ref) { return values[ref]; },
      async set() {},
      async remove() {},
      async describe() { return { configured: true, writable: true }; },
    },
    store,
    credentialRefsFor: () => ['PROVIDER_FIXED_KEY'],
    onDirty: () => {},
    onEvent: (event) => events.push(event),
  });

  // The resolver the adapter actually calls: the patched one, wrapped around the
  // untouched original, exactly as index.js installs it.
  const original = async (ref) => ({ value: values[ref], source: 'original' });
  const adapterCalls = existing?.adapterCalls ?? [];
  const planQueue = (existing?.planQueue ?? []);
  planQueue.push(...plans);

  /**
   * The fake adapter.
   *
    * A real adapter always resolves the route's same fixed credential ref,
    * regardless of which pool key is selected. Assert the returned value, not
    * a made-up per-attempt ref, from inside the async generator body.
   */
  const attemptRefs = options.attemptRefs ?? existing?.attemptRefs ?? pool.entries.map((entry) => entry.ref);
  const adapter = {
    stream(callOptions) {
      const attempt = adapterCalls.length;
      const plan = planQueue[attempt] ?? { ok: true };
      const ref = 'PROVIDER_FIXED_KEY';
      const record = { attempt, provider: callOptions.provider, model: callOptions.model, ref, value: null };
      adapterCalls.push(record);
      return (async function* fakeAdapter() {
        const credential = await dispatcher.resolver(ref, original);
        record.value = credential?.value ?? null;

        if (plan.throwBefore) {
          throw Object.assign(new Error(plan.throwBefore), { code: plan.code ?? 'TRANSPORT' });
        }
        if (plan.failBefore) {
          yield { type: 'block-start', index: 0, blockType: 'text' };
          yield {
            type: 'finish',
            reason: {
              kind: 'error',
              failure: { code: plan.code, message: plan.message ?? plan.code, status: plan.status ?? 0 },
            },
          };
          return;
        }
        yield { type: 'block-start', index: 0, blockType: 'text' };
        yield { type: 'text-delta', index: 0, text: 'partial' };
        if (plan.failAfter) {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: plan.code, message: plan.code, status: 0 } } };
          return;
        }
        yield { type: 'text-delta', index: 0, text: 'ok' };
        yield { type: 'finish', reason: { kind: 'stop' } };
      })();
    },
  };

  const chunks = [];
  const stream = dispatcher.rotate({ provider: 'prov', model: 'm1' }, pool, () => adapter.stream({ provider: 'prov', model: 'm1' }));
  for await (const chunk of stream) chunks.push(chunk);

  const harness = existing ?? {
    dispatcher, store, pool, cfg, values, dir, events, adapterCalls, planQueue, attemptRefs,
  };
  return { ...harness, chunks };
}

/** The ref one adapter call resolved, and the value it received. */
function answeredKey(call) {
  return call.value;
}

await checkAsync('a clean call resolves the selected key inside the dispatch scope', async () => {
  const result = await driveRotation([{ ok: true }]);
  try {
    assert.equal(result.chunks.at(-1).type, 'finish');
    assert.equal(result.chunks.at(-1).reason.kind, 'stop');
    assert.equal(result.adapterCalls.length, 1);
    // This is the scope-propagation assertion. The adapter resolved the ref
    // from inside its own async generator body; a leaked dispatch scope would
    // have answered with the other key's value, or with nothing at all.
    assert.equal(result.adapterCalls[0].ref, 'PROVIDER_FIXED_KEY');
    assert.equal(answeredKey(result.adapterCalls[0]), 'key-aaa-111111');
    assert.equal(result.store.tailOf('DSH_MK_A'), '111111');
    assert.equal(result.events.some((event) => event.type === 'success'), true);
  } finally {
    rmSync(result.dir, { recursive: true, force: true });
  }
});

await checkAsync('a quota failure before any delta switches to the next key', async () => {
  const result = await driveRotation([
    { failBefore: true, code: 'QUOTA' },
    { ok: true },
  ]);
  try {
    assert.equal(result.chunks.at(-1).reason.kind, 'stop', 'the second key must carry the request');
    assert.deepEqual(result.adapterCalls.map(answeredKey), ['key-aaa-111111', 'key-bbb-222222']);
    const state = result.store.pool('p1');
    assert.equal(state.keys.DSH_MK_A.status, 'exhausted');
    assert.ok(state.keys.DSH_MK_A.availableAt > Date.now(), 'the failed key must be cooling');
    assert.equal(state.keys.DSH_MK_B.status, 'healthy');
    const switchEvent = result.events.find((event) => event.type === 'switch');
    assert.equal(switchEvent?.class, 'quota');
    assert.equal(switchEvent?.willRetry, true);
  } finally {
    rmSync(result.dir, { recursive: true, force: true });
  }
});

await checkAsync('an unreachable key is classified apart from a quota key', async () => {
  const result = await driveRotation([
    { throwBefore: 'getaddrinfo ENOTFOUND api.example.test' },
    { ok: true },
  ]);
  try {
    assert.equal(result.store.pool('p1').keys.DSH_MK_A.status, 'unreachable');
    assert.equal(result.events.find((event) => event.type === 'switch')?.class, 'unreachable');
    assert.equal(result.chunks.at(-1).reason.kind, 'stop');
  } finally {
    rmSync(result.dir, { recursive: true, force: true });
  }
});

await checkAsync('a failure after content does NOT rotate', async () => {
  const result = await driveRotation([{ failAfter: true, code: 'SERVER' }]);
  try {
    assert.equal(result.adapterCalls.length, 1, 'a second key must not be tried');
    assert.equal(result.chunks.at(-1).reason.kind, 'error', 'the failure goes to the agent loop');
    assert.equal(result.chunks.some((chunk) => chunk.type === 'text-delta' && chunk.text === 'partial'), true);
    // The key is not penalized: the content it produced was real.
    assert.equal(result.store.pool('p1').keys.DSH_MK_A.status, 'healthy');
  } finally {
    rmSync(result.dir, { recursive: true, force: true });
  }
});

await checkAsync('a malformed request is surfaced instead of burning the pool', async () => {
  const result = await driveRotation([{ failBefore: true, code: 'CONTEXT_WINDOW_EXCEEDED' }]);
  try {
    assert.equal(result.adapterCalls.length, 1);
    assert.equal(result.chunks.at(-1).reason.failure.code, 'CONTEXT_WINDOW_EXCEEDED');
    assert.equal(result.events.some((event) => event.type === 'switch'), false);
  } finally {
    rmSync(result.dir, { recursive: true, force: true });
  }
});

await checkAsync('an exhausted pool ends with a terminal error finish', async () => {
  const result = await driveRotation([
    { failBefore: true, code: 'QUOTA' },
    { failBefore: true, code: 'QUOTA' },
  ]);
  try {
    assert.equal(result.adapterCalls.length, 2);
    assert.deepEqual(result.adapterCalls.map(answeredKey), ['key-aaa-111111', 'key-bbb-222222']);
    assert.equal(result.chunks.at(-1).type, 'finish');
    assert.equal(result.chunks.at(-1).reason.kind, 'error');
    assert.equal(result.chunks.at(-1).reason.failure.code, 'QUOTA');
    const last = result.events.find((event) => event.type === 'switch' && event.willRetry === false);
    assert.equal(last?.ref, 'DSH_MK_B');
  } finally {
    rmSync(result.dir, { recursive: true, force: true });
  }
});

await checkAsync('maxSwitchesPerStep bounds the attempts', async () => {
  const result = await driveRotation([
    { failBefore: true, code: 'QUOTA' },
    { failBefore: true, code: 'QUOTA' },
  ], { retry: { maxSwitchesPerStep: 1 } });
  try {
    assert.equal(result.adapterCalls.length, 1, 'only one attempt is allowed');
    assert.equal(result.chunks.at(-1).reason.kind, 'error');
  } finally {
    rmSync(result.dir, { recursive: true, force: true });
  }
});

await checkAsync('a missing key value is skipped as a credential failure, not sent', async () => {
  const result = await driveRotation([{ ok: true }], {
    values: { DSH_MK_A: undefined, DSH_MK_B: 'key-bbb-222222' },
    // A has no value, so it is penalized before any adapter call; the adapter's
    // first attempt is therefore B.
    attemptRefs: ['DSH_MK_B'],
  });
  try {
    assert.equal(result.adapterCalls.length, 1);
    assert.equal(result.adapterCalls[0].ref, 'PROVIDER_FIXED_KEY');
    assert.equal(answeredKey(result.adapterCalls[0]), 'key-bbb-222222');
    assert.equal(result.chunks.at(-1).reason.kind, 'stop');
    assert.equal(result.store.pool('p1').keys.DSH_MK_A.status, 'auth');
    assert.equal(result.events.find((event) => event.type === 'key-unusable')?.code, 'MISSING_CREDENTIAL');
  } finally {
    rmSync(result.dir, { recursive: true, force: true });
  }
});

await checkAsync('a cooled key is skipped by the next request', async () => {
  // One harness, two sequential requests: the store carries the cooldown over,
  // so the second request must start at the key that is still usable.
  const first = await driveRotation([
    { failBefore: true, code: 'QUOTA' },
    { ok: true },
  ]);
  try {
    assert.deepEqual(first.adapterCalls.map((call) => call.ref), ['PROVIDER_FIXED_KEY', 'PROVIDER_FIXED_KEY']);
    const second = await driveRotation([{ ok: true }], {
      harness: first,
      // Request 2 has one attempt, and it must land on B.
      attemptRefs: ['DSH_MK_B'],
    });
    assert.equal(second.adapterCalls.length, 3, 'the second request adds exactly one adapter call');
    assert.equal(second.adapterCalls[2].ref, 'PROVIDER_FIXED_KEY');
    assert.equal(answeredKey(second.adapterCalls[2]), 'key-bbb-222222');
  } finally {
    rmSync(first.dir, { recursive: true, force: true });
  }
});

await checkAsync('re-probing a cooled key brings it back after the cooldown', async () => {
  const result = await driveRotation([
    { failBefore: true, code: 'QUOTA' },
    { ok: true },
  ]);
  try {
    // Force the cooldown to elapse, then re-admit it the way the sweep does.
    const state = result.store.pool('p1');
    state.keys.DSH_MK_A.availableAt = Date.now() - 1;
    const poolModule = await import(pathToFileURL(join(pluginRoot, 'lib', 'pool.js')).href);
    const revived = poolModule.sweepCooldowns(state, result.cfg.retry, Date.now());
    assert.deepEqual(revived, ['DSH_MK_A']);
    const next = await driveRotation([{ ok: true }], {
      harness: result,
      attemptRefs: ['DSH_MK_A'],
    });
    assert.equal(next.adapterCalls.at(-1).ref, 'PROVIDER_FIXED_KEY');
    assert.equal(answeredKey(next.adapterCalls.at(-1)), 'key-aaa-111111');
  } finally {
    rmSync(result.dir, { recursive: true, force: true });
  }
});

await checkAsync('the resolver passes unrelated refs through untouched', async () => {
  const result = await driveRotation([{ ok: true }]);
  try {
    const dispatchModule = await import(pathToFileURL(join(pluginRoot, 'lib', 'dispatch.js')).href);
    const calls = [];
    const original = async (ref) => {
      calls.push(ref);
      return { value: 'from-original', source: 'env' };
    };
    const dispatcher = new dispatchModule.Dispatcher({
      runtime: () => ({ config: {}, index: {}, defaultModelByProvider: new Map() }),
      secrets: { get: async () => undefined, set: async () => {}, remove: async () => {}, describe: async () => ({}) },
      store: result.store,
      onDirty: () => {},
    });
    // Outside any dispatch scope a pooled ref must NOT be hijacked: the patch
    // only answers a ref it selected for the current call.
    const resolved = await dispatcher.resolver('DSH_MK_A', original);
    assert.deepEqual(resolved, { value: 'from-original', source: 'env' });
    assert.deepEqual(calls, ['DSH_MK_A']);
  } finally {
    rmSync(result.dir, { recursive: true, force: true });
  }
});

await checkAsync('the dispatch scope never leaks between calls', async () => {
  // The scope carries the selected key for exactly one call. Outside it there is
  // no selection to find, which is what keeps concurrent requests from reading
  // each other's credential.
  const result = await driveRotation([{ ok: true }]);
  try {
    const inside = result.dispatcher.scope.run(
      { selections: new Map([['DSH_MK_A', 'value-for-call-one']]), poolId: 'p1', ref: 'DSH_MK_A' },
      () => result.dispatcher.scope.getStore(),
    );
    const outside = result.dispatcher.scope.getStore();
    assert.equal(inside?.selections.get('DSH_MK_A'), 'value-for-call-one');
    assert.equal(outside, undefined, 'outside the scope there is no selection to leak');
  } finally {
    rmSync(result.dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------- bridge routes
//
// The HTTP surface is exercised against the routes themselves with stub
// request/response objects. This is the only way to cover the write paths
// offline: the /keys/state route decides between a configuration write and a
// runtime assertion, and getting that split wrong would silently leave a key
// either out of rotation forever or back in it against the user's wishes.
console.log('\n# bridge routes');

const bridgeModule = await import(pathToFileURL(join(pluginRoot, 'lib', 'bridge.js')).href);
const poolModule = await import(pathToFileURL(join(pluginRoot, 'lib', 'pool.js')).href);
const storeModule2 = await import(pathToFileURL(join(pluginRoot, 'lib', 'store.js')).href);

/** A stub response that records what the handler wrote. */
function fakeResponse() {
  const state = { status: 0, headers: {}, body: '' };
  return {
    state,
    writeHead(status, headers) { state.status = status; Object.assign(state.headers, headers ?? {}); },
    end(text) { state.body = text ?? ''; },
    get json() { try { return JSON.parse(state.body); } catch { return undefined; } },
  };
}

/** A stub request whose body is the given JSON. */
function fakeRequest(method, body, { url = '/dsh-multi-key/keys/state', origin } = {}) {
  const listeners = new Map();
  const request = {
    method,
    url,
    headers: { host: '127.0.0.1:19387', ...(origin === undefined ? {} : { origin }) },
    socket: { remoteAddress: '127.0.0.1' },
    on(event, fn) { listeners.set(event, fn); return request; },
    off(event) { listeners.delete(event); return request; },
    resume() {},
    emit(event, arg) { listeners.get(event)?.(arg); },
  };
  // Deliver the body on the next tick, the way a real socket does.
  setImmediate(() => {
    if (body !== undefined) request.emit('data', Buffer.from(JSON.stringify(body)));
    request.emit('end');
  });
  return request;
}

/**
 * Build a route table over a scratch pool with one key.
 *
 * The harness applies `settings.mutate` ops to its own config, so the snapshot
 * the route returns reflects the write — a static config would make every
 * assertion about a write vacuous, which is exactly how this harness was wrong
 * the first time.
 *
 * @param {object} [options] - `{ enabled, revision }` overrides.
 */
function bridgeHarness(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-mk-routes-'));
  const store = new storeModule2.StateStore({ dir });
  const cfg = {
    pools: {
      p1: {
        id: 'p1',
        provider: 'prov',
        enabled: true,
        strategy: 'priority',
        parallel: { enabled: true, strategy: 'balance', waitMs: 45000 },
        entries: [{
          ref: 'DSH_MK_A', name: 'A', priority: 10, enabled: options.enabled ?? true,
          maxConcurrency: 2, parallel: false,
        }],
      },
    },
    fallbackModel: { enabled: false, provider: '', model: '' },
    retry: {
      cooldownMs: 60000, cooldownMaxMs: 600000, quotaCooldownMs: 1800000,
      requeueAfterCooldown: true, maxSwitchesPerStep: 0, switchEveryCalls: 0,
    },
    probe: { timeoutMs: 5000, concurrency: 2, method: 'chat', maxTokens: 1 },
    security: { revealEnabled: false, tailChars: 6, requireLocalOrigin: true },
  };
  const mutations = [];

  /** Apply the ops the route asked for, so the next snapshot is truthful. */
  const applyOps = (ops) => {
    for (const op of ops) {
      const path = op.path;
      let cursor = cfg;
      for (let i = 0; i < path.length - 1; i += 1) cursor = cursor?.[path[i]];
      if (cursor !== undefined && cursor !== null) cursor[path[path.length - 1]] = op.value;
    }
  };

  const routes = bridgeModule.createRoutes({
    namespace: 'dsh-multi-key',
    runtime: () => ({ config: cfg, index: { byProvider: new Map(), byRef: new Map(), refToPool: new Map() }, defaultModelByProvider: new Map() }),
    store,
    secrets: {
      kind: 'credentials',
      async get() { return undefined; },
      async set() {},
      async remove() {},
      async describe() { return { configured: true, writable: true }; },
    },
    dispatcher: {
      scope: { run: (_s, fn) => fn() },
      globalInFlightFor: (ref) => (ref === 'DSH_MK_A' ? 1 : 0),
    },
    llm: {},
    settings: {
      writable: true,
      describe: () => [{ ns: 'dsh-multi-key', revision: options.revision ?? 7 }],
      async mutate(ns, ops, revision) {
        mutations.push({ ns, ops, revision });
        applyOps(ops);
      },
    },
    logger: { warn() {}, debug() {}, error() {} },
    onDirty: () => {},
    onStatusChange: () => () => {},
    providerCatalog: async () => [],
    resolveModelFor: async () => 'm1',
    recordProbe: () => {},
    pollReport: () => null,
    setPollReport: () => {},
    lastError: () => '',
  });
  const route = (path) => routes.find((entry) => entry.path === path);
  return { dir, store, cfg, routes, route, mutations };
}

/** Run one handler to completion. */
async function invoke(route, request, response) {
  await route.handler(request, response);
  return response.state;
}

await checkAsync('POST /keys/state disables a key through settings.mutate', async () => {
  const h = bridgeHarness();
  try {
    const res = fakeResponse();
    const out = await invoke(h.route('/dsh-multi-key/keys/state'), fakeRequest('POST', {
      pool: 'p1', ref: 'DSH_MK_A', enabled: false, revision: 7,
    }), res);
    assert.equal(out.status, 200, `answered ${out.status}: ${out.body}`);
    assert.equal(h.mutations.length, 1);
    assert.deepEqual(h.mutations[0].ops, [
      { op: 'set', path: ['pools', 'p1', 'entries', 0, 'enabled'], value: false },
    ]);
    assert.equal(h.mutations[0].revision, 7, 'the revision must ride along as the conflict fence');
    assert.equal(res.json.pools[0].keys[0].enabled, false);
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

await checkAsync('POST /keys/state marks a key exhausted with a bounded assertion', async () => {
  const h = bridgeHarness();
  try {
    const res = fakeResponse();
    const out = await invoke(h.route('/dsh-multi-key/keys/state'), fakeRequest('POST', {
      pool: 'p1', ref: 'DSH_MK_A', state: 'exhausted', minutes: 30, reason: 'out of credit',
    }), res);
    assert.equal(out.status, 200, `answered ${out.status}: ${out.body}`);
    const key = res.json.pools[0].keys[0];
    assert.equal(key.bucket, 'exhausted', 'an asserted status must reach the bucket');
    assert.equal(key.manual, 'exhausted', 'the assertion must be recorded as manual');
    assert.ok(key.availableAt > Date.now() + 29 * 60000, 'the bound must be honoured');
    // No configuration write: this is a runtime assertion, not a setting.
    assert.equal(h.mutations.length, 0);
    // The assertion, not the cooldown, is what holds the key out — and it is
    // bounded, so once the bound elapses the sweep revives the key, which is the
    // whole point of offering a duration rather than only an on/off switch.
    const state = h.store.pool('p1');
    const withinBound = poolModule.sweepCooldowns(state, h.cfg.retry, Date.now() + 29 * 60000);
    assert.deepEqual(withinBound, [], 'inside the bound nothing comes back');
    assert.equal(state.keys.DSH_MK_A.status, 'exhausted');
    const afterBound = poolModule.sweepCooldowns(state, h.cfg.retry, Date.now() + 31 * 60000);
    assert.deepEqual(afterBound, ['DSH_MK_A'], 'past the bound the sweep revives the key');
    assert.equal(state.keys.DSH_MK_A.manual, null, 'the lapsed assertion is dropped');
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

await checkAsync('an unbounded assertion survives an elapsed cooldown until cleared', async () => {
  const h = bridgeHarness();
  try {
    const res = fakeResponse();
    await invoke(h.route('/dsh-multi-key/keys/state'), fakeRequest('POST', {
      pool: 'p1', ref: 'DSH_MK_A', state: 'unreachable',
    }), res);
    const key = res.json.pools[0].keys[0];
    assert.equal(key.manual, 'unreachable');
    assert.equal(key.availableAt, 0, 'an unbounded assertion does not expose a cooldown');
    assert.equal(key.bucket, 'unreachable');
    const state = h.store.pool('p1');
    // A year later it still holds: the user said the key is bad.
    assert.deepEqual(poolModule.sweepCooldowns(state, h.cfg.retry, Date.now() + 365 * 24 * 3600 * 1000), []);
    assert.equal(state.keys.DSH_MK_A.status, 'unreachable');
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

await checkAsync('clearing an asserted status puts the key back in rotation', async () => {
  const h = bridgeHarness();
  try {
    const first = fakeResponse();
    await invoke(h.route('/dsh-multi-key/keys/state'), fakeRequest('POST', {
      pool: 'p1', ref: 'DSH_MK_A', state: 'exhausted',
    }), first);
    assert.equal(first.json.pools[0].keys[0].bucket, 'exhausted');

    const second = fakeResponse();
    const out = await invoke(h.route('/dsh-multi-key/keys/state'), fakeRequest('POST', {
      pool: 'p1', ref: 'DSH_MK_A', state: 'healthy',
    }), second);
    assert.equal(out.status, 200, `answered ${out.status}: ${out.body}`);
    const key = second.json.pools[0].keys[0];
    assert.equal(key.manual, null);
    assert.equal(key.bucket, 'usable');
    const state = h.store.pool('p1');
    assert.equal(state.keys.DSH_MK_A.availableAt, 0);
    assert.equal(state.keys.DSH_MK_A.failCount, 0);
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

await checkAsync('an asserted status survives a successful call', async () => {
  const h = bridgeHarness();
  try {
    const res = fakeResponse();
    await invoke(h.route('/dsh-multi-key/keys/state'), fakeRequest('POST', {
      pool: 'p1', ref: 'DSH_MK_A', state: 'exhausted',
    }), res);
    const state = h.store.pool('p1');
    poolModule.recordSuccess(h.cfg.pools.p1, state, 'DSH_MK_A', Date.now());
    assert.equal(state.keys.DSH_MK_A.status, 'exhausted', 'a success must not clear a manual assertion');
    assert.equal(state.keys.DSH_MK_A.successCount, 1, 'the call is still counted');
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

await checkAsync('POST /keys/state rejects an unknown status', async () => {
  const h = bridgeHarness();
  try {
    const res = fakeResponse();
    const out = await invoke(h.route('/dsh-multi-key/keys/state'), fakeRequest('POST', {
      pool: 'p1', ref: 'DSH_MK_A', state: 'wat',
    }), res);
    assert.equal(out.status, 400);
    assert.equal(res.json.error.code, 'bad-state');
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

await checkAsync('POST /keys/state rejects an unknown pool or key', async () => {
  const h = bridgeHarness();
  try {
    const noPool = fakeResponse();
    await invoke(h.route('/dsh-multi-key/keys/state'), fakeRequest('POST', { pool: 'nope', ref: 'DSH_MK_A', state: 'healthy' }), noPool);
    assert.equal(noPool.state.status, 404);
    assert.equal(noPool.json.error.code, 'no-such-pool');

    const noKey = fakeResponse();
    await invoke(h.route('/dsh-multi-key/keys/state'), fakeRequest('POST', { pool: 'p1', ref: 'DSH_MK_Z', state: 'healthy' }), noKey);
    assert.equal(noKey.state.status, 404);
    assert.equal(noKey.json.error.code, 'no-such-key');
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

await checkAsync('the key-state route refuses a foreign Origin', async () => {
  const h = bridgeHarness();
  try {
    const res = fakeResponse();
    const out = await invoke(h.route('/dsh-multi-key/keys/state'), fakeRequest('POST', {
      pool: 'p1', ref: 'DSH_MK_A', state: 'exhausted',
    }, { origin: 'http://evil.test' }), res);
    assert.equal(out.status, 403);
    assert.equal(h.store.pool('p1').keys.DSH_MK_A?.manual ?? null, null, 'no assertion may be written');
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

await checkAsync('GET /state carries the concurrency config and live in-flight count', async () => {
  const h = bridgeHarness();
  try {
    const res = fakeResponse();
    const out = await invoke(
      h.route('/dsh-multi-key/state'),
      fakeRequest('GET', undefined, { url: '/dsh-multi-key/state' }),
      res,
    );
    assert.equal(out.status, 200, `answered ${out.status}: ${out.body}`);
    const pool = res.json.pools[0];
    assert.deepEqual(pool.parallel, { enabled: true, strategy: 'balance', waitMs: 45000 });
    assert.equal(pool.keys[0].maxConcurrency, 2);
    assert.equal(pool.keys[0].parallel, false);
    assert.equal(pool.keys[0].inFlightTotal, 1);
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exitCode = 1;
}
