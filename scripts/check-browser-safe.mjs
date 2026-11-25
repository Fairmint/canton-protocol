// The built output must run in a browser and do no I/O: no `node:` or Node built-in imports, and no reference to
// Node globals (Buffer, process, ...) or to I/O and state APIs (fetch, WebSocket, storage, timers). Parsed with the
// TypeScript compiler, so comments and strings never count and every identifier does.
import { readFileSync, readdirSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join } from 'node:path';
import ts from 'typescript';

const FORBIDDEN_GLOBALS = new Set([
  // Node
  'Buffer',
  'process',
  'global',
  '__dirname',
  '__filename',
  'setImmediate',
  // I/O and state
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'document',
  'window',
  'setTimeout',
  'setInterval',
]);
const NODE_BUILTINS = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));

const root = new URL('..', import.meta.url).pathname;
const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? files(join(dir, entry.name))
      : /\.(?:js|d\.ts)$/.test(entry.name)
        ? [join(dir, entry.name)]
        : []
  );

const failures = [];
let checked = 0;
for (const file of files(join(root, 'dist'))) {
  checked += 1;
  const relative = file.slice(root.length);
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const isCjs = relative.startsWith('dist/cjs/');
  const visit = (node) => {
    let specifier;
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      specifier = node.moduleSpecifier;
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    ) {
      specifier = node.arguments[0];
      if (!specifier || !ts.isStringLiteralLike(specifier)) failures.push(`${relative}: a dynamic import or require`);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      specifier = node.argument.literal;
    }
    if (specifier && ts.isStringLiteralLike(specifier)) {
      const name = specifier.text;
      if (name.startsWith('node:') || NODE_BUILTINS.has(name) || NODE_BUILTINS.has(name.split('/')[0])) {
        failures.push(`${relative}: imports the Node built-in ${name}`);
      }
    }
    if (ts.isIdentifier(node) && FORBIDDEN_GLOBALS.has(node.text)) {
      // A property name (`x.fetch`, `{ fetch: … }`) is not the global.
      const parent = node.parent;
      // `globalThis.fetch` (or `self.`, `window.`) is the global.
      const viaGlobal =
        ts.isPropertyAccessExpression(parent) &&
        parent.name === node &&
        ts.isIdentifier(parent.expression) &&
        ['globalThis', 'self'].includes(parent.expression.text);
      const isProperty =
        (ts.isPropertyAccessExpression(parent) && parent.name === node && !viaGlobal) ||
        (ts.isPropertyAssignment(parent) && parent.name === node) ||
        (ts.isPropertySignature(parent) && parent.name === node);
      if (!isProperty) failures.push(`${relative}: references ${node.text}`);
    }
    if (!isCjs && ts.isIdentifier(node) && ['require', 'module', 'exports'].includes(node.text)) {
      const parent = node.parent;
      if (!(ts.isPropertyAccessExpression(parent) && parent.name === node)) {
        failures.push(`${relative}: references the CommonJS ${node.text} in the ESM build`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

if (checked === 0) failures.push('dist/ is empty: run npm run build first');
if (failures.length > 0) {
  console.error(failures.map((failure) => `check:browser: ${failure}`).join('\n'));
  process.exit(1);
}
console.log(`check:browser: ${checked} built files, no Node built-ins, Node globals or I/O APIs`);
