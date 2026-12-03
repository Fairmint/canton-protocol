// Digital Asset's packages next to this one: an app that installs this package and @canton-network/wallet-sdk (the
// latest published version, or the one given as the first argument) must get one copy of
// @canton-network/core-tx-hashing and one of @canton-network/core-ledger-proto. ./transaction pins both exactly; when
// wallet-sdk pins other versions, an app ships two copies of each (core-ledger-proto's generated protobuf messages are
// most of ./transaction's 50 KB gzipped) and two protobuf type sets that do not interoperate.
//
// Packs this package (run `npm run build` first), installs the tarball and wallet-sdk into a fresh project in a temporary
// directory, and counts the installed copies on disk; `npm ls` explains which package wants which version. Needs the
// network (the npm registry), so it is not part of `npm run check`: CI runs it in .github/workflows/dedupe.yml.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

const SHARED = ['@canton-network/core-tx-hashing', '@canton-network/core-ledger-proto'];
const walletSdk = `@canton-network/wallet-sdk@${process.argv[2] ?? 'latest'}`;

const root = new URL('..', import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const work = mkdtempSync(join(tmpdir(), 'canton-protocol-dedupe-'));
const npm = (args, cwd) => execFileSync('npm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

/** Every installed copy of `name` under `dir`'s node_modules, nested ones included: path and version. */
function copies(dir, name) {
  const found = [];
  const visit = (modules) => {
    let entries;
    try {
      entries = readdirSync(modules, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const packages = entry.name.startsWith('@')
        ? readdirSync(join(modules, entry.name), { withFileTypes: true })
            .filter((scoped) => scoped.isDirectory())
            .map((scoped) => join(modules, entry.name, scoped.name))
        : [join(modules, entry.name)];
      for (const packageDir of packages) {
        if (relative(modules, packageDir) === name) {
          const { version } = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'));
          found.push({ path: relative(dir, packageDir), version });
        }
        visit(join(packageDir, 'node_modules'));
      }
    }
  };
  visit(join(dir, 'node_modules'));
  return found;
}

try {
  const [{ filename }] = JSON.parse(npm(['pack', '--json', '--ignore-scripts', '--pack-destination', work], root));
  writeFileSync(join(work, 'package.json'), `${JSON.stringify({ name: 'dedupe-probe', private: true }, null, 2)}\n`);
  npm(['install', '--no-audit', '--no-fund', '--ignore-scripts', join(work, filename), walletSdk], work);
  const installed = JSON.parse(readFileSync(join(work, 'package.json'), 'utf8')).dependencies;
  console.log(
    `check:dedupe: ${pkg.name}@${pkg.version} (pins ${SHARED.map((name) => `${name} ${pkg.dependencies[name]}`).join(', ')}) ` +
      `next to @canton-network/wallet-sdk ${installed['@canton-network/wallet-sdk']}`
  );
  const failures = [];
  for (const name of SHARED) {
    const found = copies(work, name);
    const summary = found.map(({ path, version }) => `${version} at ${path}`).join('; ');
    if (found.length === 1) {
      console.log(`check:dedupe: ${name}: one copy, ${summary}`);
      continue;
    }
    // Who asks for which version: `npm ls` exits non-zero on a problem it sees, so read its output either way.
    let tree;
    try {
      tree = npm(['ls', '--all', name], work);
    } catch (error) {
      tree = error.stdout ?? '';
    }
    failures.push(`${name}: ${found.length} copies (${summary})\n${tree.trimEnd()}`);
  }
  if (failures.length > 0) {
    console.error(failures.map((failure) => `check:dedupe: ${failure}`).join('\n'));
    process.exitCode = 1;
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
