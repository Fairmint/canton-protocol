// What `npm pack` ships: exactly the built ESM and CJS files plus the package's docs, nothing else. Then the package
// loads under its own name through both `import` and `require`, and the two copies recognise each other's errors.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const root = new URL('..', import.meta.url).pathname;
const [packed] = JSON.parse(
  execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8' })
);
const files = packed.files.map((file) => file.path).sort();
const modules = ['discovery', 'encoding', 'errors', 'hash', 'hints', 'index', 'keys', 'party-id'];
const expected = [
  'CHANGELOG.md',
  'LICENSE',
  'README.md',
  'package.json',
  'dist/cjs/package.json',
  ...['esm', 'cjs'].flatMap((format) =>
    modules.flatMap((name) => [`dist/${format}/${name}.js`, `dist/${format}/${name}.d.ts`])
  ),
].sort();

const failures = [];
for (const file of files) if (!expected.includes(file)) failures.push(`ships an unexpected file: ${file}`);
for (const file of expected) if (!files.includes(file)) failures.push(`does not ship ${file}`);

const esm = await import('@fairmint/canton-protocol');
const cjs = createRequire(import.meta.url)('@fairmint/canton-protocol');
if (
  Object.keys(esm).sort().join() !==
  Object.keys(cjs)
    .filter((key) => key !== '__esModule')
    .sort()
    .join()
) {
  failures.push('the ESM and CJS builds export different names');
}
let cjsError;
try {
  cjs.decodeCantonHash('nope');
} catch (error) {
  cjsError = error;
}
if (!esm.isCantonProtocolError(cjsError, 'INVALID_INPUT'))
  failures.push("the ESM build does not recognise the CJS build's error");

if (failures.length > 0) {
  console.error(failures.map((failure) => `check:pack: ${failure}`).join('\n'));
  process.exit(1);
}
console.log(
  `check:pack: ${packed.name}@${packed.version}, ${files.length} files, ${(packed.size / 1024).toFixed(1)} KiB packed; ESM and CJS load`
);
