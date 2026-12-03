// The size budget: each entry point in package.json `exports`, bundled on its own as a browser app importing all of it
// would get it (esbuild, platform=browser, ESM, minified, with @noble/hashes), must stay under its gzip budget. Every
// entry point needs a budget below, so a new entry cannot ship unmeasured. Budgets sit about 25% above the measured
// size; raising one is a review decision, and the README's entry point table reports the measured sizes.
//
// Then tree-shaking within an entry: one small named import per entry (a probe) must stay under its own budget, so a
// change that keeps unused code alive (dropping `"sideEffects": false`, a module-level call) fails here too.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

/** Gzip budget per entry point, in bytes (gzip level 9). */
const BUDGETS = {
  '.': 11510,
  './daml': 1310,
  './party': 7290,
  './signature': 2620,
  './token-standard': 7270,
  './topology': 9100,
  './transaction': 58330,
};

/**
 * Gzip budget per named import, in bytes, about 25% above its measured size. Every entry point needs at least one. The
 * root's `verifyCantonHashSignature` shares `./signature`'s budget: it must not pull in SHA-256. `./topology`'s
 * `computeTopologyMultiHash` and `decodePartyToParticipantTransaction` must not pull in the verifier's key and party
 * checks. `./transaction`'s `decodePreparedTransaction` must not pull in core-tx-hashing (only the protobuf messages),
 * and its `isCantonProtocolError` neither. `./token-standard`'s `parseCantonTokenCommand` must not pull in the CNTN
 * builders, and its `targetsCantonToken` not the reader.
 */
const PROBES = {
  './daml': { isContractId: 170 },
  '.': { isPartyHint: 210, verifyCantonHashSignature: 2620, isParticipantUid: 400 },
  './party': { isPartyHint: 210 },
  './signature': { isCantonProtocolError: 220 },
  './token-standard': { parseCantonTokenCommand: 4800, targetsCantonToken: 920 },
  './topology': { isParticipantUid: 400, computeTopologyMultiHash: 4600, decodePartyToParticipantTransaction: 2520 },
  './transaction': { verifyPreparedTransaction: 58280, decodePreparedTransaction: 51480, isCantonProtocolError: 220 },
};

const root = new URL('..', import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const entries = Object.entries(pkg.exports).filter(([subpath]) => subpath !== './package.json');
const failures = [];
for (const subpath of new Set([...Object.keys(BUDGETS), ...Object.keys(PROBES)])) {
  if (!entries.some(([entry]) => entry === subpath)) failures.push(`${subpath} has a budget but is not an entry point`);
}

/** The minified and gzipped bundle of `contents` (resolved from the repository root), or the build's complaints. */
async function measure(contents) {
  const result = await build({
    absWorkingDir: root,
    stdin: { contents, resolveDir: root, sourcefile: 'size-probe.js' },
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: ['es2022'],
    minify: true,
    write: false,
    logLevel: 'silent',
  });
  if (result.errors.length > 0 || result.warnings.length > 0) {
    return { problems: JSON.stringify([...result.errors, ...result.warnings]) };
  }
  const code = result.outputFiles[0].contents;
  return { minified: code.length, gzipped: gzipSync(code, { level: 9 }).length };
}
for (const [subpath, target] of entries) {
  const budget = BUDGETS[subpath];
  if (budget === undefined) {
    failures.push(`${subpath} has no size budget in scripts/check-size.mjs`);
    continue;
  }
  // The ESM build: what a browser app's bundler tree-shakes.
  const file = `./${target.import.default.replace(/^\.\//, '')}`;
  const whole = await measure(`export * from '${file}';`);
  if (whole.problems !== undefined) {
    failures.push(`${subpath}: ${whole.problems}`);
    continue;
  }
  const line = `${subpath} ${whole.gzipped} B gzipped (${whole.minified} B minified), budget ${budget} B`;
  if (whole.gzipped > budget) failures.push(`${line}: over budget`);
  else console.log(`check:size: ${line}`);

  const probes = Object.entries(PROBES[subpath] ?? {});
  if (probes.length === 0) failures.push(`${subpath} has no named-import probe in scripts/check-size.mjs`);
  for (const [name, probeBudget] of probes) {
    const probe = await measure(`export { ${name} } from '${file}';`);
    if (probe.problems !== undefined) {
      failures.push(`${subpath} { ${name} }: ${probe.problems}`);
      continue;
    }
    const probeLine = `${subpath} { ${name} } alone ${probe.gzipped} B gzipped, budget ${probeBudget} B`;
    if (probe.gzipped > probeBudget) failures.push(`${probeLine}: over budget (does the entry still tree-shake?)`);
    else console.log(`check:size: ${probeLine}`);
  }
}

if (failures.length > 0) {
  console.error(failures.map((failure) => `check:size: ${failure}`).join('\n'));
  process.exit(1);
}
