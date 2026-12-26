// Offline provider faults, stream invariants and activity; never real secrets.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { AsyncLocalStorage } from 'node:async_hooks';
import { classifyFailure, readFailure, cooldownFor } from '../plugins/dsh-multi-key/lib/classify.js';
import { Dispatcher, MARKER } from '../plugins/dsh-multi-key/lib/dispatch.js';
import { newPoolState, keyStateOf, recordProbe, recordSuccess, penalize, isAvailable, sweepCooldowns, poolStateForModel, setManualStateEveryModel } from '../plugins/dsh-multi-key/lib/pool.js';
import { resolveConfig, retryForPool } from '../plugins/dsh-multi-key/lib/config.js';
import { normalizeDocument } from '../plugins/dsh-multi-key/lib/store.js';
import { pollPool, probeKey, summarizePoll } from '../plugins/dsh-multi-key/lib/probe.js';
import { createRoutes } from '../plugins/dsh-multi-key/lib/bridge.js';
import { nextDailyAt, isDailyTime } from '../plugins/dsh-multi-key/lib/cooldown.js';

let checks = 0, failed = 0;
async function check(name, fn) {
  checks++;
  try { await fn(); console.log(`  ok   ${name}`); }
  catch (error) { failed++; console.error(`  FAIL ${name}\n${error.stack}`); }
}
const finish = (code, message, status, extra = {}) => ({ type: 'finish', reason: { kind: 'error', failure: { code, message, status, ...extra } } });
const stop = { type: 'finish', reason: { kind: 'stop' } };
const collect = async source => { const chunks = []; for await (const chunk of source) chunks.push(chunk); return chunks; };
function rig(raw = {}) {
  const config = resolveConfig({ pools: { p: { provider: 'prov', entries: ['KEY_A','KEY_B','KEY_C','KEY_D'].map(ref => ({ref})) } }, probe: { intervalMs: 0 }, ...raw });
  const state = newPoolState(), tails = new Map();
  const store = { pool: () => state, setTail(ref, value) {tails.set(ref, value);}, tailOf: ref => tails.get(ref) || '' };
  const deps = { runtime: () => ({config}), store, secrets: {get: async () => 'fake-only-key-123456', describe: async () => ({configured:true})}, onDirty() {} };
  const dispatcher = new Dispatcher(deps);
  return {config, state, store, deps, dispatcher, pool: config.pools.p};
}
for (const [code, message, status] of [
  ['PI_AI_ERROR','Upstream idle timeout exceeded',0],
  ['PI_AI_ERROR','Provider finish_reason: error',0],
  ['PI_AI_ERROR','Provider finish_reason: network_error',0],
  ['TIMEOUT','waiting for first token',0],
  ['SERVER','bad gateway',502],
  ['PI_AI_ERROR','unknown provider failure',0],
]) await check(`upstream ${message} preserves every key and sends one attempt`, async () => {
  const r = rig(); let calls = 0;
  const chunks = await collect(r.dispatcher.rotate({sessionId:'s'}, r.pool, () => (async function* () {calls++; yield finish(code,message,status);})()));
  assert.equal(calls,1); assert.equal(chunks.length,1);
  assert.equal(keyStateOf(r.state,'KEY_A').status,'healthy');
  assert.equal(keyStateOf(r.state,'KEY_A').failCount,0);
  assert.equal(r.dispatcher.inFlight.size,0);
  if (/timeout/i.test(message)) assert.equal(chunks[0].reason.failure.code,'TIMEOUT');
  else if (/finish_reason/.test(message)) assert.equal(chunks[0].reason.failure.code,'SERVER');
});
await check('429 is temporary; explicit insufficient quota/daily limit remains quota', () => {
  assert.equal(classifyFailure({status:429,message:'too many requests'}).class,'rate-limit');
  assert.equal(classifyFailure({status:429,code:'INSUFFICIENT_QUOTA',message:'limit'}).class,'quota');
  assert.equal(classifyFailure({status:429,message:'insufficient quota'}).class,'quota');
  assert.equal(classifyFailure({status:429,message:'Rate limit exceeded: free-models-per-day'}).class,'quota');
});
for (const thrown of [false, true]) await check(`five-minute idle diagnostics preserve key health (${thrown ? 'throw' : 'finish'})`, async () => {
  const r = rig(), events = []; let time = 0, calls = 0;
  r.deps.clock = () => time; r.deps.onEvent = event => events.push(event);
  const chunks = await collect(r.dispatcher.rotate({sessionId:'s',provider:'prov',model:'m'},r.pool,() => (async function* () {
    calls++; time = 2000; yield {type:'text-delta',text:'private content'};
    time = 302000;
    if (thrown) throw Object.assign(new Error('pi-ai stream idle timeout after 300000ms'),{
      code:'TIMEOUT', cause:Object.assign(new Error('LLM_STREAM_IDLE_TIMEOUT after 300000ms'),{code:'LLM_STREAM_IDLE_TIMEOUT'}),
    });
    yield finish('TIMEOUT','pi-ai stream idle timeout after 300000ms',0);
  })()));
  const event = events.find(e => e.type === 'request-failure');
  assert.equal(event.elapsedMs,302000); assert.equal(event.idleMs,300000);
  assert.equal(event.yieldedContent,true); assert.equal(event.timeoutSource,'host-idle');
  assert.equal(chunks.at(-1).reason.failure.code,'TIMEOUT'); assert.equal(calls,1);
  assert.equal(keyStateOf(r.state,'KEY_A').failCount,0);
  assert.equal(keyStateOf(r.state,'KEY_A').availableAt,0);
  assert.doesNotMatch(JSON.stringify(events),/private content|fake-only-key/);
});
await check('upstream-reported timeout is distinct from local watchdog, even before content', async () => {
  const r=rig(), events=[]; let time=0;
  r.deps.clock=() => time; r.deps.onEvent=e => events.push(e);
  await collect(r.dispatcher.rotate({provider:'prov'},r.pool,() => (async function* () {
    time=300000; yield finish('PI_AI_ERROR','Upstream idle timeout exceeded',0);
  })()));
  const event=events.find(e => e.type==='request-failure');
  assert.equal(event.timeoutSource,'upstream-reported'); assert.equal(event.yieldedContent,false);
  assert.equal(event.idleMs,300000); assert.equal(event.code,'TIMEOUT');
});
await check('structural progress resets diagnostic idle clock, not content commitment', async () => {
  const r=rig(), events=[]; let time=0;
  r.deps.clock=() => time; r.deps.onEvent=e => events.push(e);
  await collect(r.dispatcher.rotate({},r.pool,() => (async function* () {
    time=1000; yield {type:'block-start',index:0,blockType:'text'};
    time=3000; yield {type:'usage',usage:{outputTokens:0}};
    time=4000; yield finish('SERVER','server unavailable',503);
  })()));
  const event=events.find(e => e.type==='request-failure');
  assert.equal(event.elapsedMs,4000); assert.equal(event.idleMs,1000);
  assert.equal(event.yieldedContent,false); assert.equal(event.timeoutSource,'unspecified');
});
await check('cancellation emits no timeout failure diagnostics', async () => {
  const r=rig(), events=[]; r.deps.onEvent=e => events.push(e);
  await collect(r.dispatcher.rotate({},r.pool,() => (async function* () {yield finish('ABORTED','caller cancelled',0);})()));
  assert.equal(events.some(e => e.type==='request-failure'),false);
});
await check('403 model permissions and moderation never condemn credentials', () => {
  for (const message of ['permission denied for model','Provider finish_reason: content_filter','moderation blocked'])
    assert.equal(classifyFailure({status:403,message}).decision,'surface');
  assert.equal(classifyFailure({status:403,message:'invalid API key'}).class,'auth');
});
await check('nested SSE error/cause preserves numeric status and wrapper Retry-After', () => {
  const error = {status:200,providerRetryAfterMs:7000,error:{code:429,message:'limited'}};
  assert.deepEqual(readFailure(error),{code:'',status:429,message:'limited',retryAfterMs:7000});
  assert.equal(classifyFailure({code:'PI_AI_ERROR',cause:{status:401,message:'bad credential'}}).class,'auth');
});
await check('Retry-After is never shortened by jitter or ceiling, including auth/quota', () => {
  const retry = resolveConfig({}).retry;
  for (const cls of ['rate-limit','quota','auth','unreachable']) {
    assert.equal(cooldownFor({class:cls,soft:true},1,retry,7200000,() => 0),7200000);
    assert.equal(cooldownFor({class:cls,soft:true},1,retry,7200000,() => 1),7200000);
  }
});
await check('all four independent credentials may be attempted on 429, once each', async () => {
  const r = rig(); let calls=0;
  const refs=[];
  const chunks=await collect(r.dispatcher.rotate({sessionId:'s'},r.pool,() => (async function* () {
    calls++; refs.push(r.dispatcher.scope.getStore().ref);
    throw Object.assign(new Error('limited'),{code:'RATE_LIMIT',status:429,providerRetryAfterMs:65000});
  })()));
  assert.equal(calls,4);
  assert.deepEqual(refs,['KEY_A','KEY_B','KEY_C','KEY_D']);
  assert.equal(chunks.length,1);
  assert.equal(chunks[0].reason.failure.providerRetryAfterMs,65000);
  assert.equal(chunks[0].reason.failure.status,429);
  assert.equal(keyStateOf(r.state,'KEY_A').status,'cooling');
  assert.equal(keyStateOf(r.state,'KEY_A').failCount,0);
  for (const ref of refs) {
    const key=keyStateOf(r.state,ref);
    assert.equal(key.status,'cooling'); assert.equal(key.failCount,0);
    assert.ok(key.availableAt-key.lastErrorAt>=65000);
  }
});
await check('two accounts limited, third succeeds; fourth remains untouched', async () => {
  const r=rig(), refs=[];
  const stream=() => (async function* () {
    const ref=r.dispatcher.scope.getStore().ref; refs.push(ref);
    if (ref==='KEY_A' || ref==='KEY_B') yield finish('RATE_LIMIT','limited',429,{providerRetryAfterMs:65000});
    else yield stop;
  })();
  r.deps.stream=options => {assert.equal(options[MARKER],true); return stream();};
  const chunks=await collect(r.dispatcher.rotate({sessionId:'s'},r.pool,stream));
  assert.deepEqual(refs,['KEY_A','KEY_B','KEY_C']);
  assert.deepEqual(chunks,[stop]);
  assert.equal(r.dispatcher.selectedFor('s','p'),'KEY_C');
  assert.equal(keyStateOf(r.state,'KEY_C').status,'healthy');
  assert.equal(keyStateOf(r.state,'KEY_D').lastUsedAt,0);
  assert.equal(keyStateOf(r.state,'KEY_D').availableAt,0);
});
await check('429 rotation still respects configured per-step attempt cap', async () => {
  const r=rig({retry:{maxSwitchesPerStep:2}}); let calls=0;
  await collect(r.dispatcher.rotate({sessionId:'s'},r.pool,() => (async function* () {calls++; yield finish('RATE_LIMIT','limited',429);})()));
  assert.equal(calls,2);
  assert.equal(keyStateOf(r.state,'KEY_C').lastUsedAt,0);
  assert.equal(keyStateOf(r.state,'KEY_C').status,'healthy');
});
await check('one account quota exhausted does not penalize remaining accounts', async () => {
  const r=rig(), refs=[];
  const chunks=await collect(r.dispatcher.rotate({sessionId:'s'},r.pool,() => (async function* () {
    const ref=r.dispatcher.scope.getStore().ref; refs.push(ref);
    yield ref==='KEY_A' ? finish('QUOTA','daily quota exceeded',429) : stop;
  })()));
  assert.deepEqual(refs,['KEY_A','KEY_B']); assert.deepEqual(chunks,[stop]);
  assert.equal(keyStateOf(r.state,'KEY_A').status,'exhausted');
  for (const ref of ['KEY_B','KEY_C','KEY_D']) {
    assert.equal(keyStateOf(r.state,ref).status,'healthy');
    assert.equal(keyStateOf(r.state,ref).availableAt,0);
    assert.equal(keyStateOf(r.state,ref).failCount,0);
  }
});
await check('temporary cooldown expires even when exhausted-key requeue is disabled', () => {
  const r=rig({retry:{requeueAfterCooldown:false}}), entry=r.pool.entries[0];
  penalize(r.pool,r.state,entry.ref,{class:'rate-limit',soft:true,code:'RATE_LIMIT'},1000,100);
  assert.equal(isAvailable(entry,keyStateOf(r.state,entry.ref),1001,r.config.retry),false);
  sweepCooldowns(r.state,r.config.retry,1101);
  assert.equal(isAvailable(entry,keyStateOf(r.state,entry.ref),1101,r.config.retry),true);
});
await check('abandoned usage/block-start never leak; retries re-enter all middleware', async () => {
  const r=rig(); let middlewareCalls=0, adapterCalls=0;
  const adapter=() => (async function* () {
    adapterCalls++;
    yield {type:'block-start',index:0,blockType:'text'};
    if (adapterCalls===1) { yield {type:'usage',usage:{outputTokens:0}}; yield finish('QUOTA','spent',402); }
    else {yield {type:'text-delta',index:0,text:'ok'}; yield {type:'block-end',index:0,block:{type:'text',text:'ok'}}; yield {type:'usage',usage:{outputTokens:1}}; yield stop;}
  })();
  // The actual Cordis shape: next consumes callbacks via shift().
  function hostStream(options) {
    const callbacks=[(options,next) => options[MARKER] ? next() : r.dispatcher.rotate(options,r.pool,next),
      (_options,next) => {middlewareCalls++; return next();}];
    const next=() => (callbacks.shift() ?? adapter)(options,next);
    return next();
  }
  r.deps.stream=hostStream;
  const chunks=await collect(hostStream({sessionId:'s'}));
  assert.equal(middlewareCalls,2); assert.equal(adapterCalls,2);
  assert.equal(chunks.filter(c => c.type==='usage').length,1);
  assert.equal(chunks.filter(c => c.type==='block-start').length,1);
  assert.equal(chunks.filter(c => c.type==='finish').length,1);
  assert.equal(chunks.at(-1).reason.kind,'stop');
});
for (const content of [{type:'text-delta',index:0,text:'partial'}, {type:'reasoning-delta',index:0,text:'thought'}, {type:'tool-call-delta',index:0,arguments:'{}'}, {type:'block-end',index:0,block:{type:'text',text:'complete'}}])
  await check(`${content.type} commits stream; no replay on key failure`,async () => {
    const r=rig(); let calls=0;
    const chunks=await collect(r.dispatcher.rotate({sessionId:'s'},r.pool,() => (async function* () {calls++; yield content; yield finish('QUOTA','spent',402);})()));
    assert.equal(calls,1); assert.deepEqual(chunks[0],content);
    assert.equal(keyStateOf(r.state,'KEY_A').status,'exhausted');
  });
await check('repeated requests count one handover; sessions and switches remain isolated', async () => {
  const r=rig(); const run=async id => collect(r.dispatcher.rotate({sessionId:id},r.pool,() => (async function* () {yield stop;})()));
  await run('one'); await run('one'); await run('two');
  assert.deepEqual(r.dispatcher.usageFor('one','p','KEY_A'),{selections:1,requests:2});
  assert.deepEqual(r.dispatcher.usageFor('two','p','KEY_A'),{selections:1,requests:1});
  r.pool.entries[0].enabled=false; await run('one');
  assert.deepEqual(r.dispatcher.usageFor('one','p','KEY_B'),{selections:1,requests:1});
  r.pool.entries[0].enabled=true; await run('one');
  assert.deepEqual(r.dispatcher.usageFor('one','p','KEY_A'),{selections:2,requests:3});
});
await check('legacy pick counts preserved separately; never fabricated into handovers', () => {
  const id=JSON.stringify(['s','p','KEY_A']);
  const migrated=normalizeDocument({sessionUsage:{[id]:{selections:8,requests:7}}});
  assert.equal(migrated.sessionUsage[id].selections,0);
  assert.equal(migrated.sessionUsage[id].requests,7);
  assert.equal(migrated.sessionUsage[id].legacySelections,8);
  assert.deepEqual(normalizeDocument(migrated).sessionUsage,migrated.sessionUsage);
});
await check('in-flight counts handle concurrency, session isolation and consumer cleanup', async () => {
  const r=rig();
  const iterator=() => r.dispatcher.rotate({sessionId:'s'},r.pool,() => (async function* () {yield {type:'text-delta',text:'x'}; yield stop;})())[Symbol.asyncIterator]();
  const first=iterator(), second=iterator(); await first.next(); await second.next();
  assert.equal(r.dispatcher.inFlightFor('s','p','KEY_A'),2);
  assert.equal(r.dispatcher.globalInFlightFor('KEY_A'),2);
  assert.equal(r.dispatcher.inFlightFor('other','p','KEY_A'),0);
  await first.return(); assert.equal(r.dispatcher.inFlightFor('s','p','KEY_A'),1);
  assert.equal(r.dispatcher.globalInFlightFor('KEY_A'),1, 'consumer cancellation releases the global slot');
  await second.return(); assert.equal(r.dispatcher.inFlight.size,0);
  assert.equal(r.dispatcher.globalInFlightFor('KEY_A'),0);
});
await check('a per-key cap queues a concurrent request until a slot is released', async () => {
  const r = rig({ pools: { p: { provider: 'prov', parallel: { enabled: false, waitMs: 5000 },
    entries: [{ ref: 'KEY_A', maxConcurrency: 1 }] } }, probe: { intervalMs: 0 } });
  let release; const gate = new Promise((resolve) => { release = resolve; });
  const stream = () => (async function* () {
    yield { type: 'text-delta', text: 'x' };
    await gate;
    yield stop;
  })();
  const first = r.dispatcher.rotate({ sessionId: 's1' }, r.pool, stream)[Symbol.asyncIterator]();
  assert.equal((await first.next()).value.type, 'text-delta');
  assert.equal(r.dispatcher.globalInFlightFor('KEY_A'), 1);
  const second = r.dispatcher.rotate({ sessionId: 's2' }, r.pool, stream)[Symbol.asyncIterator]();
  let secondDone = false;
  const secondNext = second.next().then((value) => { secondDone = true; return value; });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(secondDone, false, 'the second request must wait for the only slot');
  release();
  await first.next();
  await first.next();
  assert.equal((await secondNext).value.type, 'text-delta');
  await second.next();
  await second.next();
  assert.equal(r.dispatcher.globalInFlightFor('KEY_A'), 0);
  assert.equal(r.dispatcher.waiters.size, 0);
});
await check('parallel fill sends the next request to the next key at its cap', async () => {
  const r = rig({ pools: { p: { provider: 'prov', parallel: { enabled: true, strategy: 'fill', waitMs: 5000 },
    entries: [
      { ref: 'KEY_A', priority: 10, maxConcurrency: 1 },
      { ref: 'KEY_B', priority: 20, maxConcurrency: 1 },
    ] } }, probe: { intervalMs: 0 } });
  const picks = [];
  r.deps.secrets.get = async (ref) => { picks.push(ref); return 'fake'; };
  let release; const gate = new Promise((resolve) => { release = resolve; });
  const stream = () => (async function* () {
    yield { type: 'text-delta', text: 'x' };
    await gate;
    yield stop;
  })();
  const first = r.dispatcher.rotate({ sessionId: 's1' }, r.pool, stream)[Symbol.asyncIterator]();
  await first.next();
  assert.deepEqual(picks, ['KEY_A']);
  const second = r.dispatcher.rotate({ sessionId: 's2' }, r.pool, stream)[Symbol.asyncIterator]();
  await second.next();
  assert.deepEqual(picks, ['KEY_A', 'KEY_B']);
  release();
  await first.next(); await first.next(); await second.next(); await second.next();
  assert.equal(r.dispatcher.globalInFlightFor('KEY_A'), 0);
  assert.equal(r.dispatcher.globalInFlightFor('KEY_B'), 0);
});
await check('parallel balance spreads simultaneous requests to the least busy key', async () => {
  const r = rig({ pools: { p: { provider: 'prov', parallel: { enabled: true, strategy: 'balance', waitMs: 5000 },
    entries: [
      { ref: 'KEY_A', priority: 10, maxConcurrency: 2 },
      { ref: 'KEY_B', priority: 20, maxConcurrency: 2 },
    ] } }, probe: { intervalMs: 0 } });
  const picks = [];
  r.deps.secrets.get = async (ref) => { picks.push(ref); return 'fake'; };
  let release; const gate = new Promise((resolve) => { release = resolve; });
  const stream = () => (async function* () {
    yield { type: 'text-delta', text: 'x' };
    await gate;
    yield stop;
  })();
  const first = r.dispatcher.rotate({ sessionId: 's1' }, r.pool, stream)[Symbol.asyncIterator]();
  await first.next();
  const second = r.dispatcher.rotate({ sessionId: 's2' }, r.pool, stream)[Symbol.asyncIterator]();
  await second.next();
  assert.deepEqual(picks, ['KEY_A', 'KEY_B']);
  release();
  await first.next(); await first.next(); await second.next(); await second.next();
});
await check('three keys with cap 3 serve nine concurrent requests; the tenth queues', async () => {
  const r = rig({ pools: { p: { provider: 'prov', parallel: { enabled: true, strategy: 'fill', waitMs: 40 },
    entries: [
      { ref: 'KEY_A', priority: 10, maxConcurrency: 3 },
      { ref: 'KEY_B', priority: 20, maxConcurrency: 3 },
      { ref: 'KEY_C', priority: 30, maxConcurrency: 3 },
    ] } }, probe: { intervalMs: 0 } });
  const picks = [];
  r.deps.secrets.get = async (ref) => { picks.push(ref); return 'fake'; };
  let release; const gate = new Promise((resolve) => { release = resolve; });
  const stream = () => (async function* () {
    yield { type: 'text-delta', text: 'x' };
    await gate;
    yield stop;
  })();
  const iterators = [];
  for (let index = 0; index < 9; index += 1) {
    const iterator = r.dispatcher.rotate({ sessionId: `s${index}` }, r.pool, stream)[Symbol.asyncIterator]();
    assert.equal((await iterator.next()).value.type, 'text-delta');
    iterators.push(iterator);
  }
  assert.equal(picks.filter((ref) => ref === 'KEY_A').length, 3);
  assert.equal(picks.filter((ref) => ref === 'KEY_B').length, 3);
  assert.equal(picks.filter((ref) => ref === 'KEY_C').length, 3);
  assert.equal(r.dispatcher.globalInFlightFor('KEY_A'), 3);
  assert.equal(r.dispatcher.globalInFlightFor('KEY_B'), 3);
  assert.equal(r.dispatcher.globalInFlightFor('KEY_C'), 3);
  const tenth = r.dispatcher.rotate({ sessionId: 's10' }, r.pool, stream)[Symbol.asyncIterator]();
  const started = Date.now();
  const busy = await tenth.next();
  assert.equal(busy.value.reason?.failure?.code, 'POOL_BUSY', 'the tenth request must not exceed 3+3+3');
  assert.ok(Date.now() - started >= 30);
  release();
  for (const iterator of iterators) { await iterator.next(); await iterator.next(); }
  for (const ref of ['KEY_A', 'KEY_B', 'KEY_C']) assert.equal(r.dispatcher.globalInFlightFor(ref), 0);
  assert.equal(r.dispatcher.waiters.size, 0);
});
await check('an unmarked key takes over only after the participating key fails', async () => {
  const r = rig({ pools: { p: { provider: 'prov', parallel: { enabled: true, strategy: 'fill', waitMs: 5000 },
    entries: [
      { ref: 'KEY_A', priority: 10, maxConcurrency: 1, parallel: false },
      { ref: 'KEY_B', priority: 20, maxConcurrency: 1 },
    ] } }, probe: { intervalMs: 0 } });
  const picks = [];
  r.deps.secrets.get = async (ref) => { picks.push(ref); return 'fake'; };
  await collect(r.dispatcher.rotate({ sessionId: 's' }, r.pool, () => (async function* () {
    yield finish('QUOTA', 'spent', 402);
  })()));
  assert.deepEqual(picks, ['KEY_B', 'KEY_A']);
  assert.equal(r.dispatcher.globalInFlightFor('KEY_A'), 0);
  assert.equal(r.dispatcher.globalInFlightFor('KEY_B'), 0);
});
await check('a saturated pool returns POOL_BUSY after the wait budget', async () => {
  const r = rig({ pools: { p: { provider: 'prov', parallel: { enabled: false, waitMs: 50 },
    entries: [{ ref: 'KEY_A', maxConcurrency: 1 }] } }, probe: { intervalMs: 0 } });
  let release; const gate = new Promise((resolve) => { release = resolve; });
  const stream = () => (async function* () {
    yield { type: 'text-delta', text: 'x' };
    await gate;
    yield stop;
  })();
  const first = r.dispatcher.rotate({ sessionId: 's1' }, r.pool, stream)[Symbol.asyncIterator]();
  await first.next();
  const second = r.dispatcher.rotate({ sessionId: 's2' }, r.pool, stream)[Symbol.asyncIterator]();
  const started = Date.now();
  const chunk = await second.next();
  assert.equal(chunk.value.reason?.failure?.code, 'POOL_BUSY');
  assert.ok(Date.now() - started >= 40, 'POOL_BUSY must wait for the queue budget');
  release();
  await first.next(); await first.next();
  assert.equal(r.dispatcher.globalInFlightFor('KEY_A'), 0);
});
await check('cancelling a queued request releases it as ABORTED', async () => {
  const r = rig({ pools: { p: { provider: 'prov', parallel: { enabled: false, waitMs: 5000 },
    entries: [{ ref: 'KEY_A', maxConcurrency: 1 }] } }, probe: { intervalMs: 0 } });
  let release; const gate = new Promise((resolve) => { release = resolve; });
  const stream = () => (async function* () {
    yield { type: 'text-delta', text: 'x' };
    await gate;
    yield stop;
  })();
  const first = r.dispatcher.rotate({ sessionId: 's1' }, r.pool, stream)[Symbol.asyncIterator]();
  await first.next();
  const controller = new AbortController();
  const second = r.dispatcher.rotate({ sessionId: 's2', signal: controller.signal }, r.pool, stream)[Symbol.asyncIterator]();
  const pending = second.next();
  setTimeout(() => controller.abort(), 20);
  const chunk = await pending;
  assert.equal(chunk.value.reason?.failure?.code, 'ABORTED');
  release();
  await first.next(); await first.next();
  assert.equal(r.dispatcher.globalInFlightFor('KEY_A'), 0);
  assert.equal(r.dispatcher.waiters.size, 0);
});
await check('disposing the dispatcher releases queued waiters', async () => {
  const r = rig({ pools: { p: { provider: 'prov', parallel: { enabled: false, waitMs: 5000 },
    entries: [{ ref: 'KEY_A', maxConcurrency: 1 }] } }, probe: { intervalMs: 0 } });
  let release; const gate = new Promise((resolve) => { release = resolve; });
  const stream = () => (async function* () {
    yield { type: 'text-delta', text: 'x' };
    await gate;
    yield stop;
  })();
  const first = r.dispatcher.rotate({ sessionId: 's1' }, r.pool, stream)[Symbol.asyncIterator]();
  await first.next();
  const second = r.dispatcher.rotate({ sessionId: 's2' }, r.pool, stream)[Symbol.asyncIterator]();
  const pending = second.next();
  r.dispatcher.dispose();
  const chunk = await pending;
  assert.equal(chunk.value.reason?.failure?.code, 'ABORTED');
  assert.equal(r.dispatcher.waiters.size, 0);
  assert.equal(r.dispatcher.globalInFlightFor('KEY_A'), 0);
  release();
  await first.return();
  assert.equal(r.dispatcher.globalInFlightFor('KEY_A'), 0);
});
await check('a failed attempt returns its global concurrency slot', async () => {
  const r = rig({ pools: { p: { provider: 'prov', parallel: { enabled: false, waitMs: 0 },
    entries: [{ ref: 'KEY_A', maxConcurrency: 1 }] } }, probe: { intervalMs: 0 } });
  await collect(r.dispatcher.rotate({ sessionId: 's' }, r.pool, () => (async function* () {
    yield finish('QUOTA', 'spent', 402);
  })()));
  assert.equal(r.dispatcher.globalInFlightFor('KEY_A'), 0);
});
await check('already aborted generation sends no request or selection', async () => {
  const r=rig(), controller=new AbortController(); controller.abort(); let calls=0;
  const chunks=await collect(r.dispatcher.rotate({sessionId:'s',signal:controller.signal},r.pool,() => {calls++; return (async function* () {yield stop;})();}));
  assert.equal(calls,0); assert.equal(chunks[0].reason.failure.code,'ABORTED');
  assert.deepEqual(r.dispatcher.usageFor('s','p','KEY_A'),{selections:0,requests:0});
});
await check('timeout/request/unknown probe results preserve health; explicit auth still rejects', () => {
  const r=rig();
  for (const code of ['TIMEOUT','PI_AI_ERROR','MODEL_NOT_FOUND','BAD_REQUEST']) recordProbe(r.state,'KEY_A',{outcome:'error',code},100,r.config.retry);
  assert.equal(keyStateOf(r.state,'KEY_A').status,'healthy');
  recordProbe(r.state,'KEY_A',{outcome:'auth',code:'AUTH'},100,r.config.retry);
  assert.equal(keyStateOf(r.state,'KEY_A').status,'auth');
});
await check('stale probe cannot overwrite newer successful model request', () => {
  const r=rig(); const version=keyStateOf(r.state,'KEY_A').healthRevision;
  recordSuccess(r.pool,r.state,'KEY_A',100);
  recordProbe(r.state,'KEY_A',{outcome:'auth',code:'AUTH',stateVersion:version},200,r.config.retry);
  assert.equal(keyStateOf(r.state,'KEY_A').status,'healthy');
  assert.equal(keyStateOf(r.state,'KEY_A').lastProbeResult,'auth');
});
await check('probe preserves 429 Retry-After and reports inconclusive separately', async () => {
  const r=rig();
  const result=await probeKey({scope:r.dispatcher.scope,llm:{stream:() => (async function* () {yield finish('RATE_LIMIT','limited',429,{providerRetryAfterMs:65000});})()}},r.pool,r.pool.entries[0],'fake',{model:'m',maxTokens:16,timeoutMs:1000});
  assert.equal(result.retryAfterMs,65000); assert.equal(result.outcome,'rate-limit');
  const summary=summarizePoll('p',r.pool,[result,{outcome:'error'}],Date.now());
  assert.equal(summary.exhausted,0); assert.equal(summary.cooling,1); assert.equal(summary.inconclusive,1);
});
await check('pool tests pace launches even with concurrent workers and use chosen model', async () => {
  const r=rig({pools:{p:{provider:'prov',probeModel:'chosen-free',entries:[{ref:'KEY_A'},{ref:'KEY_B'}]}},probe:{concurrency:2,intervalMs:35}});
  const starts=[];
  const frames=await collect(pollPool({...r.deps,scope:new AsyncLocalStorage(),llm:{stream:call => (async function* () {starts.push(Date.now()); assert.equal(call.model,'chosen-free'); yield stop;})()}},'p'));
  assert.ok(starts[1]-starts[0]>=25); assert.equal(frames.at(-1).probed,2);
  const summary=frames.at(-1);
  for(const result of summary.entries) {
    assert.ok(result.testedAt>=summary.startedAt && result.testedAt<=summary.finishedAt);
    assert.equal(result.testedAt,keyStateOf(r.state,result.ref).lastProbeAt);
  }
});
await check('cancelled pool test does not start queued keys', async () => {
  const r=rig({probe:{concurrency:2,intervalMs:1000}}), controller=new AbortController(); let calls=0;
  await collect(pollPool({...r.deps,scope:new AsyncLocalStorage(),llm:{stream:() => (async function* () {calls++; controller.abort(); yield stop;})()}},'p',{signal:controller.signal,model:'m'}));
  assert.equal(calls,1);
});
await check('a per-pool rotation override is the policy that pool runs with', async () => {
  const r = rig({ retry: { maxSwitchesPerStep: 0, quotaCooldownMs: 1800000 },
    pools: { p: { provider: 'prov', entries: ['KEY_A', 'KEY_B', 'KEY_C'].map((ref) => ({ ref })),
      retry: { maxSwitchesPerStep: 2, quotaCooldownMs: 30000 } } } });
  const effective = retryForPool(r.config, r.pool);
  assert.equal(effective.maxSwitchesPerStep, 2);
  assert.equal(effective.quotaCooldownMs, 30000);
  assert.equal(effective.cooldownMs, r.config.retry.cooldownMs, 'a field the pool does not set follows the global policy');
  let calls = 0;
  const before = Date.now();
  await collect(r.dispatcher.rotate({ sessionId: 's' }, r.pool, () => (async function* () { calls++; yield finish('QUOTA', 'spent', 402); })()));
  assert.equal(calls, 2, 'the pool cap applies although the global policy would try every key');
  assert.equal(keyStateOf(r.state, 'KEY_C').status, 'healthy');
  const cooling = keyStateOf(r.state, 'KEY_A').availableAt - before;
  assert.ok(cooling > 20000 && cooling < 45000, `the quota cooldown must follow the pool value, saw ${cooling}`);
});
await check('model-bound failures retry every key on another model without erasing the original model health', async () => {
  const r = rig({ retry: { modelBound: true },
    pools: { p: { provider: 'prov', entries: [{ ref: 'KEY_A' }, { ref: 'KEY_B' }] } } });
  const calls = [];
  const stream = (options) => (async function* () {
    calls.push(options.model);
    if (options.model === 'model-a') yield finish('QUOTA', 'spent', 402);
    else yield stop;
  })();
  r.deps.stream = stream;
  await collect(r.dispatcher.rotate({ provider: 'prov', model: 'model-a' }, r.pool, () => stream({ provider: 'prov', model: 'model-a' })));
  assert.deepEqual(calls, ['model-a', 'model-a'], 'model A exhausts its own keys');
  const modelA = poolStateForModel(r.state, r.config.retry, 'model-a');
  assert.equal(keyStateOf(modelA, 'KEY_A').status, 'exhausted');
  assert.equal(keyStateOf(modelA, 'KEY_B').status, 'exhausted');
  assert.equal(keyStateOf(r.state, 'KEY_A').status, 'healthy', 'the shared namespace is not poisoned');

  const recovered = await collect(r.dispatcher.rotate({ provider: 'prov', model: 'model-b' }, r.pool, () => stream({ provider: 'prov', model: 'model-b' })));
  assert.equal(calls.at(-1), 'model-b');
  assert.equal(recovered.at(-1).reason.kind, 'stop', 'model B gets a real attempt instead of an immediate pool error');
  assert.equal(keyStateOf(modelA, 'KEY_A').status, 'exhausted', 'model A retains its independent failure');

  const before = calls.length;
  const original = await collect(r.dispatcher.rotate({ provider: 'prov', model: 'model-a' }, r.pool, () => stream({ provider: 'prov', model: 'model-a' })));
  assert.equal(calls.length, before, 'returning to model A does not silently forget its failures');
  assert.equal(original.at(-1).reason.failure.code, 'POOL_EXHAUSTED');
});
await check('manual assertions remain global when automatic health is model-bound', () => {
  const r = rig({ retry: { modelBound: true } });
  setManualStateEveryModel(r.state, 'KEY_A', 'exhausted', { now: 100 });
  const modelB = poolStateForModel(r.state, r.config.retry, 'model-b');
  assert.equal(isAvailable(r.pool.entries[0], keyStateOf(modelB, 'KEY_A'), 200, r.config.retry), false);
  setManualStateEveryModel(r.state, 'KEY_A', 'healthy', { now: 300 });
  assert.equal(isAvailable(r.pool.entries[0], keyStateOf(modelB, 'KEY_A'), 400, r.config.retry), true);
});
await check('state version 2 migrates old pool data and persists model namespaces', () => {
  const doc = normalizeDocument({ version: 1, pools: { p: { keys: { KEY_A: { status: 'exhausted' } } } } });
  assert.equal(doc.version, 2);
  assert.equal(doc.pools.p.keys.KEY_A.status, 'exhausted');
  const scoped = poolStateForModel(doc.pools.p, { modelBound: true }, 'model-b');
  keyStateOf(scoped, 'KEY_A').status = 'cooling';
  const restored = normalizeDocument(JSON.parse(JSON.stringify(doc)));
  assert.equal(restored.pools.p.models['model-b'].keys.KEY_A.status, 'cooling');
});
function request(body) {
  const req=new EventEmitter(); Object.assign(req,{method:'POST',url:'/',socket:{remoteAddress:'127.0.0.1'},headers:{host:'localhost'}});
  queueMicrotask(() => {req.emit('data',Buffer.from(JSON.stringify(body))); req.emit('end');}); return req;
}
function response() {
  const res=new EventEmitter(); Object.assign(res,{status:0,text:'',writeHead(status){this.status=status;},write(text){this.text+=text;},end(text=''){this.text+=text;}}); return res;
}
await check('overlapping test/poll gets busy response; release allows next test', async () => {
  const r=rig(); let release, started; const ready=new Promise(resolve => {started=resolve;});
  const routes=createRoutes({...r.deps,namespace:'test',dispatcher:r.dispatcher,resolveModelFor:async () => 'm',recordProbe:()=>{},
    llm:{stream:() => (async function* () {started(); await new Promise(resolve => {release=resolve;}); yield stop;})()}});
  const test=routes.find(row => row.path.endsWith('/test')), poll=routes.find(row => row.path.endsWith('/poll'));
  const first=response(); const pending=test.handler(request({pool:'p',ref:'KEY_A'}),first); await ready;
  const busy=response(); await poll.handler(request({pool:'p'}),busy);
  assert.equal(busy.status,429); assert.match(busy.text,/test-busy/);
  release(); await pending; assert.equal(first.status,200);
  assert.ok(Number.isFinite(JSON.parse(first.text).testedAt));
});
await check('custom daily time and fractional minutes retain exact values', () => {
  const retry=resolveConfig({retry:{quotaDailyAt:'09:35',cooldownDailyAt:'21:10',quotaCooldownMs:750000,cooldownMs:225000}}).retry;
  const now=new Date(2026,9,5,9,34,59).getTime();
  assert.equal(cooldownFor({class:'quota'},1,retry,undefined,()=>0,now),1000);
  assert.equal(new Date(nextDailyAt(retry.cooldownDailyAt,now)).getHours(),21);
  assert.equal(new Date(nextDailyAt(retry.cooldownDailyAt,now)).getMinutes(),10);
  assert.equal(retry.quotaCooldownMs,750000);assert.equal(retry.cooldownMs,225000);
});
await check('daily cooldown rolls over at the exact local boundary, with no jitter', () => {
  for (const hour of [0,8]) {
    const before = new Date(2026,9,5,hour,0,0,0).getTime()-1;
    assert.equal(nextDailyAt(`${String(hour).padStart(2,'0')}:00`,before),before+1);
    const at = before+1;
    assert.equal(new Date(nextDailyAt(`${String(hour).padStart(2,'0')}:00`,at)).getDate(),6);
    const retry=resolveConfig({retry:{quotaDailyAt:`${String(hour).padStart(2,'0')}:00`}}).retry;
    assert.equal(cooldownFor({class:'quota'},1,retry,undefined,()=>0,before),1);
    assert.equal(cooldownFor({class:'quota'},1,retry,undefined,()=>1,before),1);
    assert.equal(cooldownFor({class:'quota'},1,retry,5000,()=>0,before),5000);
  }
});
await check('malformed daily times degrade to duration; auth stays durable', () => {
  for(const value of ['24:00','08:60','8:00','bad',null,8]) {
    assert.equal(isDailyTime(value),false);
    assert.equal(resolveConfig({retry:{quotaDailyAt:value}}).retry.quotaDailyAt,'');
  }
  const retry=resolveConfig({retry:{quotaDailyAt:'08:00',cooldownDailyAt:'00:00'}}).retry;
  assert.ok(cooldownFor({class:'auth'},1,retry,undefined,()=>0.5,new Date(2026,9,5,7,59).getTime())>=3600000);
});
await check('daily local time survives 23-hour and 25-hour DST days', () => {
  const previous=process.env.TZ;
  try {
    process.env.TZ='America/New_York';
    for(const [month,day,hours] of [[2,7,23],[9,31,25]]) {
      const now=new Date(2026,month,day,8).getTime();
      const next=nextDailyAt('08:00',now);
      assert.equal(new Date(next).getHours(),8);
      assert.equal((next-now)/3600000,hours);
    }
  } finally {
    if(previous===undefined) delete process.env.TZ; else process.env.TZ=previous;
  }
});
await check('request penalties, rate-limit and failed quota probes use the same daily deadline', () => {
  const now=new Date(2026,9,5,6).getTime(), at=new Date(2026,9,5,8).getTime();
  const r=rig({retry:{quotaDailyAt:'08:00',cooldownDailyAt:'08:00'}});
  const verdict=classifyFailure({code:'QUOTA',message:'insufficient quota'});
  penalize(r.pool,r.state,'KEY_A',verdict,cooldownFor(verdict,1,r.config.retry,undefined,Math.random,now),now);
  recordProbe(r.state,'KEY_B',{outcome:'quota'},now,r.config.retry);
  assert.equal(keyStateOf(r.state,'KEY_A').availableAt,at);
  assert.equal(keyStateOf(r.state,'KEY_B').availableAt,at);
  assert.equal(cooldownFor({class:'rate-limit'},1,r.config.retry,undefined,Math.random,now),at-now);
  assert.equal(isAvailable(r.pool.entries[0],keyStateOf(r.state,'KEY_A'),at-1,r.config.retry),false);
  sweepCooldowns(r.state,r.config.retry,at);
  assert.equal(isAvailable(r.pool.entries[0],keyStateOf(r.state,'KEY_A'),at,r.config.retry),true);
});
await check('daily expiration still respects disabled auto re-admission and independent health', () => {
  const now=new Date(2026,9,5,6).getTime(), at=new Date(2026,9,5,8).getTime();
  const r=rig({retry:{quotaDailyAt:'08:00',requeueAfterCooldown:false}});
  recordProbe(r.state,'KEY_A',{outcome:'quota'},now,r.config.retry);
  sweepCooldowns(r.state,r.config.retry,at);
  assert.equal(isAvailable(r.pool.entries[0],keyStateOf(r.state,'KEY_A'),at,r.config.retry),false);
  assert.equal(keyStateOf(r.state,'KEY_B').status,'healthy');
});
await check('manual state accepts daily boundaries; invalid HH:MM cannot alter health', async () => {
  const r=rig(), routes=createRoutes({...r.deps,namespace:'test',dispatcher:r.dispatcher});
  const route=routes.find(row=>row.path.endsWith('/keys/state'));
  const before=Date.now(), res=response();
  await route.handler(request({pool:'p',ref:'KEY_A',state:'exhausted',dailyAt:'08:00'}),res);
  const after=Date.now(); assert.equal(res.status,200);
  const actual=keyStateOf(r.state,'KEY_A').manual.until;
  assert.ok(actual===nextDailyAt('08:00',before)||actual===nextDailyAt('08:00',after));
  const bad=response();
  await route.handler(request({pool:'p',ref:'KEY_B',state:'exhausted',dailyAt:'25:00'}),bad);
  assert.equal(bad.status,400); assert.equal(keyStateOf(r.state,'KEY_B').status,'healthy');
});
console.log(`${checks-failed}/${checks} checks passed`);
if (failed) process.exitCode=1;
