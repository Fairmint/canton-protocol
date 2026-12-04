# canton-protocol

## Step 0: Read the rules

Read the "Rules" section of [`README.md`](README.md) before any change. canton-protocol is the home
for any logically shared Canton code that does not fit naturally in canton-node-sdk or
canton-privy-sdk: protocol formats and hashes, I/O-free algorithms over caller-supplied callbacks,
and shared Canton and token-standard reading that is neither node-sdk- nor Privy-specific, provided
it stays a lightweight, browser-safe dependency (no I/O or module state of its own, per-entry gzip
budgets, exact-pinned minimal dependencies, no Privy- or app-specific code). Code that fails that
test goes to canton-node-sdk, canton-privy-sdk or the app.

Use the entry points ([`src/index.ts`](src/index.ts), [`src/daml.ts`](src/daml.ts),
[`src/party.ts`](src/party.ts), [`src/signature.ts`](src/signature.ts),
[`src/token-standard.ts`](src/token-standard.ts), [`src/topology.ts`](src/topology.ts),
[`src/transaction.ts`](src/transaction.ts)), the public types and the tests as the source of truth
for the exact API. Documentation lives in this repository's README, not in Fairmint/dev-docs: the
repository will be public. Before handing off a change, run `npm run check` (every check CI runs).

## Repository instructions for every agent

@AGENTS.md
