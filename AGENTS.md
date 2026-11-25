# canton-protocol

See [CLAUDE.md](CLAUDE.md) and the "Rules" section of [README.md](README.md). `package.json` is the
source of truth for scripts and pins.

- Shipped code (`src/`) runs in browsers: no `node:` imports, `Buffer`, `process`, `fetch`, timers
  or module state. Tests and `scripts/` may use Node.
- ESM only, no top-level await (Node's require(esm) refuses it, and CommonJS consumers depend on
  it). `engines.node` is `>=20.19.0`, the floor of `@noble/hashes` 2.
- Entry points are `package.json` `exports` subpaths, one source file each (`src/party.ts`); the
  root (`src/index.ts`) re-exports the light ones only. Errors live in `src/errors.ts`, shared by
  every entry. A new entry needs a smoke test in `scripts/check-browser-bundle.mjs` and its files in
  `scripts/check-pack.mjs`.
- Runtime dependencies: `@noble/hashes` only, exact-pinned (`scripts/check-dependencies.mjs`).
  Adding one is an owner decision. Import it as `@noble/hashes/sha2.js`.
- New code earns its place: a consumer (canton-node-sdk, canton-privy-sdk, canton-explorer) needs it
  now. No speculative modules and no compatibility shims.
- Tests use real vectors: an independent computation through `node:crypto`, or a value observed on a
  Canton network. Never copy real party IDs, holder data or amounts from a ledger into a test.
- Bump `version` in `package.json` and add a `CHANGELOG.md` entry with every change that should
  publish: a push to `main` publishes any version without a `v<version>` tag.

## Cursor Cloud specific instructions

`npm ci` needs no secrets (every dependency is public). `npm run check` runs typecheck, lint,
format, tests, build and the four package checks in about a minute; it needs no network after the
install. It needs Node 22.12+ (Vitest 5); CI also builds and runs `check:pack` on Node 20.19.0, the
consumer floor.
