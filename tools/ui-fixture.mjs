// Real React + real bridge, with isolated in-memory settings and fake adapter.
// Dependencies are test-only: install react/react-dom/esbuild in DSH_UI_TEST_DEPS.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRoutes } from '../plugins/dsh-multi-key/lib/bridge.js';
import { resolveConfig, indexPools, retryForPool } from '../plugins/dsh-multi-key/lib/config.js';
import { newPoolState, selectKey, recordProbe, recordProbeForModel } from '../plugins/dsh-multi-key/lib/pool.js';
import { keyTail } from '../plugins/dsh-multi-key/lib/util.js';
import { summarizePoll } from '../plugins/dsh-multi-key/lib/probe.js';

const depsDir = process.env.DSH_UI_TEST_DEPS ?? join(tmpdir(), 'dsh-mk-ui-test');
const require = createRequire(join(depsDir, 'package.json'));
const esbuild = require('esbuild');
const bundle = await esbuild.build({ stdin: {
  contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
    window.__ModuleLoader__ = {load(registration) { window.plugin = registration.factory((id) => { if(id === 'react') return React; throw new Error(id); }); }};
    window.mountPlugin = () => {
      const effects = []; const seats = [];
      const sessionListeners = new Set(); let current = {key: 'session-one'};
      window.changeSession = (key) => { current = {key}; sessionListeners.forEach(fn => fn()); };
      window.settingsOpened = null;
       let modelSelection = null;
       window.setModelSelection = (provider, model) => { modelSelection = provider ? { provider, model: model || '' } : null; };
       const shell = {actions: {openSection(id) { window.settingsOpened = id;
         if(new URLSearchParams(location.search).has('settingsSidebar')) {
           document.querySelector('.fixture-host-detail').style.width = '420px';
           document.querySelector('.fixture-host-detail').style.maxWidth = '100%';
         }
       }}};
       const host = {effect(fn) { const dispose = fn(); if(dispose) effects.push(dispose); },
        uiSession: {current: {getSnapshot: () => current, subscribe(fn) {sessionListeners.add(fn); return () => sessionListeners.delete(fn);}}},
        locale: {getSnapshot: () => ({active: new URLSearchParams(location.search).get('locale') || 'zh-CN'}), register: () => () => {}},
        modelDirectories: {directoryFor: () => ({getSnapshot: () => ({current: modelSelection})})},
        slots: { entries(slot) { return slot === 'sidebar.settings' ? [{options: {}, store: {create: () => shell}}] : []; }, inject(slot, fn) { fn(); return () => {}; }, register(options, component) { seats.push({options,component}); return () => {}; }},
        layout: {selectPanel() { throw new Error('settings is not a main panel'); }},
       };
       // The real dynamicCordisContext rejects undeclared direct service reads,
       // even with optional chaining. ctx.get(name) is the optional lookup API.
       const declared = new Set(Array.isArray(plugin.inject) ? plugin.inject : Object.keys(plugin.inject || {}));
       const absentSession = new URLSearchParams(location.search).has('noSessionService');
       const read = name => name === 'uiSession' && absentSession ? undefined : host[name];
       const facade = new Proxy({}, {get(_target, name) {
         if (name === 'get') return read;
         if (name === 'effect') return host.effect;
         if (!declared.has(name)) throw new Error('service "' + String(name) + '" is not declared by your plugin');
         return read(name);
       }});
       plugin.apply(facade);
      const surface = new URLSearchParams(location.search).get('surface');
      for (const [slot, node] of [[surface === 'row' ? 'plugins.row.config' : 'settings.section', 'page'], ['conversation.session.header.utilities', 'chip']]) {
        createRoot(document.getElementById(node)).render(seats.find(seat => seat.options.name === slot).component({view: 'page'}));
      }
      if (surface === 'row') createRoot(document.getElementById('slot-summary')).render(seats.find(seat => seat.options.name === 'plugins.row.config').component({view: 'summary'}));
      window.addEventListener('beforeunload', () => effects.reverse().forEach(fn => fn()));
    };`, resolveDir: depsDir, loader: 'js',
}, bundle: true, write: false, format: 'iife', minify: true });
const raw = { pools: { main: { provider: 'alpha', entries: [
  { ref: 'KEY_A', name: '主账号', priority: 10 }, { ref: 'KEY_B', name: '备用账号', priority: 20, enabled: false },
] } } };
const initialRaw = JSON.stringify(raw);
const values = new Map([['KEY_A', 'fixture-only-not-real-111111'], ['KEY_B', 'fixture-only-not-real-222222']]);
const tails = new Map([...values].map(([ref, value]) => [ref, keyTail(value, 6)]));
const states = new Map(); const statusListeners = new Set();
let revision = 1; let report = null; let conflict = false; let stateUnavailable = false;
let flight = 0;
let sessionModel = null;
// A ref whose probes fail with a timeout, so a row can be given an old failure
// and then re-tested by a pool run. Cleared by /fixture/reset.
let failProbeRef = '';
const probes = [];
const runtime = () => { const config = resolveConfig(raw); return { config, index: indexPools(config), defaultModelByProvider: new Map([['alpha', 'alpha-model'], ['beta', 'beta-model']]) }; };
const providerCatalog = async () => ['alpha', 'beta'].map(id => ({ id, name: id === 'alpha' ? '主供应商' : '备用供应商', models: [{ id: `${id}-model`, name: `${id} model` }] }));
const store = {
  pool(id) { if (!states.has(id)) states.set(id, newPoolState()); return states.get(id); },
  tailOf: ref => tails.get(ref) ?? '', setTail: (ref, value) => tails.set(ref, value),
  forgetRef(ref) { tails.delete(ref); for (const state of states.values()) delete state.keys[ref]; },
};
const secrets = { kind: 'credentials', get: async ref => values.get(ref), set: async (ref, value) => values.set(ref, value),
  remove: async ref => values.delete(ref), describe: async ref => ({ configured: values.has(ref), writable: true }) };
const scope = new AsyncLocalStorage();
const routes = createRoutes({ namespace: 'dsh-multi-key', runtime, store, secrets,
  settings: { writable: true, describe: () => [{ ns: 'dsh-multi-key', revision }], async mutate(ns, ops, expected) {
    if (conflict || expected !== revision) { conflict = false; throw Object.assign(new Error('fixture settings conflict'), { code: 'SETTINGS_CONFLICT' }); }
    for (const op of ops) {
      let cursor = raw;
      for (const part of op.path.slice(0, -1)) cursor = cursor[part] ??= {};
      const last = op.path.at(-1); if (op.op === 'unset') delete cursor[last]; else cursor[last] = op.value;
    }
    revision++;
  } },
  dispatcher: { scope, selectedFor: sessionId => sessionId === 'session-one' ? 'KEY_A' : '',
    inFlightFor: (sessionId, poolId, ref) => sessionId === 'session-one' && ref === 'KEY_A' ? flight : 0,
    usageFor: (sessionId, poolId, ref) => sessionId === 'session-one' && ref === 'KEY_A' ? {selections: 1, requests: 2} : {selections: 0, requests: 0} }, llm: { stream: () => {
      const ref = scope.getStore()?.ref;
      probes.push(ref);
      if (ref === failProbeRef) {
        // The real adapter reports a failed request as a terminal finish chunk;
        // `TIMEOUT` classifies as an inconclusive probe, which is what a row
        // used to keep showing after a later pool run had passed it.
        return (async function* () { yield { type: 'finish', reason: { kind: 'error', failure: { code: 'TIMEOUT', message: 'fixture probe timed out' } } }; })();
      }
      return (async function* () { yield { type: 'finish', reason: { kind: 'stop' } }; })();
    } },
  onDirty: () => statusListeners.forEach(fn => fn()), onStatusChange: fn => { statusListeners.add(fn); return () => statusListeners.delete(fn); },
  providerCatalog, resolveModelFor: async pool => `${pool.provider}-model`,
   recordProbe(poolId, ref, result, model) { recordProbeForModel(store.pool(poolId), ref, result, Date.now(), retryForPool(runtime().config, poolId), model); }, pollReport: () => report, setPollReport: next => { report = next; },
   sessionModel: () => sessionModel,
});
const html = `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Multi-key UI validation</title><style>
/* Exact @deepseek-ai/dsh-client-ui-theme@0.4.1-alpha.2 alias, elevation,
   radius and corner-shape tokens. Light keeps bg-layer-1 and bg-layer-2 both
   #fff — a fixture with invented grey layers hid every place the plugin paints
   with layer-2, so the tokens here are the host's, not a prettier approximation. */
:root{color-scheme:light;--dsw-corner-radius-scale:1;--dsw-radius-xs:calc(3px * var(--dsw-corner-radius-scale));--dsw-radius-sm:calc(6px * var(--dsw-corner-radius-scale));--dsw-radius-md:calc(9px * var(--dsw-corner-radius-scale));--dsw-radius-lg:calc(12px * var(--dsw-corner-radius-scale));--dsw-radius-xl:calc(14px * var(--dsw-corner-radius-scale));--dsw-radius-panel:calc(20px * var(--dsw-corner-radius-scale));--dsw-alias-bg-base:#fff;--dsw-alias-bg-layer-1:#fff;--dsw-alias-bg-layer-2:#fff;--dsw-alias-bg-overlay:#e9ecf2;--dsw-alias-label-primary:#0f1115;--dsw-alias-label-secondary:#61666b;--dsw-alias-border-l1:#0000000a;--dsw-alias-border-l2:#0000001a;--dsw-alias-border-l3:#00000024;--dsw-alias-border-l4:#00000014;--dsw-alias-brand-primary:#0f1115;--dsw-alias-state-success-primary:#22c55e;--dsw-alias-state-idle-primary:#d4d4d4;--dsw-alias-state-error-primary:#ec1313;--dsw-alias-state-warn-primary:#f59e0b;--dsw-specific-sidebar-fill:#f9fafb;--dsw-elevation-stroke-color:var(--dsw-alias-border-l4)}
@media(prefers-color-scheme:dark){:root{color-scheme:dark;--dsw-alias-bg-base:#151517;--dsw-alias-bg-layer-1:#232324;--dsw-alias-bg-layer-2:#2c2c2e;--dsw-alias-bg-overlay:#61666b;--dsw-alias-label-primary:#f9fafb;--dsw-alias-label-secondary:#cfd3d6;--dsw-alias-border-l1:#ffffff0f;--dsw-alias-border-l2:#ffffff1f;--dsw-alias-border-l3:#ffffff24;--dsw-alias-border-l4:#ffffff14;--dsw-alias-brand-primary:#f9fafb;--dsw-alias-state-success-primary:#22c55e;--dsw-alias-state-idle-primary:#545557;--dsw-alias-state-error-primary:#f25a5a;--dsw-alias-state-warn-primary:#f59e0b;--dsw-specific-sidebar-fill:#1b1b1c;--dsw-elevation-stroke-color:var(--dsw-alias-border-l3)}}
*{box-sizing:border-box;--dsw-elevation-stroke:0 0 0 0.5px var(--dsw-elevation-stroke-color);--dsw-elevation-panel:var(--dsw-elevation-stroke),0 3px 8px 0 rgba(0,0,0,.03),0 0 16px 0 rgba(0,0,0,.02);--dsw-elevation-prominent:var(--dsw-elevation-stroke),0 3px 8px 0 rgba(0,0,0,.04),0 0 20px 0 rgba(0,0,0,.05);--dsw-elevation-soft:var(--dsw-elevation-stroke),0 4px 16px 0 rgba(0,0,0,.03),0 0 24px 0 rgba(0,0,0,.03)}
@supports (corner-shape: superellipse(1.5)){:root{--dsw-corner-shape:superellipse(1.5);--dsw-corner-radius-scale:1.3889}*,*::before,*::after{corner-shape:var(--dsw-corner-shape)}}
body{margin:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:system-ui,'Microsoft YaHei',sans-serif}header.fixture{display:flex;justify-content:space-between;align-items:center;padding:16px 24px;border-bottom:0.5px solid var(--dsw-alias-border-l1);font-size:13px}#page{padding:12px 0}button,input,select,textarea{font-family:inherit}
</style><header class="fixture"><span>设置 / 插件管理</span><div id="chip"></div></header><main id="page"></main>
<script src="/app.js"></script><script src="/client.js"></script><script>mountPlugin()</script></html>`;
// Match DSH 0.2.0-rc.2 PluginManagerPage RowDetail's column-flex nesting.
// In particular .detailSections is a column flex parent; a content-contained
// child with auto margins and no explicit width collapses here, not in a block.
function rowHtml() {
  const metadata = JSON.parse(readFileSync(join(import.meta.dirname, '../plugins/dsh-multi-key/locale/zh.json'), 'utf8'));
  const manifest = JSON.parse(readFileSync(join(import.meta.dirname, '../plugins/dsh-multi-key/package.json'), 'utf8'));
  const title = metadata.meta?.title ?? manifest.name;
  const description = metadata.meta?.description ?? manifest.description;
  const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return html.replace('<main id="page"></main>', `<main class="fixture-host-page"><div class="fixture-host-detail" data-plugin-row-detail="dsh-multi-key#dsh-multi-key">
    <div class="fixture-host-detailTop">‹ ${escape(title)}</div>
    <div class="fixture-host-detailMain"><h1>${escape(title)}</h1><code>dsh-multi-key</code><p>${escape(description)}</p></div>
    <div class="fixture-host-detailSections" data-plugin-config><div id="page"></div></div>
    <div id="slot-summary" data-slot-summary></div>
  </div></main>`).replace('</style>', `
    .fixture-host-page{box-sizing:border-box;height:100%;display:flex;flex-direction:column;align-items:center;gap:32px;padding:0 clamp(24px,4vw,48px) 48px;overflow:auto}
    .fixture-host-page>*{width:100%;max-width:960px}
    .fixture-host-detail{display:flex;flex-direction:column}
    .fixture-host-detailTop{display:flex;flex-direction:column;padding-top:28px}
    .fixture-host-detailMain{display:flex;flex-direction:column;gap:8px;min-width:0;margin-top:20px}
    .fixture-host-detailMain h1{margin:0;font-size:20px}.fixture-host-detailMain p{margin:0;font-size:14px;line-height:22px}
    .fixture-host-detailSections{display:flex;flex-direction:column;gap:32px;margin-top:32px}
    .fixture-host-detailSections #page{display:contents}
  </style>`);
}
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/fixture/reset') {
    for (const field of Object.keys(raw)) delete raw[field]; Object.assign(raw, JSON.parse(initialRaw));
    values.clear(); values.set('KEY_A', 'fixture-only-not-real-111111'); values.set('KEY_B', 'fixture-only-not-real-222222');
    tails.clear(); for (const [ref, value] of values) tails.set(ref, keyTail(value, 6));
     states.clear(); probes.length = 0; revision = 1; report = null; conflict = false; stateUnavailable = false; flight = 0; sessionModel = null;
    failProbeRef = '';
    res.end('ok'); return;
  }
  if (path === '/fixture/failProbe') {
    failProbeRef = new URL(req.url, 'http://localhost').searchParams.get('ref') || '';
    res.end(failProbeRef || 'cleared'); return;
  }
  if (path === '/fixture/conflict') { conflict = true; res.end('ok'); return; }
  if (path === '/fixture/flight') { flight = Number(new URL(req.url, 'http://localhost').searchParams.get('count') || 0); statusListeners.forEach(fn => fn()); res.end('ok'); return; }
  if (path === '/fixture/used') { store.pool('main').lastUsedRef='KEY_A'; res.end('ok'); return; }
  if (path === '/fixture/sessionModel') {
    const url = new URL(req.url, 'http://localhost');
    const provider = url.searchParams.get('provider') || '';
    sessionModel = provider === '' ? null : { provider, model: url.searchParams.get('model') || '' };
    statusListeners.forEach(fn => fn());
    res.end('ok'); return;
  }
  if (path === '/fixture/report') {
    const now=Date.now();
    recordProbe(store.pool('main'),'KEY_A',{outcome:'quota',latencyMs:1100},now,runtime().config.retry);
    recordProbe(store.pool('main'),'KEY_B',{outcome:'ok',latencyMs:1500},now,runtime().config.retry);
    const entries=['quota','ok','auth','unreachable','rate-limit','error'].map((outcome,index)=>({
      ref:index===0?'KEY_A':index===1?'KEY_B':`TEST_${index}`,name:`测试 ${index+1}`,outcome,latencyMs:1100+index*400,testedAt:now-6000+index*1000}));
    report={at:now,pools:[summarizePoll('main',runtime().config.pools.main,entries,now-8000)]};
    res.end('ok');return;
  }
  if (path === '/fixture/unavailable') { stateUnavailable = !stateUnavailable; res.end('ok'); return; }
  if (path === '/fixture/inspect') {
    const { config } = runtime();
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ raw, revision, refs: [...values.keys()], probes,
      nextRef: config.pools.main ? selectKey(config.pools.main, newPoolState(), config.retry, Date.now())?.ref : null })); return;
  }
  if (stateUnavailable && path.endsWith('/state')) { res.writeHead(404); res.end('not found'); return; }
  const route = routes.find(row => row.path === path);
  if (route) { try { await route.handler(req, res); } catch (error) { res.writeHead(500); res.end(JSON.stringify({ error: { message: error.message } })); } return; }
  res.setHeader('content-type', path.endsWith('.js') ? 'text/javascript' : 'text/html;charset=utf-8');
  res.end(path === '/app.js' ? bundle.outputFiles[0].text : path === '/client.js' ? readFileSync(join(import.meta.dirname, '../plugins/dsh-multi-key/client.js'))
    : new URL(req.url, 'http://localhost').searchParams.get('surface') === 'row' ? rowHtml() : html);
});
const port = Number(process.argv[2] ?? 19401);
server.listen(port, '127.0.0.1', () => console.log(`isolated UI fixture ready on http://127.0.0.1:${port}`));
