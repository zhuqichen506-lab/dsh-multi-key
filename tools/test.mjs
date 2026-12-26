// tools/test.mjs — run every offline check in one command.
//
// The suites cover different failure modes, and each one exists because a real
// defect slipped past the others:
//
//   apply-check   activation, in both service orders. Would have caught the host
//                 half registering no routes while still reporting as running —
//                 the defect that made every bridge call answer 404.
//   selfcheck     logic, contracts, and the HTTP routes (offline, 81 checks)
//   render-check  what the panel actually renders (would have caught the two
//                 UI defects that shipped: an undeclared slot, and a list with
//                 no editor)
//   i18n-check    every `t('key')` exists in both dictionaries
//   review-scan   unused imports and duplicated state recorders
//
// `smoke.mjs` is deliberately not part of this: it drives the *running* harness
// over HTTP, so it needs a live app. Run it separately.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const here = import.meta.dirname;
const suites = [
  ['apply', 'apply-check.mjs'],
  ['selfcheck', 'selfcheck.mjs'],
  ['regressions', 'regression-check.mjs'],
  ['resilience', 'resilience-check.mjs'],
  ['render', 'render-check.mjs'],
  ['i18n', 'i18n-check.mjs'],
  ['review', 'review-scan.mjs'],
];

const failures = [];
for (const [name, file] of suites) {
  const result = spawnSync(process.execPath, [join(here, file)], { encoding: 'utf8' });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  // Print the suite's own summary line and any failures, not all 100 lines.
  const summary = output.split('\n').filter((line) => /checks passed|check:|clean|finding/.test(line));
  console.log(`\n=== ${name} ===`);
  console.log(summary.length > 0 ? summary.join('\n') : output.slice(-400));
  if (result.status !== 0) failures.push(name);
}

console.log('');
if (failures.length > 0) {
  console.log(`FAILED: ${failures.join(', ')}`);
  process.exitCode = 1;
} else {
  console.log('all offline suites passed');
}
