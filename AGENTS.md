# canton-protocol

See [CLAUDE.md](CLAUDE.md) and the "Rules" section of [README.md](README.md). `package.json` is the
source of truth for scripts and pins.

- Shipped code (`src/`) runs in browsers: no `node:` imports, `Buffer`, `process`, `fetch`, timers
  or module state (`check:browser` refuses a module-level `let`/`var`; a mutable object behind a
  module-level `const` is for review to catch). Tests and `scripts/` may use Node.
- Two builds from one source: ESM (`tsc`, `dist/`) and CommonJS (`scripts/build-cjs.mjs`,
  `dist/cjs/`), served through the `import` and `require` conditions of each `exports` entry. The
  CommonJS build must never load an ES module: CommonJS consumers (canton-node-sdk, and through it
  every Node service) must not depend on Node's require(esm), which a host can turn off
  (`check:require` requires every entry point with it off; `check:deps` refuses a CommonJS `require`
  of a package without a CommonJS build, so an ESM-only dependency is inlined, as `@noble/hashes` 2
  and `@noble/curves` 2 are). No top-level await in the ESM build. `engines.node` is `>=20.19.0`,
  the floor of `@noble/hashes` 2.
- Entry points are `package.json` `exports` subpaths, one source file each (`src/party.ts`); the
  root (`src/index.ts`) re-exports the light ones only. Errors live in `src/errors.ts`, shared by
  every entry. A new entry needs a smoke test in `scripts/check-browser-bundle.mjs`, a gzip budget
  and a named-import probe in `scripts/check-size.mjs` (each about 25% above its measured size), its
  files (ESM and CommonJS) in `scripts/check-pack.mjs`, an `import` and a `require` target in its
  `exports` entry, a `typesVersions` entry naming its CommonJS declarations (TypeScript's `node10`
  resolution ignores `exports` and treats packages as CommonJS; `check:pack` checks it), a check in
  `scripts/check-require.mjs`, plus its row in the README's entry point table.
- Size: `npm run check:size` fails an entry point over its gzip budget, and a single named import
  over its probe budget (tree-shaking within an entry; `check:pack` requires
  `"sideEffects": false`). Raising a budget is a review decision; update the measured sizes in the
  README's entry point table when they move.
- Runtime dependencies: `@noble/hashes`, `@noble/curves` (its Ed25519 module only, for the verify
  fallback where WebCrypto has no Ed25519; owner decision D2), plus
  `@canton-network/core-tx-hashing` and the `@canton-network/core-ledger-proto` it pins, which only
  `src/transaction.ts` may import (the root never re-exports `./transaction`); all exact-pinned
  (`scripts/check-dependencies.mjs`). Adding one is an owner decision. Import noble as
  `@noble/hashes/sha2.js` and `@noble/curves/ed25519.js`.
- New code earns its place: a consumer (canton-node-sdk, canton-privy-sdk, canton-explorer) needs it
  now. No speculative modules and no compatibility shims.
- Tests use real vectors: an independent computation through `node:crypto` or an independent
  implementation (`@canton-network/core-tx-hashing`'s `computeTopologyMultiHash` for the topology
  multi-hash, `@canton-network/core-tx-visualizer`, a devDependency, for the decoders), a published
  test vector (RFC 8032), or a value observed on a Canton network (with its source and license
  noted). Prepared-transaction hashes are core-tx-hashing's (the library under test): the captured
  participant hashes are the independent witnesses. Never copy real party IDs, holder data or
  amounts from a ledger into a test.
- Bump `version` in `package.json` and add a `CHANGELOG.md` entry with every change that should
  publish: a push to `main` publishes any version without a `v<version>` tag (README, "Releasing").
- Documentation lives in this repository (the repository will be public): the README holds the
  rules, the API, consumer notes and the release process. Keep it in step with every API change; do
  not move it to an internal wiki or Fairmint/dev-docs.
- Review bots read `.cursor/BUGBOT.md` (Cursor Bugbot, settings in `.cursor/config/bugbot.yaml`) and
  `.github/copilot-instructions.md` (GitHub Copilot). Keep both in step with the README's rules and
  this file.

## Cursor Cloud specific instructions

`npm ci` needs no secrets (every dependency is public). `npm run check` runs typecheck, lint,
format, tests, build and the six package checks (`check:deps`, `check:browser`, `check:bundle`,
`check:size`, `check:pack`, `check:require`) in about a minute; it needs no network after the
install. It needs Node 22.12+ (Vitest 5); CI also builds and runs `check:bundle`, `check:pack` and
`check:require` on Node 20.19.0, the consumer floor.
