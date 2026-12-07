// The size budget: each entry point in package.json `exports`, bundled on its own as a browser app importing all of it
// would get it (esbuild, platform=browser, ESM, minified, with @noble/hashes and @noble/curves), must stay under its gzip budget. Every
// entry point needs a budget below, so a new entry cannot ship unmeasured. Budgets sit about 25% above the measured
// size; raising one is a review decision, and the README's entry point table reports the measured sizes.
//
// Then tree-shaking within an entry: one small named import per entry (a probe) must stay under its own budget, so a
// change that keeps unused code alive (dropping `"sideEffects": false`, a module-level call) fails here too.
//
// Last, the README: the sizes and budgets between its `check:size:start` and `check:size:end` markers (the entry point
// table's Gzipped and Budget columns, and the single named import table) must be exactly the measured sizes and the
// budgets below. esbuild and gzip are deterministic, and Node 22 and 24 (whose zlib versions differ) measure the same
// bytes, so there is no tolerance: any drift fails. `npm run size:update` (`--update`) rewrites them instead.
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { format, resolveConfig } from 'prettier';

/** Gzip budget per entry point, in bytes (gzip level 9). */
const BUDGETS = {
  '.': 27680,
  './daml': 1310,
  './party': 7290,
  './signature': 19470,
  './token-standard': 7270,
  './topology': 9100,
  './transaction': 58330,
};

/**
 * Gzip budget per named import, in bytes, about 25% above its measured size. Every entry point needs at least one. The
 * root's `verifyCantonHashSignature` shares `./signature`'s budget (most of it @noble/curves' Ed25519 and
 * its SHA-512): it must not pull in SHA-256 or the party code. `./topology`'s
 * `computeTopologyMultiHash` and `decodePartyToParticipantTransaction` must not pull in the verifier's key and party
 * checks. `./transaction`'s `decodePreparedTransaction` must not pull in core-tx-hashing (only the protobuf messages),
 * and its `isCantonProtocolError` neither. `./token-standard`'s `parseCantonTokenCommand` must not pull in the CNTN
 * builders, and its `targetsCantonToken` not the reader.
 */
const PROBES = {
  './daml': { isContractId: 170 },
  '.': { isPartyHint: 210, verifyCantonHashSignature: 19470, isParticipantUid: 400 },
  './party': { isPartyHint: 210 },
  './signature': { isCantonProtocolError: 220 },
  './token-standard': { parseCantonTokenCommand: 4800, targetsCantonToken: 920 },
  './topology': { isParticipantUid: 400, computeTopologyMultiHash: 4600, decodePartyToParticipantTransaction: 2520 },
  './transaction': { verifyPreparedTransaction: 58280, decodePreparedTransaction: 51480, isCantonProtocolError: 220 },
};

const update = process.argv.includes('--update');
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
/** The measured gzip sizes: per entry point, and per entry point and named import. */
const measured = new Map();
const probeSizes = [];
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
  measured.set(subpath, whole.gzipped);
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
    probeSizes.push({ subpath, name, gzipped: probe.gzipped, budget: probeBudget });
    const probeLine = `${subpath} { ${name} } alone ${probe.gzipped} B gzipped, budget ${probeBudget} B`;
    if (probe.gzipped > probeBudget) failures.push(`${probeLine}: over budget (does the entry still tree-shake?)`);
    else console.log(`check:size: ${probeLine}`);
  }
}

// The README's sizes: checked, or rewritten with --update, once every entry point and probe is measured and in budget.
const README = new URL('../README.md', import.meta.url);
const START = '<!-- check:size:start';
const END = '<!-- check:size:end -->';
const bytes = (value) => `${value.toLocaleString('en-US')} B`;
const cells = (row) =>
  row
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim());
const tableRow = (values) => `| ${values.join(' | ')} |`;
/** The import specifier in the README's first column (`@fairmint/canton-protocol/daml`) as its subpath (`./daml`). */
const subpathOf = (cell) => {
  const specifier = cell.replace(/`/g, '');
  if (specifier === pkg.name) return '.';
  return specifier.startsWith(`${pkg.name}/`) ? `.${specifier.slice(pkg.name.length)}` : undefined;
};

/** The README's marked block with the measured sizes and the budgets written in, or the reasons it cannot be. */
function rewriteBlock(block) {
  const problems = [];
  const found = new Set();
  const lines = block.split('\n');
  const out = [];
  for (let index = 0; index < lines.length;) {
    if (!lines[index].startsWith('|')) {
      out.push(lines[index]);
      index += 1;
      continue;
    }
    const table = [];
    for (; index < lines.length && lines[index].startsWith('|'); index += 1) table.push(lines[index]);
    const header = cells(table[0]);
    if (header[0] === 'Import') {
      found.add('Import');
      const gzippedColumn = header.indexOf('Gzipped');
      const budgetColumn = header.indexOf('Budget');
      if (gzippedColumn === -1 || budgetColumn === -1) {
        problems.push("README's entry point table needs a Gzipped and a Budget column");
        out.push(...table);
        continue;
      }
      const seen = new Set();
      out.push(tableRow(header), tableRow(header.map(() => '---')));
      for (const row of table.slice(2)) {
        const values = cells(row);
        const subpath = subpathOf(values[0]);
        if (subpath === undefined || !measured.has(subpath)) {
          problems.push(`README lists ${values[0]}, which is not a measured entry point`);
          out.push(row);
          continue;
        }
        seen.add(subpath);
        values[gzippedColumn] = bytes(measured.get(subpath));
        values[budgetColumn] = bytes(BUDGETS[subpath]);
        out.push(tableRow(values));
      }
      for (const subpath of measured.keys()) {
        if (!seen.has(subpath)) problems.push(`README's entry point table has no row for ${subpath}`);
      }
    } else if (header[0] === 'Named import') {
      found.add('Named import');
      out.push(tableRow(header), tableRow(header.map(() => '---')));
      for (const probe of probeSizes) {
        out.push(tableRow([`\`${probe.name}\``, `\`${probe.subpath}\``, bytes(probe.gzipped), bytes(probe.budget)]));
      }
    } else {
      out.push(...table);
    }
  }
  for (const name of ['Import', 'Named import']) {
    if (!found.has(name)) problems.push(`README's size block has no table headed ${name}`);
  }
  return { block: out.join('\n'), problems };
}

if (failures.length === 0) {
  const current = readFileSync(README, 'utf8');
  const start = current.indexOf(START);
  const end = current.indexOf(END);
  if (start === -1 || end < start) {
    failures.push(`README.md has no ${START} … ${END} block`);
  } else {
    const { block, problems } = rewriteBlock(current.slice(start, end));
    const options = { ...(await resolveConfig(README.pathname)), filepath: README.pathname };
    const next = await format(current.slice(0, start) + block + current.slice(end), options);
    if (problems.length > 0) {
      failures.push(...problems);
    } else if (update) {
      if (next !== current) writeFileSync(README, next);
      console.log(`check:size: README.md sizes ${next === current ? 'already current' : 'updated'}`);
    } else if (next !== current) {
      const before = current.split('\n');
      const after = next.split('\n');
      const changed = after.flatMap((line, index) =>
        line === before[index] ? [] : [`  - ${before[index]}\n  + ${line}`]
      );
      failures.push(
        `README.md's sizes differ from the measured ones; run \`npm run size:update\`:\n${changed.join('\n')}`
      );
    } else {
      console.log('check:size: README.md sizes and budgets match');
    }
  }
}

if (failures.length > 0) {
  console.error(failures.map((failure) => `check:size: ${failure}`).join('\n'));
  process.exit(1);
}
