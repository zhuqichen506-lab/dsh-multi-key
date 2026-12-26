// tools/render-check.mjs — render the client bundle's panel with a stub React
// and assert on the element tree it produces.
//
// Why: the panel is the part offline unit tests cannot reach, and it has already
// shipped three times with UI defects the other checks happily passed — an
// undeclared slot (no settings page at all), then a read-only list with no way
// to create a pool, then key rows with no editor. Layout cannot be checked here;
// content and structure can.
//
// The one non-obvious step: the plugin wraps every seat in an error-boundary
// *class* component, so a tree walk stops at the boundary unless class
// components are expanded by calling their `render`. That is what `expand` does,
// and it is why an earlier version of this harness reported every tree as empty.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const pluginRoot = join(import.meta.dirname, '..', 'plugins', 'dsh-multi-key');

/** Read the client bundle and hand back its registered factory. */
const injectedStyles = [];
function loadRegistration() {
  const registrations = [];
  const windowStub = { __ModuleLoader__: { load: (registration) => registrations.push(registration) } };
  const documentStub = {
    head: { appendChild(node) { injectedStyles.push(node); } },
    createElement: () => ({ setAttribute() {}, remove() {}, textContent: '' }),
    addEventListener() {},
    removeEventListener() {},
    hidden: false,
  };
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', 'navigator', 'console', 'globalThis',
    readFileSync(join(pluginRoot, 'client.js'), 'utf8'))(
    windowStub, documentStub, { languages: ['zh-CN'] }, console, globalThis,
  );
  assert.equal(registrations.length, 1, 'the bundle must register exactly one module');
  return registrations[0];
}

/**
 * A stub React whose hooks read from a pre-seeded store.
 *
 * `useState` returns the seeded value when one exists, so a single call renders
 * the populated view; the setter writes back into the same cell, so a handler a
 * test invokes is observable on the next call.
 */
function makeStubReact(seed = {}) {
  // Copy the seed: mutating the caller's literal leaks one harness's cells into
  // the next, which produced a nonsense assertion here (a name field reading the
  // whole page snapshot).
  const cells = { ...seed };
  let cursor = 0;
  return {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity) };
    },
    useState(initial) {
      const key = `s${cursor}`;
      cursor += 1;
      if (!(key in cells)) cells[key] = typeof initial === 'function' ? initial() : initial;
      return [cells[key], (next) => { cells[key] = typeof next === 'function' ? next(cells[key]) : next; }];
    },
    useEffect() {},
    useRef(initial) { return { current: initial }; },
    useCallback(fn) { return fn; },
    useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot(); },
    Component: class Component {
      constructor(props) { this.props = props; this.state = {}; }
      setState(next) { this.state = { ...this.state, ...next }; }
      render() { return this.props?.children; }
    },
  };
}

// ------------------------------------------------------------ tree utilities

/**
 * Expand class components into their rendered children.
 *
 * Function components are left in place: a test asserts on the tree the plugin
 * builds, and expanding every function component would need a real renderer.
 * The plugin's error boundary is a class, so this is what opens it.
 *
 * Two traps, both of which made an earlier version of this walk report every
 * tree as empty:
 *   * `Component.render` in the stub returns `props.children`, which is an
 *     **array**; the result must be walked as a list, not as one element.
 *   * flattening the result with `[{ ...node, children }]` silently drops
 *     `type` when it is a Symbol (`Fragment`), so the node must be wrapped in a
 *     `children` array instead of spread.
 *
 * @param {unknown} node - element, array, or plain value.
 * @param {number} [depth] - recursion guard.
 * @returns {unknown} the expanded tree.
 */
function expand(node, depth = 0) {
  if (depth > 60 || node === null || node === undefined || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map((child) => expand(child, depth + 1));
  if (typeof node.type === 'function') {
    const isClass = node.type.prototype && typeof node.type.prototype.render === 'function';
    if (isClass) {
      const instance = new node.type(node.props ?? {});
      instance.props = { ...(node.props ?? {}), children: node.children };
      return expand(instance.render(), depth + 1);
    }
    // A function component: call it, the way the renderer would. Without this
    // the walk stops at the plugin's own `Panel` and finds nothing.
    return expand(node.type({ ...(node.props ?? {}), children: node.children }), depth + 1);
  }
  if (!('type' in node)) return node;
  return {
    type: node.type,
    props: node.props,
    children: expand(node.children, depth + 1),
  };
}

function texts(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out;
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out; }
  if (Array.isArray(node)) { for (const child of node) texts(child, out); return out; }
  if (typeof node === 'object' && 'type' in node) texts(node.children, out);
  return out;
}

function find(node, predicate) {
  if (!node || typeof node !== 'object') return undefined;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = find(child, predicate);
      if (hit) return hit;
    }
    return undefined;
  }
  if (node.type !== undefined && predicate(node)) return node;
  return find(node.children, predicate);
}

function findAll(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const child of node) findAll(child, predicate, out); return out; }
  if (node.type !== undefined && predicate(node)) out.push(node);
  findAll(node.children, predicate, out);
  return out;
}

// -------------------------------------------------------------------- fixture

const KEY_1 = {
  ref: 'DSH_MK_HAJIMI_1', name: '主账号', priority: 10, enabled: true, tail: 'ab12cd',
  maxConcurrency: 3, parallel: true, inFlight: 1, inFlightTotal: 1,
  credential: { configured: true, writable: true }, status: 'healthy', reason: '',
  failCount: 0, successCount: 12, callsSinceSwitch: 2, lastErrorAt: 0,
  lastUsedAt: 1700000000000, lastProbeAt: 0, lastProbeResult: '', lastProbeMs: 0,
  bucket: 'usable', inUse: true, available: true, availableAt: 0, cooldownMs: 0,
  manual: null, manualUntil: 0,
};
const KEY_2 = {
  ref: 'DSH_MK_HAJIMI_2', name: '备用', priority: 20, enabled: false, tail: 'zz99yy',
  maxConcurrency: 0, parallel: false, inFlight: 0, inFlightTotal: 0,
  credential: { configured: true, writable: true }, status: 'exhausted', reason: 'QUOTA',
  failCount: 2, successCount: 0, callsSinceSwitch: 0, lastErrorAt: 1700000000000,
  lastUsedAt: 1700000000000, lastProbeAt: 0, lastProbeResult: 'quota', lastProbeMs: 610,
  bucket: 'exhausted', inUse: false, available: false,
  availableAt: Date.now() + 600000, cooldownMs: 600000, manual: 'exhausted', manualUntil: 0,
};

const POOL = {
  id: 'hajimi', provider: 'hajimi', enabled: true, strategy: 'priority',
  parallel: { enabled: true, strategy: 'fill', waitMs: 30000 },
  total: 2, available: 1, exhausted: 1, unreachable: 0, auth: 0, cooling: 0, disabled: 1,
  inUseRef: 'DSH_MK_HAJIMI_1', lastReason: 'QUOTA', lastSwitchAt: Date.now() - 4000,
  switches: 1, transfers: 0, keys: [KEY_1, KEY_2],
};

const STATE = {
  namespace: 'dsh-multi-key', secretBackend: 'credentials', revealEnabled: false,
  tailChars: 6, revision: 21, writable: true,
  fallbackModel: { enabled: true, provider: 'deepseek-account', model: 'deepseek-flash' },
  providers: [
    { id: 'hajimi', name: '哈基米', models: [{ id: 'gemini-3.8-flash', name: 'gemini-3.8-flash' }] },
    { id: 'deepseek-account', name: 'DeepSeek', models: [{ id: 'deepseek-flash', name: 'deepseek-flash' }] },
  ],
  retry: {
    cooldownMs: 60000, cooldownMaxMs: 600000, quotaCooldownMs: 1800000,
    requeueAfterCooldown: true, maxSwitchesPerStep: 0, switchEveryCalls: 5,
  },
  pools: [POOL], poll: null, lastError: '',
};

const STATUS = {
  version: 1, active: true, configured: true, usable: 1, exhausted: 1, unreachable: 0,
  inUse: { pool: 'hajimi', provider: 'hajimi', ref: 'DSH_MK_HAJIMI_1', tail: 'ab12cd' },
  fallback: { enabled: true, provider: 'deepseek-account', model: 'deepseek-flash' },
  secretBackend: 'credentials',
  pools: [{ id: 'hajimi', provider: 'hajimi', total: 2, available: 1, exhausted: 1, unreachable: 0, inUseRef: 'DSH_MK_HAJIMI_1' }],
  lastError: '',
};

/**
 * Activate the plugin with a stubbed context and fetch, and return its seats.
 *
 * Seeding the hook cells is what makes one component call render the populated
 * page: `Panel` reads its model from a route through `useState`, and the stub's
 * `useEffect` does not run the fetch.
 */
function activate({ state = STATE, seed = {} } = {}) {
  // `s0`..`s4` belong to `Panel` (model, error, busy, revealed, poll). The
  // Seed the panel's loaded state; independent key editors are always visible.
  const React = makeStubReact({ s0: state, s1: '', s2: '', s3: null, s4: null, ...seed });
  const plugin = loadRegistration().factory((request) => {
    if (request === 'react') return React;
    throw new Error(`unexpected require(${request})`);
  });

  const seats = [];
  const errors = [];
  const realFetch = globalThis.fetch;
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  const realError = console.error;
  globalThis.fetch = async (url) => {
    const body = String(url).endsWith('/status') ? STATUS : state;
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
  globalThis.setInterval = () => ({ unref() {} });
  globalThis.clearInterval = () => {};
  console.error = (...args) => errors.push(args.map(String).join(' '));
  let thrown = null;
  try {
    plugin.apply({
      slots: {
        inject(owner, factory) { seats.push({ owner, registration: factory() }); return () => {}; },
        register(options, component) { seats.push({ options, component }); return () => {}; },
      },
      locale: { register: () => () => {}, getSnapshot: () => ({ active: 'zh-CN' }) },
      effect: (callback) => { callback(); return () => {}; },
    });
  } catch (error) {
    thrown = error;
  } finally {
    console.error = realError;
    globalThis.fetch = realFetch;
    globalThis.setInterval = realSetInterval;
    globalThis.clearInterval = realClearInterval;
  }
  if (thrown) throw thrown;
  return { seats, errors };
}

/** Render one seat and hand back its expanded tree. */
function renderSeat(slot, options) {
  const { seats, errors } = activate(options);
  const seat = seats.find((entry) => entry.options?.name === slot);
  assert.ok(seat, `no seat was registered for "${slot}"`);
  assert.equal(typeof seat.component, 'function', `the ${slot} seat registered no component`);
  let tree;
  try {
    tree = expand(seat.component({}));
  } catch (error) {
    throw new Error(`rendering ${slot} threw: ${error.message}`);
  }
  if (errors.length > 0) throw new Error(`activation reported: ${errors.join(' | ')}`);
  return { tree, strings: texts(tree).join(' \u0001 ') };
}

// -------------------------------------------------------------------- checks

let checks = 0;
let failures = 0;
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

/**
 * Activate the plugin and also hand back the debug seam it publishes.
 *
 * The bundle exports nothing — `apply` is its only entry point — so the
 * components are reached through `globalThis.__dshMultiKeyClientInternals`,
 * which the bundle sets for exactly this purpose.
 */
function activateWithInternals(options) {
  const { seats, React } = activate(options);
  const internals = globalThis.__dshMultiKeyClientInternals;
  assert.ok(internals, 'the bundle must publish its client internals for tests');
  for (const name of ['Panel', 'PoolCard', 'KeyCard', 'PolicySection', 'FallbackSection', 'AddPool', 'parseKeyBlock', 'translate']) {
    assert.equal(typeof internals[name], 'function', `the debug seam must expose ${name}`);
  }
  // A sanity check on the paste parser, which the create form depends on.
  const parsed = internals.parseKeyBlock('主账号 = sk-aaa\nsk-bbb\n# comment\n', 'hajimi');
  assert.equal(parsed.length, 2, 'the paste parser must skip blanks and comments');
  assert.deepEqual(parsed.map((row) => row.ref), ['DSH_MK_HAJIMI_1', 'DSH_MK_HAJIMI_2']);
  assert.equal(parsed[0].name, '主账号');
  assert.equal(parsed[0].value, 'sk-aaa');
  assert.equal(parsed[1].value, 'sk-bbb');
  return { seats, React, internals };
}

/** Render the page's always-visible independent editors, without hook-index seeds. */
function renderPageWithEditorsOpen(options = {}) {
   return renderSeat('settings.section', options);
}

console.log('\n# panel render');

if (process.env.DSH_MK_DIAG === '1') {
  const { seats } = activate();
  console.log(`  [diag] seats: ${seats.map((entry) => entry.options?.name ?? `owner:${entry.owner}`).join(', ')}`);
  const page = seats.find((entry) => entry.options?.name === 'settings.section');
  const raw = page.component({});
  console.log(`  [diag] raw type: ${typeof raw?.type}, children: ${raw?.children?.length}`);
  const expanded = expand(raw);
  console.log(`  [diag] expanded type: ${typeof expanded?.type}, children: ${expanded?.children?.length}`);
  console.log(`  [diag] expanded: ${JSON.stringify(expanded)?.slice(0, 700)}`);
}

check('the injected stylesheet is complete, not truncated mid-rule', () => {
  // A stray backtick inside the CSS template literal ends the string early and
  // silently drops every rule after it; the page then renders unstyled or the
  // bundle throws at load. This asserts what actually reached the document.
  activate();
  const css = injectedStyles.at(-1)?.textContent ?? '';
  assert.ok(css.length > 5000, `the stylesheet looks truncated: ${css.length} characters`);
  for (const marker of ['.dsh-mk-body{', '.dsh-mk-key-row{', '.dsh-mk-policy-row{',
    '.dsh-mk-pop-row.dsh-mk-pop-totals{', '.dsh-mk-switch{', '.dsh-mk-chip{',
    'corner-shape:round', '@media (hover: hover)', '--dsw-elevation-panel', '--dsw-elevation-prominent']) {
    assert.ok(css.includes(marker), `the stylesheet must keep ${marker}`);
  }
  assert.doesNotMatch(css, /data-ds-dark-theme|data-ds-theme-source|data-conversation-composer-overlay/);
});

check('the settings page renders at all', () => {
  const { strings } = renderSeat('settings.section');
  assert.ok(strings.trim().length > 0, 'the page must not render empty');
  // The page is rendered inside Settings, which owns the visible title, so the
  // proof it rendered is its own content rather than the plugin name.
  assert.match(strings, /新建密钥池|Add a key pool/, 'the page must carry its create form');
  assert.match(strings, /轮询策略|Rotation policy/, 'the page must carry its policy section');
});
check('functional page owns status, session-count and activity explanations', () => {
  const { tree } = renderSeat('settings.section');
  const guide = find(tree, (node) => node.props?.['data-section'] === 'statusGuide');
  assert.ok(guide, 'status explanations need a discoverable functional-page section');
  assert.equal(findAll(guide, (node) => node.type === 'p').length, 3);
  const copy = texts(guide).join(' ');
  assert.match(copy, /不代表已通过连接测试|does not mean connectivity/);
  assert.match(copy, /首次接管|first use/);
  assert.match(copy, /淡绿色背景与边框|Pale green background/);
});

check('every key gets its own card with name, suffix and bucket', () => {
  const { tree, strings } = renderSeat('settings.section');
  const cards = findAll(tree, (node) => node.props?.['data-keyref'] !== undefined);
  assert.equal(cards.length, 2, `expected one card per key, found ${cards.length}`);
  assert.match(strings, /主账号/, 'the user-given name must be shown');
  const field = find(tree, node => node.props?.['data-field'] === 'key');
  assert.match(field.props.placeholder, /\*\*\*\*ab12cd/, 'stored suffix belongs in the empty input hint');
  const buckets = cards.map((card) => find(card, (node) => node.props?.['data-bucket'] !== undefined)?.props?.['data-bucket']);
  assert.deepEqual(buckets.sort(), ['exhausted', 'usable'], 'every bucket must reach the DOM');
});

check('an opened key card owns its own editor fields', () => {
  // Every row exposes fields immediately; no expand click is required.
  const { tree } = renderPageWithEditorsOpen();
  const cards = findAll(tree, (node) => node.props?.['data-keyref'] !== undefined);
  assert.equal(cards.length, 2, 'both cards must survive the open state');
  for (const card of cards) {
    const ref = card.props['data-keyref'];
    for (const field of ['key']) {
      assert.ok(find(card, (node) => node.type === 'input' && node.props?.['data-field'] === field),
        `${ref} needs a ${field} field`);
    }
    for (const action of ['save', 'test', 'reveal', 'remove', 'toggle']) {
      assert.ok(find(card, (node) => node.props?.['data-action'] === action),
        `${ref} needs a ${action} control`);
    }
  }
});

check('each key editor and its drag handle are visible without expanding', () => {
  const { tree } = renderSeat('settings.section');
  assert.equal(findAll(tree, (node) => node.props?.['data-field'] === 'name').length, 0,
    'named keys use double-click rename instead of a permanent input');
  assert.equal(findAll(tree, (node) => node.props?.className === 'dsh-mk-key-name' && typeof node.props.onDoubleClick === 'function').length, 2);
  assert.equal(findAll(tree, (node) => node.props?.['data-action'] === 'drag' && typeof node.props.onPointerDown === 'function').length, 2);
  assert.equal(findAll(tree, (node) => node.props?.['data-action'] === 'toggle').length, 2,
    'the pause control must stay visible');
  assert.match(texts(tree).join(' '), /主账号/);
});

check('each key has its own pause control', () => {
  const { tree } = renderSeat('settings.section');
  const toggles = findAll(tree, (node) => node.props?.['data-action'] === 'toggle');
  assert.equal(toggles.length, 2, 'the pause control must be per key, not shared');
  const paused = toggles.find((node) => node.props['data-paused'] === 'true');
  assert.ok(paused, 'the disabled key must read as paused');
  // Row actions are icon-only, so the affordance is named for screen readers.
  assert.match(paused.props['aria-label'] ?? '', /启用|Resume/, 'a paused key must offer to resume');
  const running = toggles.find((node) => node.props['data-paused'] === 'false');
  assert.match(running.props['aria-label'] ?? '', /暂停|Pause/, 'an enabled key must offer to pause');
});
check('eye has an accessible label and one status slot; priority is in the footer', () => {
  const {tree}=renderSeat('settings.section');
  for(const card of findAll(tree,node=>node.props?.['data-keyref']!==undefined)) {
    const eye=find(card,node=>node.props?.['data-action']==='reveal');
    assert.ok(eye.props['aria-label']);
    assert.ok(find(eye,node=>node.type==='svg'));
    assert.equal(findAll(card,node=>node.props?.className==='dsh-mk-key-status').length,1);
    const footer=find(card,node=>String(node.props?.className ?? '').split(/\s+/).includes('dsh-mk-key-row'));
    assert.ok(footer,'each key needs its table row');
    assert.ok(find(footer,node=>String(node.props?.className ?? '').split(/\s+/).includes('dsh-mk-key-priority')),
      'the priority must stay on the key row');
  }
});

check('a newer pool result displaces an older single-test failure on the same row', () => {
  // The row shows the newest of two sources: the single-key test this panel
  // remembers and the state a whole-pool run writes. Preferring the local copy
  // unconditionally pinned a failed single test to its row after a later pool
  // run had proved the key healthy — the bug this check exists for.
  const { internals } = activateWithInternals();
  const now = Date.now();
  const renderRow = (item, testResult) => {
    const tree = expand(internals.KeyCard({
      pool: { ...POOL, keys: [item] }, item, t: internals.translate('zh-CN'), busy: '',
      onTest() {}, onReveal() {}, onChange() {}, onRemove() {}, onSubmit() {},
      index: 0, total: 1, onMove() {}, dropTarget: false, dragging: false, grabbed: false,
      onPointerDown() {}, revealed: undefined, revealEnabled: false,
      cooldownMinutes: 30, transientMinutes: 1, quotaDailyAt: '', cooldownDailyAt: '',
      testResult,
    }));
    const chip = find(tree, (node) => String(node.props?.className ?? '').includes('dsh-mk-test-result'));
    return { chip, text: texts(chip).join(''), all: texts(tree).join(' ') };
  };
  const healthy = {
    ...KEY_1, ref: 'DSH_MK_ORDER', lastProbeResult: 'ok', lastProbeAt: now, lastProbeMs: 900,
    bucket: 'usable', inUse: false,
  };
  const staleLocal = { outcome: 'error', latencyMs: 15000, testedAt: now - 60000, message: 'probe timed out' };

  const storedWins = renderRow(healthy, staleLocal);
  assert.ok(storedWins.chip, 'the row must render a test-result chip');
  assert.match(storedWins.text, /测试通过|Passed/, `the newer stored result must win: ${storedWins.text}`);
  assert.doesNotMatch(storedWins.all, /timed out/, 'the stale failure message must not survive');

  const localWins = renderRow({ ...healthy, lastProbeAt: now - 60000 }, { ...staleLocal, testedAt: now });
  assert.match(localWins.text, /未能确认|Inconclusive/, `the newer local result must win: ${localWins.text}`);
  assert.match(localWins.all, /timed out/, 'a fresh failure keeps its explanation');
});

check('an opened key card offers test, reveal, remove and a status assertion', () => {
  // Manual assertions fold under details, while test/reveal/remove stay visible.
  const { tree } = renderPageWithEditorsOpen();
  const cards = findAll(tree, (node) => node.props?.['data-keyref'] !== undefined);
  for (const card of cards) {
    const ref = card.props['data-keyref'];
    for (const action of ['test', 'reveal', 'remove']) {
      assert.ok(find(card, (node) => node.props?.['data-action'] === action),
        `${ref} needs a ${action} control`);
    }
    // The two status buttons swap by bucket: a healthy key offers to be marked
    // bad, an already-bad key offers to be cleared. Asserting "both are always
    // present" would be wrong, and asserting only "some button exists" would
    // miss a card that got the pair backwards.
    const bucket = find(card, (node) => node.props?.['data-bucket'] !== undefined)?.props?.['data-bucket'];
    const actions = findAll(card, (node) => typeof node.props?.['data-action'] === 'string')
      .map((node) => node.props['data-action']);
    if (bucket === 'usable') {
      assert.ok(actions.includes('markUnreachable') && actions.includes('markExhausted'),
        `${ref} is usable, so it must offer both assertions (saw ${actions.join(',')})`);
      assert.equal(actions.includes('clear'), false, `${ref} has nothing to clear`);
    } else {
      assert.ok(actions.includes('clear'),
        `${ref} is ${bucket}, so its assertion must be clearable (saw ${actions.join(',')})`);
    }
  }
});

check('the rotation policy controls are present and carry the live values', () => {
  const { tree } = renderSeat('settings.section');
  const section = find(tree, (node) => node.props?.['data-section'] === 'policy');
  assert.ok(section, 'the panel must expose the rotation policy');
  for (const field of ['cooldownMs', 'quotaCooldownMs', 'cooldownMaxMs', 'switchEveryCalls', 'maxSwitchesPerStep', 'requeueAfterCooldown', 'modelBound', 'cooldownDailyAtMode', 'quotaDailyAtMode']) {
    assert.ok(find(section, (node) => node.props?.['data-field'] === field), `missing the ${field} control`);
  }
  const switchField = find(section, (node) => node.props?.['data-field'] === 'switchEveryCalls');
  assert.equal(switchField.props.value, '5', 'the live value must be shown, not a default');
  const quota = find(section, (node) => node.props?.['data-field'] === 'quotaCooldownMs');
  assert.equal(quota.props.value, '30', 'milliseconds must display as minutes');
  assert.equal(find(section,node=>node.props?.['data-field']==='quotaDailyAt'),undefined,'duration mode must not show a time input');
});

check('the fallback section shows the current choice and can change it', () => {
  const { tree, strings } = renderSeat('settings.section');
  const section = find(tree, (node) => node.props?.['data-section'] === 'fallback');
  assert.ok(section, 'the panel must offer a fallback section');
  const provider = find(section, (node) => node.type === 'select' && node.props?.['data-field'] === 'fallbackProvider');
  const model = find(section, (node) => node.type === 'select' && node.props?.['data-field'] === 'fallbackModel');
  assert.ok(provider, 'the fallback provider must be selectable');
  assert.ok(model, 'the fallback model must be selectable');
  assert.equal(provider.props.value, 'deepseek-account');
  assert.equal(model.props.value, 'deepseek-flash');
  assert.match(strings, /deepseek-account\/deepseek-flash/, 'the active fallback must be summarised');
});

check('the create-pool form is present', () => {
  const { tree } = renderSeat('settings.section');
  const section = find(tree, (node) => node.props?.['data-section'] === 'addPool');
  assert.ok(section, 'the panel must offer a way to add a pool');
  assert.ok(find(section, (node) => node.type === 'input' && node.props['data-field'] === 'draftKey'), 'each new key needs its own password input');
  assert.equal(findAll(section, (node) => node.type === 'textarea').length, 0, 'no shared paste box');
  assert.ok(find(section, (node) => node.type === 'select'), 'a provider must be selectable');
});

check('the empty state still renders the create form', () => {
  const { tree, strings } = renderSeat('settings.section', { state: { ...STATE, pools: [] } });
  assert.ok(find(tree, (node) => node.props?.['data-section'] === 'addPool'),
    'with no pools the user must still be able to create one');
  assert.match(strings, /还没有配置|No key pool/, 'the empty state must say so');
  assert.equal(findAll(tree, (node) => node.props?.['data-keyref'] !== undefined).length, 0);
});

check('the picker offers an all-pools scope plus every pool, and the scope decides the page', () => {
  const two = { ...STATE, pools: [POOL, { ...POOL, id: 'second', provider: 'deepseek-account', keys: [KEY_1] }] };
  const { tree } = renderSeat('settings.section', { state: two });
  const tabs = findAll(tree, (node) => node.props?.['data-pool-tab'] !== undefined);
  assert.equal(tabs.length, 3, 'every pool plus the all-pools scope is named in the picker');
  assert.equal(tabs[0].props['data-pool-tab'], '*', 'the all-pools scope leads the picker');
  assert.equal(tabs[0].props['aria-selected'], 'true', 'the all-pools scope is the default');
  assert.equal(tabs[1].props['aria-selected'], 'false');
  assert.ok(find(tree, (node) => node.props?.['data-action'] === 'newPool'), 'the picker offers to add a pool');
  const cards = findAll(tree, (node) => node.props?.['data-pool'] !== undefined);
  assert.deepEqual(cards.map((card) => card.props['data-pool']), ['hajimi', 'second'],
    'under the all-pools scope every pool is on the page');
});

check('the open pool starts with its switch and test, and owns its rotation policy', () => {
  // s8 is Panel's scope selection; seeded, the picker is already on a pool.
  const { tree } = renderSeat('settings.section', { seed: { s8: 'hajimi' } });
  const card = find(tree, (node) => node.props?.['data-pool'] === 'hajimi');
  assert.ok(card, 'the pool card must render');
  const head = find(card, (node) => node.props?.className === 'dsh-mk-card-head');
  assert.ok(head, 'the pool needs a header row');
  assert.ok(find(head, (node) => node.props?.['data-field'] === 'poolEnabled'), 'the pool switch opens the page');
  assert.ok(find(head, (node) => node.props?.['data-action'] === 'testPool'), 'the pool test opens the page');
  const policy = find(tree, (node) => node.props?.['data-section'] === 'poolPolicy');
  assert.ok(policy, 'each pool owns a rotation policy block, on the settings page for its scope');
  assert.ok(find(policy, (node) => node.props?.['data-field'] === 'poolStrategy'), 'the selection order is per pool');
  assert.ok(find(card, (node) => node.props?.['data-field'] === 'probeModel'), 'the test model stays beside pool testing');
  assert.ok(find(policy, (node) => node.props?.['data-field'] === 'pool_modelBound'), 'model isolation is a per-pool override');
  for (const field of ['switchEveryCalls', 'maxSwitchesPerStep', 'cooldownMaxMs']) {
    const input = find(policy, (node) => node.props?.['data-field'] === `pool_${field}`);
    assert.ok(input, `missing the ${field} override input`);
    assert.match(String(input.props.placeholder ?? ''), /跟随全局|Inherit global/,
      'an empty field must show the global value it inherits');
  }
  for (const [dailyField, msField] of [['cooldownDailyAt', 'cooldownMs'], ['quotaDailyAt', 'quotaCooldownMs']]) {
    assert.ok(find(policy, (node) => node.props?.['data-field'] === `${dailyField}Mode`), `missing the ${dailyField} mode select`);
    assert.ok(find(policy, (node) => node.props?.['data-field'] === `pool_${msField}`), `missing the ${msField} override input`);
  }
  assert.ok(find(policy, (node) => node.props?.['data-field'] === 'pool_requeueAfterCooldown'),
    'the re-admission switch is per pool too');
  assert.ok(find(policy, (node) => node.props?.['data-action'] === 'savePoolRetry'));
});

check('every key exposes a concurrency cap and participation switch', () => {
  const { tree } = renderSeat('settings.section');
  const cards = findAll(tree, (node) => node.props?.['data-keyref'] !== undefined);
  assert.equal(cards.length, 2);
  for (const card of cards) {
    assert.ok(find(card, (node) => node.type === 'input' && node.props?.['data-field'] === 'maxConcurrency'),
      `${card.props['data-keyref']} needs a max-concurrency input`);
    assert.ok(find(card, (node) => node.props?.['data-field'] === 'parallelKey'),
      `${card.props['data-keyref']} needs a parallel participation switch`);
  }
  const first = cards.find((card) => card.props['data-keyref'] === 'DSH_MK_HAJIMI_1');
  assert.equal(find(first, (node) => node.props?.['data-field'] === 'maxConcurrency').props.value, '3');
  assert.equal(find(first, (node) => node.props?.['data-field'] === 'parallelKey').props.checked, true);
  assert.equal(find(first, (node) => node.props?.['data-field'] === 'inFlightUsage').props['data-full'], 'false');
  const second = cards.find((card) => card.props['data-keyref'] === 'DSH_MK_HAJIMI_2');
  assert.equal(find(second, (node) => node.props?.['data-field'] === 'parallelKey').props.checked, false);
  assert.equal(find(second, (node) => node.props?.['data-field'] === 'inFlightUsage'), undefined,
    'an unlimited idle key does not need a usage chip');
});

check('each pool owns its concurrent dispatch policy', () => {
  const { tree, strings } = renderSeat('settings.section', { seed: { s8: 'hajimi' } });
  const section = find(tree, (node) => node.props?.['data-section'] === 'poolParallel');
  assert.ok(section, 'the pool settings page must expose concurrent dispatch');
  assert.equal(find(section, (node) => node.props?.['data-field'] === 'poolParallelEnabled').props.checked, true);
  const strategy = find(section, (node) => node.type === 'select' && node.props?.['data-field'] === 'poolParallelStrategy');
  assert.equal(strategy.props.value, 'fill');
  assert.deepEqual(findAll(strategy, (node) => node.type === 'option').map((node) => node.props.value), ['fill', 'balance']);
  assert.equal(find(section, (node) => node.props?.['data-field'] === 'poolParallelWaitMs').props.value, '30');
  assert.ok(find(section, (node) => node.props?.['data-action'] === 'savePoolParallel'));
  assert.match(strings, /参与并发的密钥/);
});

check('the chip renders a dot and a usable count before any response', () => {
  const { tree, strings } = renderSeat('conversation.session.header.utilities');
  assert.ok(find(tree, (node) => node.props?.className === 'dsh-mk-dot'), 'the chip needs a status dot');
  assert.match(strings, /多密钥|Multi-key/, 'the chip needs a label');
});

check('status popover marks window drag exclusion and prefers settingsNavigation service', () => {
  const { internals } = activateWithInternals();
  const opened = [];
  let closed = false;
  const ctx = {
    locale: { getSnapshot: () => ({ active: 'zh-CN' }) },
    get: (name) => (name === 'settingsNavigation' ? { open: (target) => opened.push(target) } : undefined),
    slots: { entries: () => [] },
  };
  const store = {
    getSnapshot: () => ({ active: true, usable: 1, pools: [] }),
    getError: () => '',
    getFocus: () => '',
    subscribe: () => () => {},
  };
  const tree = expand(internals.StatusPopover({
    store,
    ctx,
    snapshot: store.getSnapshot(),
    anchor: null,
    onClose: () => { closed = true; },
  }));
  const pop = find(tree, (node) => node.props?.className === 'dsh-mk-pop');
  assert.ok(pop, 'StatusPopover must render .dsh-mk-pop');
  assert.equal(pop.props['data-window-drag-exclude'], '', 'popover must exclude window drag');
  const openBtn = findAll(tree, (node) => node.type === 'button')
    .find((node) => texts(node).includes('打开设置'));
  assert.ok(openBtn, 'StatusPopover must expose open-settings button');
  openBtn.props.onClick();
  assert.equal(closed, true);
  assert.deepEqual(opened, [{ section: 'dsh-multi-key' }]);
});

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures > 0) process.exitCode = 1;
