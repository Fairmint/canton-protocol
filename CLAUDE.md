# canton-protocol

## Step 0: Read the rules

Read the "Rules" section of [`README.md`](README.md) before any change. If the Canton protocol
defines the format or the hash, it belongs here; if it does I/O, holds state, or knows Splice,
Amulet, Privy or an app, it does not. Code that fails that test goes to canton-node-sdk or the app.

Use the entry points ([`src/index.ts`](src/index.ts), [`src/daml.ts`](src/daml.ts),
[`src/party.ts`](src/party.ts), [`src/signature.ts`](src/signature.ts),
[`src/topology.ts`](src/topology.ts), [`src/transaction.ts`](src/transaction.ts)), the public types
and the tests as the source of truth for the exact API. Documentation lives in this repository's
README, not in Fairmint/dev-docs: the repository will be public. Before handing off a change, run
`npm run check` (every check CI runs).

## Repository instructions for every agent

@AGENTS.md
