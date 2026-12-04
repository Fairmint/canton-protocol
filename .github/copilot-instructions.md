# Copilot instructions

Follow this repository's own guidance before changing or reviewing code:

- [`README.md`](../README.md), especially its "Rules" section
- [`AGENTS.md`](../AGENTS.md)

## Reviewing pull requests

- Check the change against the guidance above and the code it touches. That guidance names each
  source of truth; cite the file or rule when a change conflicts with it.
- Put correctness, security, data loss, and broken migrations or deployments first. Skip pure
  formatting and style nits.
- What belongs here (README "Rules"): canton-protocol is the home for any logically shared Canton
  code that does not fit naturally in canton-node-sdk or canton-privy-sdk: protocol formats and
  hashes, I/O-free algorithms over caller-supplied callbacks, and shared Canton and token-standard
  reading that is neither node-sdk- nor Privy-specific, provided it stays a lightweight,
  browser-safe dependency (no I/O or module state of its own, per-entry gzip budgets, exact-pinned
  minimal dependencies, no Privy- or app-specific code). Code that fails that test goes to
  canton-node-sdk, canton-privy-sdk or the app. Flag Privy-, node-sdk- or app-specific code (policy
  defaults, prompt copy, an app's own templates).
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
  the output of the builders a consumer runs, or a value observed on a Canton network), never values
  copied from the code under test.
- `CantonTokenAction` names are frozen: flag a renamed or removed action (fields and variants of
  `CantonTokenCommand` may only be added). The root never re-exports `./token-standard`.
