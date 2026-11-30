# Copilot instructions

Follow this repository's own guidance before changing or reviewing code:

- [`README.md`](../README.md), especially its "Rules" section
- [`AGENTS.md`](../AGENTS.md)

## Reviewing pull requests

- Check the change against the guidance above and the code it touches. That guidance names each
  source of truth; cite the file or rule when a change conflicts with it.
- Put correctness, security, data loss, and broken migrations or deployments first. Skip pure
  formatting and style nits.
- Shipped code (`src/`) must run in browsers and do no I/O: no `node:` imports, `Buffer`, `process`,
  `fetch`, timers, module state or top-level await.
- Every entry point ships an ESM and a CommonJS build (`scripts/build-cjs.mjs`). The CommonJS build
  must never `require` an ES module, directly or through a dependency: CommonJS consumers must not
  depend on Node's require(esm) (`check:require`, `check:deps`). Flag a new ESM-only runtime
  dependency that the CommonJS build would `require`.
- Runtime dependencies stay on the allowlist in `scripts/check-dependencies.mjs`, exact-pinned.
  Adding one is an owner decision. `@canton-network/*` is imported by `src/transaction.ts` only, and
  the root never re-exports `./transaction`.
- Tests use real vectors (an independent computation through `node:crypto`, a published test vector,
  or a value observed on a Canton network), never values copied from the code under test.
