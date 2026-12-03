// The CommonJS build, `dist/cjs/`, which package.json `exports` serves to `require()`. It exists so CommonJS consumers
// (canton-node-sdk, and through it every Node service) never depend on Node's require(esm): a host can run Node with it
// turned off (`--no-require-module`), and a CommonJS consumer then failed at load with ERR_REQUIRE_ESM before any code
// of its own ran (canton-node-sdk 0.0.301 took the ta-service DevNet API down that way).
//
// One output file per source file, so the CommonJS entry points share one `errors.js` (one CantonProtocolError class)
// exactly as the ESM ones do; relative imports stay `require('./x.js')`. `@noble/hashes` 2 and `@noble/curves` 2 are ESM
// only, so what this package uses from them is inlined: `sha256` into `dist/cjs/hash.js`, the Ed25519 verify (and the
// SHA-512 it needs) into `dist/cjs/verify.js`; the `@canton-network` packages ship
// their own CommonJS builds and stay external. The declarations are the ESM build's, copied next to the CommonJS files,
// where `dist/cjs/package.json` (`"type": "commonjs"`) makes TypeScript read them as CommonJS.
//
// Run after `tsc -p tsconfig.build.json` (it copies dist/*.d.ts).
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

const root = new URL('..', import.meta.url).pathname;
const src = join(root, 'src');
const dist = join(root, 'dist');
const out = join(dist, 'cjs');

const sources = readdirSync(src).filter((name) => name.endsWith('.ts'));
if (sources.length === 0) throw new Error('build-cjs: no sources in src/');

/** Keeps the package's own modules as separate files: a relative import stays a `require` of the sibling output. */
const keepRelativeImportsExternal = {
  name: 'keep-relative-imports-external',
  setup(builder) {
    // Only this package's own sources: a dependency's relative imports (noble's `./_md.js`) are bundled with it.
    builder.onResolve({ filter: /^\.\.?\// }, (args) =>
      args.kind !== 'entry-point' && args.importer.startsWith(`${src}/`)
        ? { path: args.path, external: true }
        : undefined
    );
  },
};

mkdirSync(out, { recursive: true });
const result = await build({
  absWorkingDir: root,
  entryPoints: sources.map((name) => join(src, name)),
  outdir: out,
  bundle: true,
  format: 'cjs',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  target: ['es2022'],
  external: ['@canton-network/*'],
  plugins: [keepRelativeImportsExternal],
  logLevel: 'warning',
});
if (result.errors.length > 0 || result.warnings.length > 0) process.exit(1);

writeFileSync(join(out, 'package.json'), `${JSON.stringify({ type: 'commonjs' }, null, 2)}\n`);
for (const name of readdirSync(dist).filter((file) => file.endsWith('.d.ts'))) {
  copyFileSync(join(dist, name), join(out, name));
}
console.log(`build-cjs: ${sources.length} modules in dist/cjs`);
