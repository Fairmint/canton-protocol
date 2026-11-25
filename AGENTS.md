# canton-protocol

See [CLAUDE.md](CLAUDE.md) and the "Rules" section of [README.md](README.md). `package.json` is the
source of truth for scripts and pins.

- Shipped code (`src/`) runs in browsers: no `node:` imports, `Buffer`, `process`, `fetch`, timers
  or module state. Tests and `scripts/` may use Node.
- Runtime dependencies: `@noble/hashes` and `zod` only, exact-pinned
  (`scripts/check-dependencies.mjs`). Adding one is an owner decision.
- `@noble/hashes` stays on 1.x while the CommonJS build exists: 2.x is ESM-only, and
  canton-node-sdk's Jest suite cannot `require` it. Import it as `@noble/hashes/sha2.js`, which both
  majors export.
- New code earns its place: a consumer (canton-node-sdk, canton-privy-sdk, canton-explorer) needs it
  now. No speculative modules and no compatibility shims.
- Tests use real vectors: an independent computation through `node:crypto`, or a value observed on a
  Canton network. Never copy real party IDs, holder data or amounts from a ledger into a test.
- Bump `version` in `package.json` and add a `CHANGELOG.md` entry with every change that should
  publish: a push to `main` publishes any version without a `v<version>` tag.

## Cursor Cloud specific instructions

`npm ci` needs no secrets (every dependency is public). `npm run check` runs typecheck, lint,
format, tests, build and the four package checks in about a minute; it needs no network after the
install.
