// Regressions for boot order, real fixed-ref adapters and probe termination.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { probeKey, summarizePoll } from '../plugins/dsh-multi-key/lib/probe.js';
import { Dispatcher, MARKER } from '../plugins/dsh-multi-key/lib/dispatch.js';
import { newPoolState, keyStateOf, setManualState, recordProbe } from '../plugins/dsh-multi-key/lib/pool.js';
import { createRoutes } from '../plugins/dsh-multi-key/lib/bridge.js';
import { resolveConfig } from '../plugins/dsh-multi-key/lib/config.js';
import { apply } from '../plugins/dsh-multi-key/index.js';
import { StateStore } from '../plugins/dsh-multi-key/lib/store.js';

let checks = 0;
let failures = 0;
async function check(name, fn) {
  checks++;
  try { await fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures++; console.log(`  FAIL ${name}\n${error.stack}`); }
}
const pool = { id: 'p', provider: 'prov', enabled: true, entries: [{ ref: 'KEY_A', enabled: true }, { ref: 'KEY_B', enabled: true }] };
const options = { model: 'm', maxTokens: 1, timeoutMs: 1000 };
function depsFor(stream) { return { scope: new AsyncLocalStorage(), llm: { stream } }; }
for (const kind of ['stop', 'max-tokens', 'tool-calls']) {
  await check(`probe accepts ${kind} finish`, async () => {
    const result = await probeKey(depsFor(() => (async function* () { yield { type: 'finish', reason: { kind } }; })()), pool, pool.entries[1], 'test-value', options);
    assert.equal(result.outcome, 'ok');
  });
}
for (const status of [400, 404, 401, 429, 502]) {
  await check(`probe classifies HTTP ${status}, never claims success`, async () => {
    const result = await probeKey(depsFor(() => (async function* () {
      yield { type: 'finish', reason: { kind: 'error', failure: { status, message: `HTTP ${status}` } } };
    })()), pool, pool.entries[0], 'value', options);
    assert.equal(result.outcome, ({ 400: 'error', 404: 'error', 401: 'auth', 429: 'rate-limit', 502: 'error' })[status]);
    assert.equal(result.status, status);
  });
}
await check('probe missing finish fails', async () => {
  const result = await probeKey(depsFor(() => (async function* () {})()), pool, pool.entries[0], 'value', options);
  assert.equal(result.code, 'NO_FINISH');
});
await check('probe bounds an adapter that ignores cancellation', async () => {
  const result = await probeKey(depsFor(() => ({ [Symbol.asyncIterator]() { return this; }, next: () => new Promise(() => {}) })), pool, pool.entries[0], 'value', { ...options, timeoutMs: 20 });
  assert.notEqual(result.outcome, 'ok');
  assert.ok(result.latencyMs < 1000);
});
await check('probe forwards outer cancellation', async () => {
  const controller = new AbortController(); controller.abort();
  let signal;
  const result = await probeKey(depsFor((call) => { signal = call.signal; return (async function* () {})(); }), pool, pool.entries[0], 'value', { ...options, signal: controller.signal });
  assert.equal(signal.aborted, true);
  assert.equal(result.code, 'ABORTED');
});
await check('probe scopes every generator next and cleanup, with fixed provider ref', async () => {
  const dispatcher = new Dispatcher({ credentialRefsFor: () => ['FIXED_PROVIDER_REF'] });
  let cleaned = false;
  const result = await probeKey({ scope: dispatcher.scope, scopeFor: dispatcher.scopeFor.bind(dispatcher), llm: {
    stream(call) {
      assert.equal(call[MARKER], true);
      return (async function* () {
        try {
          await Promise.resolve();
          assert.equal((await dispatcher.resolver('FIXED_PROVIDER_REF', () => { throw new Error('scope lost'); })).value, 'selected-B');
          assert.equal(dispatcher.scope.getStore().ref, 'KEY_B');
          yield { type: 'finish', reason: { kind: 'stop' } };
        } finally { assert.equal(dispatcher.scope.getStore().probe, true); cleaned = true; }
      })();
    },
  } }, pool, pool.entries[1], 'selected-B', options);
  assert.equal(result.outcome, 'ok'); assert.equal(cleaned, true);
  assert.equal(dispatcher.scope.getStore(), undefined);
});
await check('probe records results without clearing manual assertion', () => {
  const state = newPoolState();
  setManualState(state, 'KEY_A', 'exhausted', 0, Date.now());
  recordProbe(state, 'KEY_A', { outcome: 'ok' }, Date.now(), 60000);
  assert.equal(keyStateOf(state, 'KEY_A').status, 'exhausted');
  assert.equal(keyStateOf(state, 'KEY_A').lastProbeResult, 'ok');
});
await check('auth summary agrees with the unreachable bucket', () => {
  const result = summarizePoll('p', pool, [{ outcome: 'auth' }], Date.now());
  assert.equal(result.unreachable, 1); assert.equal(result.exhausted, 0);
});
await check('cancelled probe does not penalize a healthy key', () => {
  const state = newPoolState();
  recordProbe(state, 'KEY_A', { outcome: 'error', code: 'ABORTED' }, Date.now(), 60000);
  assert.equal(keyStateOf(state, 'KEY_A').status, 'healthy');
  assert.equal(keyStateOf(state, 'KEY_A').availableAt, 0);
});
await check('rotation surfaces an adapter stream with no terminal chunk', async () => {
  const state = newPoolState();
  const dispatcher = new Dispatcher({ runtime: () => ({ config: { retry: {}, security: { tailChars: 6 } } }),
    store: { pool: () => state, setTail() {} }, secrets: { get: async () => 'fake-value' }, onDirty() {},
  });
  const chunks = [];
  for await (const chunk of dispatcher.rotate({ provider: 'prov' }, pool, () => (async function* () {})())) chunks.push(chunk);
  assert.equal(chunks.at(-1).reason.failure.code, 'NO_FINISH');
});

function request(method = 'GET', body = {}, url = '/') {
  const req = new EventEmitter();
  Object.assign(req, { method, url, socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'localhost' } });
  queueMicrotask(() => { req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end'); });
  return req;
}
function response() {
  const res = new EventEmitter();
  Object.assign(res, { status: 0, text: '', writeHead(status) { this.status = status; }, write(text) { this.text += text; }, end(text = '') { this.text += text; } });
  return res;
}
await check('all-provider polling selects a separate model for each pool', async () => {
  const config = resolveConfig({ pools: {
    first: { provider: 'a', entries: [{ ref: 'KEY_A' }] }, second: { provider: 'b', entries: [{ ref: 'KEY_B' }] },
  } });
  const states = new Map(); const seen = [];
  const routes = createRoutes({ namespace: 'test', runtime: () => ({ config }), store: {
    pool(id) { if (!states.has(id)) states.set(id, newPoolState()); return states.get(id); },
  }, secrets: { get: async () => 'fake-value' }, dispatcher: { scope: new AsyncLocalStorage() },
    llm: { stream: (call) => (async function* () { seen.push([call.provider, call.model]); yield { type: 'finish', reason: { kind: 'stop' } }; })() },
    resolveModelFor: async (p) => `${p.provider}-model`, onDirty() {},
  });
  const res = response();
  await routes.find((row) => row.path.endsWith('/poll')).handler(request('POST', { pool: '*' }), res);
  assert.deepEqual(seen, [['a', 'a-model'], ['b', 'b-model']]);
  assert.match(res.text, /event: done/);
});
await check('missing credential never appears usable in panel or badge', async () => {
  const config = resolveConfig({ pools: { p: { provider: 'prov', entries: [{ ref: 'KEY_A' }] } } });
  const state = newPoolState();
  const routes = createRoutes({ namespace: 'test', runtime: () => ({ config }), store: { pool: () => state, tailOf: () => '' },
    secrets: { describe: async () => ({ configured: false }) }, providerCatalog: async () => [],
  });
  for (const path of ['/state', '/status']) {
    const res = response(); await routes.find((row) => row.path.endsWith(path)).handler(request(), res);
    const body = JSON.parse(res.text);
    assert.equal(body.pools[0].available, 0);
    if (path === '/state') assert.equal(body.pools[0].keys[0].bucket, 'unreachable');
    else { assert.equal(body.active, false); assert.equal(body.usable, 0); }
  }
});

await check('the state snapshot reports the route the conversation last called', async () => {
  const config = resolveConfig({ pools: {
    p: { provider: 'prov', entries: [{ ref: 'KEY_A' }] },
    q: { provider: 'other', entries: [{ ref: 'KEY_B' }], retry: { switchEveryCalls: 4 } },
  } });
  const routes = createRoutes({ namespace: 'test', runtime: () => ({ config }), store: { pool: () => newPoolState(), tailOf: () => '' },
    secrets: { describe: async () => ({ configured: true }) }, providerCatalog: async () => [],
    dispatcher: { scope: new AsyncLocalStorage() },
    sessionModel: (sessionId) => (sessionId === 's' ? { provider: 'other', model: 'm', at: 1 } : null) });
  const read = async (sessionId) => {
    const res = response();
    await routes.find((row) => row.path.endsWith('/state')).handler(request('GET', {}, `/state?sessionId=${sessionId}`), res);
    return JSON.parse(res.text);
  };
  assert.deepEqual((await read('s')).sessionModel, { provider: 'other', model: 'm', at: 1 });
  assert.equal((await read('other')).sessionModel, null);
  const body = await read('s');
  assert.deepEqual(body.pools[1].retryOverrides, { switchEveryCalls: 4 }, 'the panel must see which fields a pool overrides');
  assert.equal(body.pools[1].retry.switchEveryCalls, 4);
  assert.equal(body.pools[0].retry.switchEveryCalls, 0, 'and what a pool without overrides inherits');
});

await check('pool enabled stays boolean and is never overwritten by enabled key count', async () => {
  const config = resolveConfig({ pools: { p: { enabled: false, provider: 'prov', entries: [{ref: 'KEY_A'}, {ref: 'KEY_B'}] } } });
  const routes = createRoutes({ namespace: 'test', runtime: () => ({config}), store: {pool: () => newPoolState(), tailOf: () => ''},
    secrets: {describe: async () => ({configured: true})}, providerCatalog: async () => [] });
  const read = async (path) => { const res = response(); await routes.find(row => row.path.endsWith(path)).handler(request(), res); return JSON.parse(res.text); };
  let body = await read('/state'); assert.equal(body.pools[0].enabled, false); assert.equal(body.pools[0].enabledKeys, 2);
  assert.equal((await read('/status')).running, false);
  config.pools.p.enabled = true;
  assert.equal((await read('/state')).pools[0].enabled, true);
  assert.equal((await read('/status')).running, true);
});

await check('session picks and adapter requests isolate retries, missing keys and probes; survive reload', async () => {
  const dir = mkdtempSync(join(process.env.TEMP, 'dsh-mk-usage-'));
  try {
    const store = new StateStore({dir}); const config = resolveConfig({pools: {p: {provider: 'prov', entries: [{ref: 'KEY_A'}, {ref: 'KEY_B'}]}}});
    const dispatcher = new Dispatcher({runtime: () => ({config}), store, secrets: {get: async ref => ref === 'KEY_A' ? undefined : 'fake'}, onDirty() {} });
    const run = async (sessionId) => { for await (const chunk of dispatcher.rotate({provider: 'prov', sessionId}, config.pools.p,
      () => (async function* () {yield {type: 'finish', reason: {kind: 'stop'}};})())) {} };
    await run('first');
    assert.deepEqual(dispatcher.usageFor('first', 'p', 'KEY_A'), {selections: 0, requests: 0});
    assert.deepEqual(dispatcher.usageFor('first', 'p', 'KEY_B'), {selections: 1, requests: 1});
    await run('second'); await run(undefined);
    assert.deepEqual(dispatcher.usageFor('first', 'p', 'KEY_B'), {selections: 1, requests: 1});
    await probeKey({scope: dispatcher.scope, llm: {stream: () => (async function* () {yield {type:'finish',reason:{kind:'stop'}};})()}}, config.pools.p, config.pools.p.entries[1], 'fake', options);
    assert.deepEqual(dispatcher.usageFor('second', 'p', 'KEY_B'), {selections: 1, requests: 1});
    await run('first');
    assert.deepEqual(dispatcher.usageFor('first', 'p', 'KEY_B'), {selections: 1, requests: 2});
    store.flush();
    const reloaded = new StateStore({dir});
    assert.deepEqual(reloaded.usageFor('first', 'p', 'KEY_B'), {selections: 1, requests: 2});
    assert.equal(reloaded.selectedFor('first', 'p'), 'KEY_B');
    reloaded.selectFor('first', 'p', 'KEY_B');
    assert.equal(reloaded.usageFor('first', 'p', 'KEY_B').selections, 1);
    const routes = createRoutes({namespace:'test', runtime: () => ({config}), dispatcher, store, secrets: {describe: async () => ({configured:true})}, providerCatalog: async () => []});
    const req = request(); req.url = '/dsh-multi-key/state?sessionId=first'; const res = response();
    await routes.find(row => row.path.endsWith('/state')).handler(req, res);
    const key = JSON.parse(res.text).pools[0].keys[1];
    assert.deepEqual(key.sessionUsage, {selections:1,requests:2});
    assert.equal(key.selected, true); assert.equal(key.inFlight, 0);
  } finally { rmSync(dir, {recursive:true,force:true}); }
});

function activation(config = {}, brokenRegistration = false) {
  const services = {}; const pending = []; const listeners = new Map(); const disposers = []; const routes = []; const logs = [];
  const prepareCalls = []; const configureCalls = [];
  const credentials = { resolve: async () => ({ value: 'original' }), describe: async () => ({ configured: false }), set: async () => {}, unset: async () => {} };
  services.llm = {
    listProviders: () => [],
    listConfigurableProviders: () => [],
    prepareCall: async (callConfig, _signal, configure) => {
      prepareCalls.push(callConfig);
      if (typeof configure === 'function') configureCalls.push(configure);
      return { config: callConfig };
    },
  };
  const ctx = {
    fiber: { entry: { options: { id: 'actual-entry' } } },
    logger: { warn: (text) => logs.push(text), error: (text) => logs.push(text), debug() {}, info() {} },
    get: (name) => services[name], on: (event, fn) => { listeners.set(event, fn); return () => listeners.delete(event); },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return dispose; },
    inject(names, fn) { pending.push({ names, fn, fired: false }); },
  };
  apply(ctx, config);
  function provide(name, service) {
    services[name] = service;
    for (const item of pending) if (!item.fired && item.names.every((key) => services[key])) {
      item.fired = true;
      try { item.fn(Object.assign(Object.create(ctx), services)); } catch (error) { logs.push(error.message); }
    }
  }
  provide('webServer', { register(route) {
    if (brokenRegistration && routes.length === 3) throw new Error('registration failed');
    routes.push(route); return () => routes.splice(routes.indexOf(route), 1);
  } });
  return { provide, credentials, llm: services.llm, prepareCalls, configureCalls, listeners, routes, logs, dispose: () => { for (const fn of disposers.reverse()) fn(); } };
}
const home = mkdtempSync(join(process.env.TEMP, 'dsh-mk-regression-'));
const previousHome = process.env.DSH_HOME; process.env.DSH_HOME = home;
try {
  await check('late credentials/settings work and actual entry namespace is used', async () => {
    const h = activation();
    try {
      const original = h.credentials.resolve;
      h.provide('credentials', h.credentials);
      assert.notEqual(h.credentials.resolve, original);
      h.provide('settings', { writable: true, describe: () => [{ ns: 'actual-entry', revision: 42 }], configure: () => () => {} });
      const res = response(); await h.routes.find((row) => row.path.endsWith('/state')).handler(request(), res);
      const body = JSON.parse(res.text);
      assert.equal(body.secretBackend, 'credentials'); assert.equal(body.namespace, 'actual-entry'); assert.equal(body.revision, 42); assert.equal(body.writable, true);
      h.dispose(); assert.equal(h.credentials.resolve, original);
    } finally { if (h.routes.length) h.dispose(); }
  });
  await check('partial route registration is rolled back', () => {
    const h = activation({}, true);
    try { assert.equal(h.routes.length, 0); assert.ok(h.logs.some((text) => text.includes('registration failed'))); }
    finally { h.dispose(); }
  });
  await check('request failure log contains timing only, not content, provider prose or secrets', async () => {
    const h=activation({pools:{p:{provider:'prov',entries:[{ref:'KEY_A'}]}}});
    try {
      h.provide('credentials',{...h.credentials,resolve:async () => ({value:'private-secret'}),get:async () => 'private-secret'});
      const stream=h.listeners.get('llm/stream')({provider:'prov',model:'m',sessionId:'s'},() => (async function* () {
        yield {type:'text-delta',text:'private-prompt-and-output'};
        yield {type:'finish',reason:{kind:'error',failure:{code:'TIMEOUT',message:'Upstream idle timeout exceeded private-provider-prose'}}};
      })());
      for await (const chunk of stream) {}
      const line=h.logs.find(text => text.includes('request failure '));
      assert.ok(line);
      assert.match(line,/currentAttemptHadContent.*true/);
      assert.match(line,/elapsedMs/); assert.match(line,/upstream-reported/);
      assert.doesNotMatch(line,/private-|KEY_A/);
    } finally { h.dispose(); }
  });
  await check('fallback is one-shot per step via agent/request-finish and routes at llm.prepareCall', async () => {
    const h = activation({ pools: { primary: { provider: 'a', entries: [{ ref: 'KEY_A', enabled: false }] }, backup: { provider: 'b', entries: [{ ref: 'KEY_B', enabled: false }] } },
      fallbackModel: { enabled: true, provider: 'b', model: 'backup-model' } });
    let disposed = false;
    const stop = () => { if (!disposed) { disposed = true; h.dispose(); } };
    try {
      assert.equal(h.listeners.has('agent/request-error'), false, 'must not listen to removed agent/request-error');
      const onFinish = h.listeners.get('agent/request-finish');
      assert.equal(typeof onFinish, 'function', 'must listen to agent/request-finish');
      const originalPrepare = h.llm.prepareCall.__dshMultiKeyOriginal;
      assert.equal(typeof originalPrepare, 'function', 'prepareCall patch must keep its original for cleanup');
      const basePayload = {
        agent: { id: 'test' },
        turn: 1,
        step: 1,
        config: { provider: 'a', model: 'primary' },
        signal: new AbortController().signal,
      };
      let delegated = 0; const next = () => { delegated++; return 'delegated'; };
      // Non-error finishes (including normal completions and aborts) must ALWAYS
      // pass through next() and must never arm fallback or trigger retries.
      for (const reason of [
        { kind: 'stop' },
        { kind: 'tool-calls' },
        { kind: 'max-tokens' },
        { kind: 'aborted', failure: { code: 'ABORTED', message: 'cancelled' } },
      ]) {
        assert.equal(await onFinish({ ...basePayload, reason }, next), 'delegated',
          `agent/request-finish must delegate ${reason.kind}`);
      }
      assert.equal(delegated, 4);

      const errorPayload = { ...basePayload, reason: { kind: 'error', failure: { code: 'QUOTA', message: 'spent' } } };
      assert.deepEqual(await onFinish(errorPayload, next), { kind: 'retry' });
      const call = await h.listeners.get('agent/request')(errorPayload, async () => ({ provider: 'a', model: 'primary', reasoningEffort: 'high' }));
      assert.equal(call.provider, 'a', 'agent/request must keep the step selection');
      assert.equal(call.model, 'primary');
      assert.equal(call.reasoningEffort, 'high');
      assert.equal(Object.getOwnPropertySymbols(call).length, 1, 'the retry must carry the private fallback marker');
      const before = h.prepareCalls.length;
      await h.llm.prepareCall(call);
      assert.equal(h.prepareCalls.length, before + 1, 'the retry must bind its adapter once');
      const routed = h.prepareCalls.at(-1);
      assert.equal(routed.provider, 'b', 'prepareCall must substitute the fallback provider');
      assert.equal(routed.model, 'backup-model', 'prepareCall must substitute the fallback model');
      assert.equal(Object.getOwnPropertySymbols(routed).length, 0, 'the private marker must not reach the host');
      // A fallback route without the selected effort drops the explicit effort
      // instead of failing with UNSUPPORTED_REASONING_EFFORT.
      const adapt = h.configureCalls.at(-1);
      assert.equal(typeof adapt, 'function', 'prepareCall should adapt controls for the fallback route');
      assert.deepEqual(adapt({ reasoningEffort: 'high', maxTokens: 20 }, { reasoning: { efforts: [{ id: 'low' }] } }),
        { reasoningEffort: undefined, maxTokens: 20 });
      assert.deepEqual(adapt({ reasoningEffort: 'low' }, { reasoning: { efforts: [{ id: 'low' }] } }), { reasoningEffort: 'low' });
      assert.equal(await onFinish({ ...errorPayload, config: { provider: 'b', model: 'backup-model' } }, next), 'delegated');
      assert.equal(delegated, 5);
      const plain = await h.listeners.get('agent/request')(errorPayload, async () => ({ provider: 'a' }));
      assert.equal(plain.provider, 'a');
      assert.equal(Object.getOwnPropertySymbols(plain).length, 0, 'later requests must not reuse the one-shot marker');
      stop();
      assert.equal(h.llm.prepareCall, originalPrepare, 'dispose must restore the original prepareCall');
      assert.equal(h.listeners.size, 0, 'dispose must remove every event listener including loader/volatile-update');
    } finally { stop(); }
  });
} finally {
  if (previousHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
}
console.log(`${checks - failures}/${checks} checks passed`);
if (failures) process.exitCode = 1;
