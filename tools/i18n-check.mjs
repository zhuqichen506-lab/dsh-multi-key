// tools/i18n-check.mjs — every `t('key')` in the client bundle must exist in
// both dictionaries.
//
// A missing key renders its own name to the user (or, with a locale fallback,
// nothing), which is a defect that no other check catches: the bundle parses,
// the component renders, and the panel just shows "revealWarning" somewhere.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const path = join(import.meta.dirname, '..', 'plugins', 'dsh-multi-key', 'client.js');
const source = readFileSync(path, 'utf8');

/** Read one dictionary literal by its `const <name> = { … };` block. */
function dictionary(name) {
  const start = source.indexOf(`const ${name} = {`);
  if (start < 0) throw new Error(`no ${name} dictionary`);
  const end = source.indexOf('\n    };', start);
  if (end < 0) throw new Error(`${name} dictionary is unterminated`);
  const body = source.slice(start, end);
  const keys = new Set();
  for (const match of body.matchAll(/^\s*(?:'([^']+)'|([A-Za-z_$][\w$]*))\s*:/gm)) {
    keys.add(match[1] ?? match[2]);
  }
  return keys;
}

const en = dictionary('en');
const zh = dictionary('zh');

// Plugin Manager reads meta fields, not top-level title/description. A valid
// client dictionary alone cannot prevent English manifest fallbacks there.
for (const locale of ['en', 'zh']) {
  const metadata = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'plugins', 'dsh-multi-key', 'locale', `${locale}.json`), 'utf8'));
  for (const field of ['title', 'description']) {
    if (typeof metadata.meta?.[field] !== 'string' || !metadata.meta[field].trim()) {
      throw new Error(`locale/${locale}.json must declare meta.${field}`);
    }
  }
}
const zhStart = source.indexOf('const zh = {');
const zhBody = source.slice(zhStart, source.indexOf('\n    };', zhStart));
if (/\bkey\b/i.test(zhBody)) throw new Error('Chinese UI copy must use 密钥, not key');

/** Every key the code asks for. */
const used = new Set();
for (const match of source.matchAll(/\bt\(\s*'([^']+)'\s*\)/g)) used.add(match[1]);
// `t(item.bucket)` and friends pass a variable; those resolve to the bucket
// vocabulary, which is checked explicitly below.
const bucketKeys = ['usable', 'exhausted', 'unreachable', 'disabled', 'keysTab', 'settingsTab', 'reportTab'];

let problems = 0;
for (const key of [...used].sort()) {
  if (!en.has(key)) {
    console.log(`MISSING en  ${key}`);
    problems += 1;
  }
  if (!zh.has(key)) {
    console.log(`MISSING zh  ${key}`);
    problems += 1;
  }
}
for (const key of bucketKeys) {
  if (!en.has(key) || !zh.has(key)) {
    console.log(`MISSING bucket label  ${key}`);
    problems += 1;
  }
}

// A key present in one dictionary but not the other is a latent gap: the panel
// falls back to English, which is survivable but should not be accidental.
for (const key of en) {
  if (!zh.has(key)) {
    console.log(`en-only  ${key}`);
    problems += 1;
  }
}
for (const key of zh) {
  if (!en.has(key)) {
    console.log(`zh-only  ${key}`);
    problems += 1;
  }
}

console.log(problems === 0
  ? `i18n check: clean (${used.size} keys used, ${en.size} en, ${zh.size} zh)`
  : `i18n check: ${problems} problem(s)`);
if (problems > 0) process.exitCode = 1;
