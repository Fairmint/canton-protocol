// The runtime dependency rule: only the allowlisted packages, each pinned to an exact version, nothing the built output
// imports that package.json does not declare, the @canton-network packages imported by ./transaction only, and
// core-ledger-proto pinned to the version core-tx-hashing pins. Adding a package to ALLOWED is an owner decision
// (README, "Rules").
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ALLOWED = [
  // SHA-256, for every light entry point.
  '@noble/hashes',
  // Ed25519 verification where WebCrypto has none (React Native, older browsers), for ./signature and the root: the
  // ed25519 module only (owner decision D2, 30 Nov 2026). Same author as @noble/hashes, its only dependency.
  '@noble/curves',
  // The prepared-transaction hash (hashing schemes V2, V3 and V4), for ./transaction only (owner decision).
  '@canton-network/core-tx-hashing',
  // Its protobuf types, for ./transaction to read a prepared transaction's metadata: exactly the version
  // core-tx-hashing pins (checked below), so the two share one copy.
  '@canton-network/core-ledger-proto',
];
/** Packages only these built files may import, so the root and the light entry points stay small. */
const CONFINED = { '@canton-network/': ['dist/transaction.js', 'dist/cjs/transaction.js'] };
/**
 * The only packages the CommonJS build (dist/cjs) may `require`: each ships its own CommonJS build, so a consumer never
 * needs Node's require(esm). `@noble/hashes` 2 and `@noble/curves` 2 are ESM only; scripts/build-cjs.mjs inlines what
 * this package uses of them.
 */
const COMMONJS_REQUIRABLE = ['@canton-network/core-tx-hashing', '@canton-network/core-ledger-proto'];
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

const root = new URL('..', import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const failures = [];

for (const field of ['peerDependencies', 'optionalDependencies', 'bundleDependencies', 'bundledDependencies']) {
  if (pkg[field] !== undefined) failures.push(`package.json must not declare ${field}`);
}
const runtime = Object.keys(pkg.dependencies ?? {});
for (const name of runtime) {
  if (!ALLOWED.includes(name))
    failures.push(`runtime dependency ${name} is not allowed (allowed: ${ALLOWED.join(', ')})`);
}
for (const field of ['dependencies', 'devDependencies']) {
  for (const [name, version] of Object.entries(pkg[field] ?? {})) {
    if (!EXACT.test(version)) failures.push(`${field}.${name} must be an exact version, not ${version}`);
  }
}

// Every package the built output imports must be a declared runtime dependency (and so allowlisted).
const specifiers = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm;
const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : /\.(?:c|m)?js$/.test(entry.name) ? [join(dir, entry.name)] : []
  );
const used = new Set();
for (const file of files(join(root, 'dist'))) {
  for (const match of readFileSync(file, 'utf8').matchAll(specifiers)) {
    const specifier = match[1];
    if (specifier.startsWith('.')) continue;
    const name = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
    used.add(name);
    if (file.startsWith(join(root, 'dist/cjs/')) && !COMMONJS_REQUIRABLE.includes(name)) {
      failures.push(
        `${file.slice(root.length)} requires ${specifier}, which has no CommonJS build (inline it in scripts/build-cjs.mjs)`
      );
    }
    for (const [prefix, allowed] of Object.entries(CONFINED)) {
      const relative = file.slice(root.length);
      if (name.startsWith(prefix) && !allowed.includes(relative))
        failures.push(`${relative} imports ${specifier}, which only ${allowed.join(', ')} may import`);
    }
    if (!runtime.includes(name)) failures.push(`${file.slice(root.length)} imports undeclared package ${specifier}`);
  }
}
// core-ledger-proto must be the version core-tx-hashing itself depends on, or a consumer gets two copies.
const hashing = JSON.parse(
  readFileSync(join(root, 'node_modules/@canton-network/core-tx-hashing/package.json'), 'utf8')
);
if (hashing.version !== pkg.dependencies?.['@canton-network/core-tx-hashing']) {
  failures.push(`the installed @canton-network/core-tx-hashing is ${hashing.version}, not the pinned version`);
}
const protoPin = hashing.dependencies?.['@canton-network/core-ledger-proto'];
if (pkg.dependencies?.['@canton-network/core-ledger-proto'] !== protoPin) {
  failures.push(`@canton-network/core-ledger-proto must be ${protoPin}, the version core-tx-hashing pins`);
}

for (const name of runtime) {
  if (!used.has(name)) failures.push(`runtime dependency ${name} is declared but the build never imports it`);
}

if (failures.length > 0) {
  console.error(failures.map((failure) => `check:deps: ${failure}`).join('\n'));
  process.exit(1);
}
console.log(`check:deps: runtime dependencies ${runtime.join(', ') || '(none)'}; all pinned and allowlisted`);
