// The built output must run in a browser and do no I/O: no `node:` or Node built-in imports, and no reference to
// Node globals (Buffer, process, ...) or to I/O and state APIs (fetch, WebSocket, storage, timers), in either build.
// The ESM build (dist/*.js) also has no reference to CommonJS (require, module, exports), no module-level `let` or
// `var`, the plain form of module state (a mutable object behind a `const` is left to review), and no top-level await
// (Node's require(esm) refuses a module graph that has one, and a consumer may load this build that way). The CommonJS
// build (dist/cjs/*.js) is generated from the same sources by scripts/build-cjs.mjs: it uses require and exports, and
// esbuild's helpers are module-level `var`s, so only the first rule applies to it. Parsed with the TypeScript compiler,
// so comments and strings never count and every identifier does.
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

/** Whether `declarations` (a variable declaration list, or statements) binds `name` to a plain identifier. */
const bindsName = (list, name) =>
  list !== undefined &&
  list.declarations.some((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === name);
const statementsBind = (statements, name) =>
  statements.some(
    (statement) =>
      (ts.isVariableStatement(statement) && bindsName(statement.declarationList, name)) ||
      ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name?.text === name)
  );
/**
 * Whether the identifier `node` is a local binding rather than the global of that name: its own declaration, or a name
 * an enclosing block, loop or function declares (noble's curve code has a loop variable called `window`, inlined into
 * the CommonJS build). Destructured names and `var`s hoisted out of a nested block are not seen, so they still count as
 * the global: the check errs towards a failure.
 */
const isLocalBinding = (node) => {
  const name = node.text;
  const parent = node.parent;
  if ((ts.isVariableDeclaration(parent) || ts.isParameter(parent)) && parent.name === node) return true;
  for (let scope = parent; scope !== undefined; scope = scope.parent) {
    if (ts.isFunctionLike(scope) && scope.parameters.some((p) => ts.isIdentifier(p.name) && p.name.text === name))
      return true;
    if (
      (ts.isForStatement(scope) || ts.isForOfStatement(scope) || ts.isForInStatement(scope)) &&
      scope.initializer !== undefined &&
      ts.isVariableDeclarationList(scope.initializer) &&
      bindsName(scope.initializer, name)
    )
      return true;
    if ((ts.isBlock(scope) || ts.isSourceFile(scope)) && statementsBind(scope.statements, name)) return true;
  }
  return false;
};

const failures = [];
let checked = 0;
for (const file of files(join(root, 'dist'))) {
  checked += 1;
  const relative = file.slice(root.length);
  const commonjs = relative.startsWith('dist/cjs/');
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  // Depth of enclosing functions: an `await` at depth 0 is a top-level await.
  let functionDepth = 0;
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
        (ts.isPropertySignature(parent) && parent.name === node) ||
        // A class member's name (noble's SHA-256 has a `process` method, inlined into the CommonJS build).
        ((ts.isMethodDeclaration(parent) ||
          ts.isPropertyDeclaration(parent) ||
          ts.isGetAccessorDeclaration(parent) ||
          ts.isSetAccessorDeclaration(parent)) &&
          parent.name === node);
      if (!isProperty && (viaGlobal || !isLocalBinding(node))) failures.push(`${relative}: references ${node.text}`);
    }
    if (!commonjs && ts.isIdentifier(node) && ['require', 'module', 'exports'].includes(node.text)) {
      const parent = node.parent;
      if (!(ts.isPropertyAccessExpression(parent) && parent.name === node)) {
        failures.push(`${relative}: references the CommonJS ${node.text} in an ESM-only build`);
      }
    }
    if (
      !commonjs &&
      functionDepth === 0 &&
      (ts.isAwaitExpression(node) ||
        (ts.isForOfStatement(node) && node.awaitModifier !== undefined) ||
        (ts.isVariableDeclarationList(node) && (node.flags & ts.NodeFlags.AwaitUsing) === ts.NodeFlags.AwaitUsing))
    ) {
      failures.push(`${relative}: a top-level await (require(esm) refuses it)`);
    }
    if (!commonjs && functionDepth === 0 && ts.isVariableDeclarationList(node)) {
      const scope = node.flags & ts.NodeFlags.BlockScoped;
      if (scope === ts.NodeFlags.Let || scope === ts.NodeFlags.None) {
        failures.push(`${relative}: a module-level ${scope === ts.NodeFlags.Let ? 'let' : 'var'} (module state)`);
      }
    }
    const isFunction = ts.isFunctionLike(node);
    if (isFunction) functionDepth += 1;
    ts.forEachChild(node, visit);
    if (isFunction) functionDepth -= 1;
  };
  visit(source);
}

if (checked === 0) failures.push('dist/ is empty: run npm run build first');
if (failures.length > 0) {
  console.error(failures.map((failure) => `check:browser: ${failure}`).join('\n'));
  process.exit(1);
}
console.log(
  `check:browser: ${checked} built files, no Node built-ins, Node globals or I/O APIs; ` +
    'in the ESM build no CommonJS, module-level let/var or top-level await'
);
