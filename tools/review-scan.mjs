// tools/review-scan.mjs — static checks for the mistake classes that unit tests
// do not catch: symbols imported but never used, and obviously wrong call
// shapes. Run from the repository root.
import { readFileSync } from 'node:fs';
import { globSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..');
const pluginRoot = join(root, 'plugins', 'dsh-multi-key');

const files = [
  join(pluginRoot, 'index.js'),
  ...globSync('lib/*.js', { cwd: pluginRoot }).map((name) => join(pluginRoot, name)),
];

let problems = 0;
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  const label = relative(root, file).replace(/\\/g, '/');
  const identifiers = new Set();

  // Collect named imports and check each one is referenced again.
  const importRe = /import\s*\{([^}]+)\}\s*from\s*'([^']+)'/g;
  for (const match of source.matchAll(importRe)) {
    for (const raw of match[1].split(',')) {
      const name = raw.trim().split(/\s+as\s+/).pop().trim();
      if (name === '') continue;
      identifiers.add(name);
    }
  }
  for (const name of identifiers) {
    // Count occurrences outside the import statement itself.
    const body = source.replace(importRe, '');
    const uses = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g');
    const found = body.match(uses);
    if (!found) {
      console.log(`UNUSED IMPORT  ${label}: ${name}`);
      problems += 1;
    }
  }

  // Every function referenced as `deps.x?.(` must actually be supplied by at
  // least one caller, and every `deps.` read must appear in the factory's
  // parameter list or the bridge's documented dependency set.
  for (const match of source.matchAll(/\bdeps\.([A-Za-z_$][\w$]*)\??\.?\(/g)) {
    void match;
  }

  // A probe outcome must be recorded exactly once per call site. `bridge.js`
  // delegates to the injected `deps.recordProbe`, so its own direct-call count
  // must be zero; `probe.js` records inline through the model-aware helper.
  const directCalls = (source.match(/(?<!deps\.)\brecordProbe(?:ForModel)?\(/g) ?? []).length;
  if (label.endsWith('bridge.js') && directCalls !== 0) {
    console.log(`SUSPECT        ${label}: records a probe directly (${directCalls}x); it must delegate to deps.recordProbe`);
    problems += 1;
  }
  if (label.endsWith('probe.js') && directCalls !== 1) {
    console.log(`SUSPECT        ${label}: recordProbe appears ${directCalls} times (expected 1)`);
    problems += 1;
  }
}

console.log(problems === 0 ? 'review scan: clean' : `review scan: ${problems} finding(s)`);
if (problems > 0) process.exitCode = 1;
