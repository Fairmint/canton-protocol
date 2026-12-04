// What `npm pack` ships: exactly the built ESM and CommonJS files plus the package's docs, nothing else, and every file
// package.json points at (exports, main, types and typesVersions). Then each entry point loads under its own name
// through `import` (the ESM build) and `require` (the CommonJS build), both export the same names, each build hands out
// one CantonProtocolError class across its entry points, and each build recognises the other's errors (a consumer can
// load both: an ESM app importing the package and a CommonJS dependency requiring it). check:require loads the
// CommonJS build again with Node's require(esm) turned off.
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
  'daml',
  'errors',
  'hash',
  'index',
  'keys',
  'party',
  'party-id',
  'signature',
  'signer',
  'topology',
  'token-standard',
  'topology-decode',
  'transaction',
  'transaction-types',
  'verify',
];
const expected = [
  'CHANGELOG.md',
  'LICENSE',
  'README.md',
  'package.json',
  'dist/cjs/package.json',
  ...modules.flatMap((name) => [
    `dist/${name}.js`,
    `dist/${name}.d.ts`,
    `dist/cjs/${name}.js`,
    `dist/cjs/${name}.d.ts`,
  ]),
].sort();

const failures = [];
for (const file of files) if (!expected.includes(file)) failures.push(`ships an unexpected file: ${file}`);
for (const file of expected) if (!files.includes(file)) failures.push(`does not ship ${file}`);

// Two builds: each entry has exactly an `import` (ESM) and a `require` (CommonJS) target, each with exactly `types` and
// `default`, every target shipped. `main` and `types` (read by tools that ignore `exports`, and by TypeScript's node10
// resolution, which treats every package as CommonJS) name the CommonJS root.
const shipped = (target) => files.includes(target.replace(/^\.\//, ''));
const entries = Object.entries(pkg.exports).filter(([subpath]) => subpath !== './package.json');
const conditionsOf = (target) => (typeof target === 'object' && target !== null ? Object.keys(target).join() : '');
for (const [subpath, target] of entries) {
  if (conditionsOf(target) !== 'import,require') {
    failures.push(
      `exports["${subpath}"] must have exactly the conditions import, require (has ${conditionsOf(target) || target})`
    );
    continue;
  }
  for (const [condition, build] of [
    ['import', 'dist/'],
    ['require', 'dist/cjs/'],
  ]) {
    if (conditionsOf(target[condition]) !== 'types,default') {
      failures.push(`exports["${subpath}"].${condition} must have exactly the conditions types, default`);
      continue;
    }
    for (const file of Object.values(target[condition])) {
      if (!shipped(file)) failures.push(`exports["${subpath}"].${condition}: ${file} is not shipped`);
      if (
        !/^\.\/dist\/(?:cjs\/)?[a-z-]+\.(?:js|d\.ts)$/.test(file) ||
        !file.startsWith(`./${build}`) ||
        (build === 'dist/' && file.startsWith('./dist/cjs/'))
      )
        failures.push(`exports["${subpath}"].${condition}: ${file} is not in ${build}`);
    }
  }
}
const rootTarget = pkg.exports['.']?.require;
if (pkg.main !== rootTarget?.default) failures.push(`main must be the CommonJS root, ${rootTarget?.default}`);
if (pkg.types !== rootTarget?.types)
  failures.push(`types must be the CommonJS root's declarations, ${rootTarget?.types}`);
if (pkg.module !== undefined) failures.push('package.json must not declare module (bundlers read exports)');
if (pkg.type !== 'module') failures.push('package.json must declare "type": "module"');
if (pkg.sideEffects !== false)
  failures.push('package.json must declare "sideEffects": false (bundlers tree-shake on it)');
if (
  !files.includes('dist/cjs/package.json') ||
  JSON.parse(readFileSync(`${root}dist/cjs/package.json`, 'utf8')).type !== 'commonjs'
)
  failures.push('dist/cjs/package.json must declare "type": "commonjs"');

// TypeScript's node10 resolution (the default for `module: commonjs` before TypeScript 6) ignores `exports`, so each
// subpath's types also need a `typesVersions` entry naming the same declaration file, and nothing else.
const typesVersions = pkg.typesVersions?.['*'] ?? {};
const typedSubpaths = entries.filter(([subpath]) => subpath !== '.');
for (const [subpath, target] of typedSubpaths) {
  const mapped = typesVersions[subpath.slice(2)];
  const types = target.require?.types;
  if (!Array.isArray(mapped) || mapped.length !== 1 || mapped[0] !== types) {
    failures.push(`typesVersions["*"]["${subpath.slice(2)}"] must be ["${types}"] (node10 resolution is CommonJS)`);
  }
}
if (Object.keys(pkg.typesVersions ?? {}).join() !== '*') failures.push('typesVersions must have the one range "*"');
for (const key of Object.keys(typesVersions)) {
  if (!typedSubpaths.some(([subpath]) => subpath === `./${key}`))
    failures.push(`typesVersions["*"]["${key}"] names no exports subpath`);
}

const require = createRequire(import.meta.url);
const loaded = { import: {}, require: {} };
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
  const names = (api) =>
    Object.keys(api)
      .filter((key) => key !== 'default' && key !== '__esModule')
      .sort()
      .join();
  if (names(imported) !== names(required)) {
    failures.push(`${specifier} exports different names through import and require`);
  } else {
    for (const key of Object.keys(imported)) {
      if (typeof imported[key] !== typeof required[key])
        failures.push(`${specifier}: ${key} differs in type between builds`);
      else if (
        typeof imported[key] !== 'function' &&
        (typeof imported[key] === 'object' && imported[key] !== null
          ? JSON.stringify(imported[key]) !== JSON.stringify(required[key])
          : imported[key] !== required[key])
      )
        failures.push(`${specifier}: ${key} differs in value between builds`);
    }
  }
  loaded.import[subpath] = imported;
  loaded.require[subpath] = required;
}

// The root re-exports every light entry point, and of ./transaction (core-tx-hashing) and ./token-standard (about
// 5.8 KB gzipped, more than half the root again) only the shared error exports.
const NOT_IN_ROOT = new Set(['./token-standard', './transaction']);
const SHARED = new Set(['CantonProtocolError', 'isCantonProtocolError']);
for (const [build, apis] of Object.entries(loaded)) {
  const errorClasses = new Set(Object.values(apis).map((api) => api.CantonProtocolError));
  if (Object.keys(apis).length > 0 && errorClasses.size !== 1)
    failures.push(`the ${build} entry points hand out different CantonProtocolError classes`);
  const rootApi = apis['.'];
  for (const [subpath, api] of Object.entries(apis)) {
    if (rootApi === undefined || subpath === '.') continue;
    for (const key of Object.keys(api)) {
      if (key === 'default' || key === '__esModule') continue;
      if (NOT_IN_ROOT.has(subpath) && !SHARED.has(key)) {
        if (key in rootApi) failures.push(`the ${build} root re-exports ${key} from ${subpath}, which it must not`);
      } else if (rootApi[key] !== api[key])
        failures.push(`the ${build} root does not re-export ${key} from ${subpath}`);
    }
  }
}

// An error from either build is recognised by the other (the brand, not instanceof).
const esm = loaded.import['.'];
const cjs = loaded.require['.'];
if (esm !== undefined && cjs !== undefined) {
  const thrown = (api) => {
    try {
      api.decodeCantonHash('nope');
    } catch (error) {
      return error;
    }
    return undefined;
  };
  if (!esm.isCantonProtocolError(thrown(cjs), 'INVALID_INPUT'))
    failures.push('the ESM build does not recognise a CommonJS CantonProtocolError');
  if (!cjs.isCantonProtocolError(thrown(esm), 'INVALID_INPUT'))
    failures.push('the CommonJS build does not recognise an ESM CantonProtocolError');
}

if (failures.length > 0) {
  console.error(failures.map((failure) => `check:pack: ${failure}`).join('\n'));
  process.exit(1);
}
console.log(
  `check:pack: ${packed.name}@${packed.version}, ${files.length} files, ${(packed.size / 1024).toFixed(1)} KiB packed; ` +
    `${entries.map(([subpath]) => subpath).join(', ')} load through import (ESM) and require (CommonJS)`
);
