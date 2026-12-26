// tools/apply-check.mjs — call the plugin's `apply` against a stub context.
//
// This is the closest thing to an activation test available offline. The running
// host once stopped serving the plugin's routes while the entry still reported as
// running, and the module parsed and imported cleanly — so the failure had to be
// inside `apply`, or in the order its services became available. Calling it here
// reproduces that locally instead of guessing from a 404.
//
// Two scenarios are run, because only the second one caught the real bug:
//
//   eager    every service is present before `apply` runs.
//   deferred the web server arrives *after* `apply`, which is the normal boot
//            order. A `ctx.get('webServer')` read would silently conclude there
//            is no web server, register nothing, and still report as running.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const pluginRoot = join(import.meta.dirname, '..', 'plugins', 'dsh-multi-key');
const tempHome = join(process.env.TEMP ?? '/tmp', `dsh-mk-apply-${process.pid}`);
process.env.DSH_HOME = tempHome;

const plugin = await import(pathToFileURL(join(pluginRoot, 'index.js')).href);

const log = [];
const routes = [];
const effects = [];
const listeners = [];
/** Injection callbacks waiting for a service that has not arrived yet. */
const pending = [];

/**
 * A ctx that records instead of doing anything, and never throws.
 *
 * @param {object} [options] - `{ withWebServer }` controls whether the web
 *        server is present when `apply` runs.
 */
function makeCtx(options = {}) {
  const withWebServer = options.withWebServer !== false;
  const ctx = {
    logger: {
      warn: (...args) => log.push(['warn', args.join(' ')]),
      debug: (...args) => log.push(['debug', args.join(' ')]),
      error: (...args) => log.push(['error', args.join(' ')]),
      info: (...args) => log.push(['info', args.join(' ')]),
    },
    get: (name) => {
      if (name === 'credentials') {
        return {
          resolve: async () => undefined,
          set: async () => {},
          unset: async () => {},
          describe: async () => ({ configured: false, writable: true }),
        };
      }
      if (name === 'llm') {
        return {
          listProviders: () => [{ id: 'prov', name: 'Prov' }],
          listConfigurableProviders: () => [],
          listModels: async () => [{ id: 'm1', name: 'm1' }],
          prepareCall: async (config) => ({ config }),
          stream: () => (async function* empty() {})(),
        };
      }
      if (name === 'settings') {
        return {
          writable: true,
          describe: () => [{ ns: 'dsh-multi-key', revision: 1 }],
          mutate: async () => {},
          configure: () => () => {},
        };
      }
      if (name === 'webServer') {
        if (!withWebServer) return undefined;
        return {
          register: (route) => {
            routes.push(route);
            return () => {};
          },
        };
      }
      return undefined;
    },
    on: (event, handler) => {
      listeners.push({ event, handler });
      return () => {};
    },
    inject: (services, callback) => {
      // Model the real contract: the callback runs only once every named service
      // is available, and it receives a context on which that service is a
      // property. A stub that runs the callback without attaching the service
      // hides the very defect this harness exists to catch — `undefined.register`.
      const available = services.every((name) => ctx.get(name) !== undefined);
      if (!available) {
        log.push(['inject-deferred', `waiting for ${services.join(', ')}`]);
        // Held, not dropped: `provideWebServer()` below fires it, which is what
        // makes the deferred scenario a real test rather than a no-op.
        pending.push({ services, callback });
        return () => {};
      }
      runInjected(services, callback);
      return () => {};
    },
    effect: (callback, label) => {
      try {
        const dispose = callback();
        effects.push({ label, ok: true, dispose: typeof dispose === 'function' });
        return () => { if (typeof dispose === 'function') dispose(); };
      } catch (error) {
        effects.push({ label, ok: false, error: error.message });
        log.push(['effect-threw', `${label}: ${error.message}`]);
        return () => {};
      }
    },
    fiber: {},
  };

  /** Invoke an injection callback with its services attached to a child ctx. */
  function runInjected(services, callback) {
    const child = makeCtx({ withWebServer });
    for (const name of services) {
      Object.defineProperty(child, name, { value: ctx.get(name), enumerable: true });
    }
    try {
      callback(child);
    } catch (error) {
      log.push(['inject-threw', `${services.join(',')}: ${error.message}`]);
    }
  }

  return ctx;
}

/** Answer every deferred injection, as a service becoming available would. */
function provideDeferredServices() {
  const waiting = pending.splice(0);
  for (const entry of waiting) {
    const available = entry.services.every((name) => name === 'webServer');
    if (available) {
      const child = makeCtx({ withWebServer: true });
      for (const name of entry.services) {
        Object.defineProperty(child, name, { value: makeCtx({ withWebServer: true }).get(name), enumerable: true });
      }
      try {
        entry.callback(child);
      } catch (error) {
        log.push(['inject-threw', `${entry.services.join(',')}: ${error.message}`]);
      }
    }
  }
}

/** Reset the recorders between scenarios. */
function resetRecorders() {
  routes.length = 0;
  effects.length = 0;
  listeners.length = 0;
  log.length = 0;
  pending.length = 0;
}

/**
 * Run `apply` for one scenario and report.
 *
 * @param {string} name - scenario label.
 * @param {object} options - `{ withWebServer, defer }`.
 * @returns {boolean} whether the scenario produced routes and no errors.
 */
function scenario(name, options) {
  resetRecorders();
  let threw = null;
  try {
    plugin.apply(makeCtx({ withWebServer: options.withWebServer !== false }), {});
  } catch (error) {
    threw = error;
  }
  if (options.defer) provideDeferredServices();

  console.log(`\n=== ${name} ===`);
  console.log(`apply ${threw ? 'THREW' : 'returned'}`);
  if (threw) {
    console.log(`  ${threw.message}`);
    console.log(String(threw.stack).split('\n').slice(1, 7).join('\n'));
  }
  console.log(`effects registered: ${effects.length}`);
  for (const effect of effects) {
    console.log(`  ${effect.ok ? 'ok  ' : 'FAIL'} ${effect.label}${effect.ok ? '' : ` — ${effect.error}`}`);
  }
  console.log(`routes registered: ${routes.length}`);
  for (const route of routes) console.log(`  ${route.kind} ${route.path} (handler: ${typeof route.handler})`);
  console.log(`listeners: ${listeners.map((entry) => entry.event).join(', ') || '(none)'}`);
  for (const [kind, message] of log) console.log(`  [${kind}] ${message.slice(0, 200)}`);

  const ok = !threw
    && !effects.some((effect) => !effect.ok)
    && routes.length === 10;
  if (!ok) console.log(`  -> ${name} FAILED`);
  return ok;
}

const eagerOk = scenario('eager: web server present before apply', { withWebServer: true });
// The real boot order: `apply` runs first, the web server is provided afterwards.
const deferredOk = scenario('deferred: web server provided after apply', { withWebServer: false, defer: true });

// Leave nothing behind.
const { rmSync } = await import('node:fs');
try {
  rmSync(tempHome, { recursive: true, force: true });
} catch {
  // best effort
}
void readFileSync;

if (!eagerOk || !deferredOk) process.exitCode = 1;
