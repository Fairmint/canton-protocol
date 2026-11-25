// The size budget: each entry point in package.json `exports`, bundled on its own as a browser app importing all of it
// would get it (esbuild, platform=browser, ESM, minified, with @noble/hashes), must stay under its gzip budget. Every
// entry point needs a budget below, so a new entry cannot ship unmeasured. Budgets sit about 25% above the measured
// size; raising one is a review decision, and the README's entry point table reports the measured sizes.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

/** Gzip budget per entry point, in bytes (gzip level 9). */
const BUDGETS = { '.': 7700, './party': 7000, './signature': 2300 };

const root = new URL('..', import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const entries = Object.entries(pkg.exports).filter(([subpath]) => subpath !== './package.json');
const failures = [];
for (const subpath of Object.keys(BUDGETS)) {
  if (!entries.some(([entry]) => entry === subpath)) failures.push(`${subpath} has a budget but is not an entry point`);
}
for (const [subpath, target] of entries) {
  const budget = BUDGETS[subpath];
  if (budget === undefined) {
    failures.push(`${subpath} has no size budget in scripts/check-size.mjs`);
    continue;
  }
  const result = await build({
    absWorkingDir: root,
    entryPoints: [target.default],
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: ['es2022'],
    minify: true,
    write: false,
    logLevel: 'silent',
  });
  if (result.errors.length > 0 || result.warnings.length > 0) {
    failures.push(`${subpath}: ${JSON.stringify([...result.errors, ...result.warnings])}`);
    continue;
  }
  const code = result.outputFiles[0].contents;
  const gzipped = gzipSync(code, { level: 9 }).length;
  const line = `${subpath} ${gzipped} B gzipped (${code.length} B minified), budget ${budget} B`;
  if (gzipped > budget) failures.push(`${line}: over budget`);
  else console.log(`check:size: ${line}`);
}

if (failures.length > 0) {
  console.error(failures.map((failure) => `check:size: ${failure}`).join('\n'));
  process.exit(1);
}
