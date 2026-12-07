// Digital Asset's packages next to this one: an app that installs this package and @canton-network/wallet-sdk (the
// latest published version, or the one given as the first argument) should get one copy of
// @canton-network/core-tx-hashing and one of @canton-network/core-ledger-proto. ./transaction pins both exactly; when
// wallet-sdk exact-pins other versions, an app ships two copies of each (core-ledger-proto's generated protobuf messages
// are most of ./transaction's 50 KB gzipped). That works: canton-protocol uses its own copies and nothing passes between
// them. It only costs size.
//
// Packs this package (run `npm run build` first) and installs the tarball into two fresh projects in a temporary
// directory: alone, then next to wallet-sdk. It fails on a duplicate this package causes: more than one copy in its own
// install, or, next to wallet-sdk, any copy that wallet-sdk's exact pin of an older version does not explain
// (scripts/dedupe.mjs). When wallet-sdk's older pins are the only cause, it passes with a warning, a GitHub `::warning::`
// annotation and a job summary under GitHub Actions. Needs the network (the npm registry), so it is not part of
// `npm run check`: CI runs it in .github/workflows/dedupe.yml.
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { judgeCopies } from './dedupe.mjs';

const SHARED = ['@canton-network/core-tx-hashing', '@canton-network/core-ledger-proto'];
const WALLET_SDK = '@canton-network/wallet-sdk';
const walletSdkVersion = process.argv[2] ?? 'latest';
const inActions = process.env.GITHUB_ACTIONS === 'true';

const root = new URL('..', import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const work = mkdtempSync(join(tmpdir(), 'canton-protocol-dedupe-'));
const npm = (args, cwd) => execFileSync('npm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** Every installed package under `project`'s node_modules, nested ones included: directory, name, version, deps. */
function installedPackages(project) {
  const found = [];
  const visit = (modules) => {
    if (!existsSync(modules)) return;
    for (const entry of readdirSync(modules, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const dirs = entry.name.startsWith('@')
        ? readdirSync(join(modules, entry.name), { withFileTypes: true })
            .filter((scoped) => scoped.isDirectory())
            .map((scoped) => join(modules, entry.name, scoped.name))
        : [join(modules, entry.name)];
      for (const dir of dirs) {
        if (!existsSync(join(dir, 'package.json'))) continue;
        const manifest = readJson(join(dir, 'package.json'));
        const deps = { ...manifest.peerDependencies, ...manifest.optionalDependencies, ...manifest.dependencies };
        found.push({ dir, name: manifest.name, version: manifest.version, deps });
        visit(join(dir, 'node_modules'));
      }
    }
  };
  visit(join(project, 'node_modules'));
  return found;
}

/** Node's resolution: the nearest `node_modules/<name>` from `from` up to `project`. */
function resolve(project, from, name) {
  for (let dir = from; ; dir = dirname(dir)) {
    if (basename(dir) !== 'node_modules') {
      const candidate = join(dir, 'node_modules', name);
      if (existsSync(join(candidate, 'package.json'))) return candidate;
    }
    if (dir === project || dir === dirname(dir)) return undefined;
  }
}

/** The directories reachable from `start` through resolved dependencies, `start` included. */
function reachable(project, byDir, start) {
  const seen = new Set();
  const queue = [start];
  while (queue.length > 0) {
    const dir = queue.pop();
    if (dir === undefined || seen.has(dir) || !byDir.has(dir)) continue;
    seen.add(dir);
    for (const name of Object.keys(byDir.get(dir).deps)) queue.push(resolve(project, dir, name));
  }
  return seen;
}

/** Installs `specs` into a fresh project named `name` and returns its directory. */
function install(name, specs) {
  const project = join(work, name);
  mkdirSync(project);
  writeFileSync(join(project, 'package.json'), `${JSON.stringify({ name, private: true }, null, 2)}\n`);
  npm(['install', '--no-audit', '--no-fund', '--ignore-scripts', ...specs], project);
  return project;
}

/** Who asks for which version, for the log: `npm ls` exits non-zero on a problem it sees, so read its output anyway. */
function tree(project, name) {
  try {
    return npm(['ls', '--all', name], project).trimEnd();
  } catch (error) {
    return (error.stdout ?? '').trimEnd();
  }
}

const failures = [];
let warnings = [];
let walletSdkInstalled = walletSdkVersion;
try {
  const [{ filename }] = JSON.parse(npm(['pack', '--json', '--ignore-scripts', '--pack-destination', work], root));
  const tarball = join(work, filename);
  const pins = SHARED.map((name) => `${name.replace('@canton-network/', '')} ${pkg.dependencies[name]}`).join(', ');
  console.log(`check:dedupe: ${pkg.name}@${pkg.version} pins ${pins}`);

  // 1. canton-protocol alone: one copy of each, its own version.
  const alone = install('alone', [tarball]);
  for (const name of SHARED) {
    const copies = installedPackages(alone).filter((entry) => entry.name === name);
    const summary = copies.map((copy) => `${copy.version} at ${relative(alone, copy.dir)}`).join('; ');
    if (copies.length === 1 && copies[0].version === pkg.dependencies[name]) {
      console.log(`check:dedupe: alone: ${name}: one copy, ${summary}`);
    } else {
      failures.push(`alone: ${name}: ${copies.length} copies (${summary || 'none'})\n${tree(alone, name)}`);
    }
  }

  // 2. Next to wallet-sdk: a copy only wallet-sdk's older exact pin explains is a warning, anything else a failure.
  const together = install('with-wallet-sdk', [tarball, `${WALLET_SDK}@${walletSdkVersion}`]);
  walletSdkInstalled = readJson(join(together, 'node_modules', WALLET_SDK, 'package.json')).version;
  console.log(`check:dedupe: next to ${WALLET_SDK} ${walletSdkInstalled}`);
  const packages = installedPackages(together);
  const byDir = new Map(packages.map((entry) => [entry.dir, entry]));
  const fromOurs = reachable(together, byDir, resolve(together, together, pkg.name));
  const fromWalletSdk = reachable(together, byDir, resolve(together, together, WALLET_SDK));
  for (const name of SHARED) {
    const copies = packages
      .filter((entry) => entry.name === name)
      .map((copy) => ({
        path: relative(together, copy.dir),
        version: copy.version,
        requesters: packages
          .filter((entry) => name in entry.deps && resolve(together, entry.dir, name) === copy.dir)
          .map((entry) => ({
            from: `${entry.name}@${entry.version}`,
            spec: entry.deps[name],
            fromOurs: fromOurs.has(entry.dir),
            fromWalletSdk: fromWalletSdk.has(entry.dir),
          })),
      }));
    const verdict = judgeCopies(name, pkg.dependencies[name], copies);
    const summary = copies.map((copy) => `${copy.version} at ${copy.path}`).join('; ');
    console.log(
      `check:dedupe: with wallet-sdk: ${name}: ${copies.length} ${copies.length === 1 ? 'copy' : 'copies'} (${summary})`
    );
    if (verdict.failures.length > 0) failures.push(`${verdict.failures.join('\n')}\n${tree(together, name)}`);
    warnings = warnings.concat(verdict.warnings);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

const COST =
  'An app that installs both ships two copies of each (about +50 KB gzipped, the size of ./transaction’s dependencies, ' +
  'when it bundles both). It works: canton-protocol uses its own copies and nothing passes between them. ' +
  'README, "Next to wallet-sdk", says how an app can force one version.';
const warningText = warnings.map(
  ({ name, ours, theirs, pinnedBy }) =>
    `${name}: ${WALLET_SDK} ${walletSdkInstalled} exact-pins ${theirs} (${pinnedBy.join(', ')}); canton-protocol pins ${ours}.`
);
/** GitHub's workflow-command encoding for an annotation's message. */
const annotation = (text) => text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
for (const failure of failures) {
  console.error(`check:dedupe: FAIL ${failure}`);
  // The first line names the duplicate; the npm ls tree below it stays in the log.
  if (inActions)
    console.log(`::error title=Duplicate caused by canton-protocol::${annotation(failure.split('\n')[0])}`);
}
if (warnings.length > 0) {
  console.log(`check:dedupe: WARNING ${warningText.join(' ')} ${COST}`);
  if (inActions)
    console.log(
      `::warning title=Two copies next to wallet-sdk ${walletSdkInstalled}::${annotation([...warningText, COST].join('\n'))}`
    );
}
if (inActions && process.env.GITHUB_STEP_SUMMARY) {
  const lines = [`## Dedupe with ${WALLET_SDK} ${walletSdkInstalled}`, ''];
  if (failures.length > 0) {
    lines.push('**Failed**: a duplicate canton-protocol causes.', '', '```', ...failures, '```');
  } else if (warnings.length > 0) {
    lines.push(
      '**Passed with a warning**: the only extra copies come from wallet-sdk exact-pinning older versions.',
      ''
    );
    lines.push('| Package | canton-protocol | wallet-sdk pins | Pinned by |', '| --- | --- | --- | --- |');
    for (const { name, ours, theirs, pinnedBy } of warnings)
      lines.push(`| \`${name}\` | ${ours} | ${theirs} | ${pinnedBy.join(', ')} |`);
    lines.push('', COST);
  } else {
    lines.push(`**Passed**: one copy of each of ${SHARED.map((name) => `\`${name}\``).join(' and ')}.`);
  }
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
}
if (failures.length > 0) process.exitCode = 1;
else if (warnings.length === 0) console.log('check:dedupe: one copy of each, alone and next to wallet-sdk');
