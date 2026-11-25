// What `npm pack` ships: exactly the built ESM files plus the package's docs, nothing else, and every file package.json
// points at (exports, main, types and typesVersions). Then each entry point loads under its own name through `import` and through Node's require(esm) (how
// CommonJS consumers load this ESM-only package; it refuses a top-level await), both give the same module, and every
// entry hands out the one shared CantonProtocolError class.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const root = new URL('..', import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const [packed] = JSON.parse(
  execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8' })
);
const files = packed.files.map((file) => file.path).sort();
const modules = [
  'discovery',
  'encoding',
  'errors',
  'hash',
  'index',
  'keys',
  'party',
  'party-id',
  'signature',
  'topology',
  'topology-decode',
  'transaction',
  'verify',
];
const expected = [
  'CHANGELOG.md',
  'LICENSE',
  'README.md',
  'package.json',
  ...modules.flatMap((name) => [`dist/${name}.js`, `dist/${name}.d.ts`]),
].sort();

const failures = [];
for (const file of files) if (!expected.includes(file)) failures.push(`ships an unexpected file: ${file}`);
for (const file of expected) if (!files.includes(file)) failures.push(`does not ship ${file}`);

// ESM only: one `types` and one `default` target per entry, no `import`/`require` split, and every target shipped.
const shipped = (target) => files.includes(target.replace(/^\.\//, ''));
for (const field of ['main', 'types']) {
  if (typeof pkg[field] !== 'string' || !shipped(pkg[field]))
    failures.push(`${field} does not point at a shipped file`);
}
if (pkg.module !== undefined) failures.push('package.json must not declare module (there is one ESM build)');
if (pkg.type !== 'module') failures.push('package.json must declare "type": "module"');
if (pkg.sideEffects !== false)
  failures.push('package.json must declare "sideEffects": false (bundlers tree-shake on it)');
const entries = Object.entries(pkg.exports).filter(([subpath]) => subpath !== './package.json');
for (const [subpath, target] of entries) {
  const conditions = typeof target === 'object' && target !== null ? Object.keys(target).join() : '';
  if (conditions !== 'types,default') {
    failures.push(
      `exports["${subpath}"] must have exactly the conditions types, default (has ${conditions || target})`
    );
    continue;
  }
  for (const file of Object.values(target))
    if (!shipped(file)) failures.push(`exports["${subpath}"]: ${file} is not shipped`);
}

// TypeScript's node10 resolution (the default for `module: commonjs` before TypeScript 6) ignores `exports`, so each
// subpath's types also need a `typesVersions` entry naming the same declaration file, and nothing else.
const typesVersions = pkg.typesVersions?.['*'] ?? {};
const typedSubpaths = entries.filter(([subpath]) => subpath !== '.');
for (const [subpath, target] of typedSubpaths) {
  const mapped = typesVersions[subpath.slice(2)];
  if (!Array.isArray(mapped) || mapped.length !== 1 || mapped[0] !== target.types) {
    failures.push(`typesVersions["*"]["${subpath.slice(2)}"] must be ["${target.types}"]`);
  }
}
if (Object.keys(pkg.typesVersions ?? {}).join() !== '*') failures.push('typesVersions must have the one range "*"');
for (const key of Object.keys(typesVersions)) {
  if (!typedSubpaths.some(([subpath]) => subpath === `./${key}`))
    failures.push(`typesVersions["*"]["${key}"] names no exports subpath`);
}

const require = createRequire(import.meta.url);
const loaded = {};
for (const [subpath] of entries) {
  const specifier = subpath === '.' ? pkg.name : `${pkg.name}/${subpath.slice(2)}`;
  let imported;
  let required;
  try {
    imported = await import(specifier);
    required = require(specifier);
  } catch (error) {
    failures.push(`${specifier} does not load through import and require: ${error.message}`);
    continue;
  }
  if (imported.CantonProtocolError === undefined) failures.push(`${specifier} does not export CantonProtocolError`);
  if (Object.keys(imported).join() !== Object.keys(required).join()) {
    failures.push(`${specifier} exports different names through import and require`);
  } else if (Object.keys(imported).some((key) => imported[key] !== required[key])) {
    failures.push(`${specifier} gives different values through import and require`);
  }
  loaded[subpath] = imported;
}

const errorClasses = new Set(Object.values(loaded).map((api) => api.CantonProtocolError));
if (Object.keys(loaded).length > 0 && errorClasses.size !== 1)
  failures.push('the entry points hand out different CantonProtocolError classes');
// The root re-exports every light entry point, and of ./transaction (core-tx-hashing) only the shared error exports.
const NOT_IN_ROOT = new Set(['./transaction']);
const SHARED = new Set(['CantonProtocolError', 'isCantonProtocolError']);
const rootApi = loaded['.'];
for (const [subpath, api] of Object.entries(loaded)) {
  if (rootApi === undefined || subpath === '.') continue;
  for (const key of Object.keys(api)) {
    if (NOT_IN_ROOT.has(subpath) && !SHARED.has(key)) {
      if (key in rootApi) failures.push(`the root re-exports ${key} from ${subpath}, which it must not`);
    } else if (rootApi[key] !== api[key]) failures.push(`the root does not re-export ${key} from ${subpath}`);
  }
}

if (failures.length > 0) {
  console.error(failures.map((failure) => `check:pack: ${failure}`).join('\n'));
  process.exit(1);
}
console.log(
  `check:pack: ${packed.name}@${packed.version}, ${files.length} files, ${(packed.size / 1024).toFixed(1)} KiB packed; ` +
    `${entries.map(([subpath]) => subpath).join(', ')} load through import and require(esm)`
);
