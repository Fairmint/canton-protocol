# @fairmint/canton-protocol

The data formats and cryptography the Canton protocol defines, shared by
[`@fairmint/canton-node-sdk`](https://github.com/Fairmint/canton-node-sdk),
[`@fairmint/canton-privy-sdk`](https://github.com/Fairmint/canton-privy-sdk) and canton-explorer. It
runs unchanged in Node and in browsers.

## Rules

> **If the Canton protocol defines the format or the hash, it belongs here. If it does I/O, holds
> state, or knows Splice, Amulet, Privy or an app, it does not.**

These rules are the package's reason to exist. CI enforces each one; a change that needs to break
one needs an owner decision first.

| Rule                                                                                                                                                                 | Enforced by                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Browser-safe.** No `node:` or Node built-in imports, no `Buffer`, no `process`, no CommonJS, no top-level await.                                                   | `npm run check:browser` (parses every built file), `npm run check:bundle` (bundles each entry point for `platform=browser` and runs it in a V8 context without Node globals), ESLint on `src/` |
| **No I/O.** No `fetch`, sockets, storage, timers or module state. Clients stay in canton-node-sdk; anything that needs the network takes a caller-supplied callback. | `npm run check:browser`                                                                                                                                                                        |
| **Very few dependencies.** Only `@noble/hashes` at runtime, exact-pinned. Adding one is an owner decision.                                                           | `npm run check:deps`                                                                                                                                                                           |
| **Streamlined.** Each module serves a consumer today. No speculative modules, no compatibility shims.                                                                | Review                                                                                                                                                                                         |

`@canton-network/core-tx-hashing` (the prepared-transaction hash) is the one planned addition; it
will come as its own entry point (`./transaction`), never re-exported from the root, so the rest of
the package stays this small.

## Install

```bash
npm install @fairmint/canton-protocol
```

ESM only, with `"sideEffects": false` so bundlers keep only what you use. CommonJS code loads it
with `require()` through Node's require(esm) (Node 20.19+ and 22.12+); the package has no top-level
await, which require(esm) would refuse. Node 20.19 or later (the floor of `@noble/hashes` 2), or any
browser with `atob`, `btoa` and `AbortSignal`.

### Entry points

Each entry point is a separate module graph, tree-shakeable on its own. The root re-exports the
light entry points only. Every entry point exports the same `CantonProtocolError` class.

| Import                            | Holds                                                                                    |
| --------------------------------- | ---------------------------------------------------------------------------------------- |
| `@fairmint/canton-protocol/party` | Ed25519 public keys, fingerprints, Canton hashes, party IDs and hints, discovery, errors |
| `@fairmint/canton-protocol`       | Everything in `./party`                                                                  |

## API

Every function is synchronous and pure except `discoverExternalParties`, which awaits the callbacks
you pass it. Every refusal is a [`CantonProtocolError`](#errors).

### Canton hashes

A Canton hash is a SHA-256 multihash: `0x12 0x20` and the 32-byte digest. Key fingerprints and
topology transaction hashes (`multiHash`) are Canton hashes. Their canonical text is 68 lowercase
hex characters starting `1220`.

| Export                                        | Does                                                                                                                         |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `isCantonHash(value): value is string`        | Whether `value` is a Canton hash in canonical form.                                                                          |
| `decodeCantonHash(value: string): Uint8Array` | The 34 bytes of a hash given as hex (either case) or base64/base64url, trimmed. These are the bytes an external party signs. |
| `normalizeCantonHash(value: string): string`  | The canonical hex of a hash given as hex or base64/base64url.                                                                |

### Ed25519 public keys

`Ed25519PublicKey` is `string | Uint8Array`: the raw 32-byte key or its DER X.509
SubjectPublicKeyInfo (44 bytes), as bytes or base64/base64url. Every key is checked as Canton checks
it: a non-canonical encoding (y at or above the field prime) and the eight small-order points are
refused.

| Export                                            | Does                                                                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `decodeEd25519PublicKey(key): Uint8Array`         | The raw 32-byte key (a copy).                                                              |
| `normalizeEd25519PublicKeyForCanton(key): string` | Canton's encoding: DER SubjectPublicKeyInfo, standard base64.                              |
| `fingerprintEd25519PublicKey(key): string`        | The key's Canton fingerprint: `1220` + hex(sha256(int32be(12) ‖ rawKey)), hash purpose 12. |

### Party IDs

A party ID is `hint::namespace`, a Daml-LF Party (at most 255 characters of ASCII letters, digits,
space, `:`, `-` and `_`). An external party's namespace is its key's fingerprint.

| Export                                              | Does                                                                                                                      |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `MAX_PARTY_ID_LENGTH`                               | `255`.                                                                                                                    |
| `isPartyHint(value): value is string`               | Whether `value` can start a party ID: Daml-LF Party characters, no `::`, no trailing `:`. Not trimmed.                    |
| `parsePartyId(value): ParsedPartyId \| null`        | `{ partyHint, namespace }` of a Daml-LF Party with exactly one `::`, else null.                                           |
| `readPartyNamespace(value): string \| null`         | `parsePartyId(value)?.namespace ?? null`.                                                                                 |
| `buildExternalPartyId(hint, fingerprint): string`   | `hint::fingerprint`; the hint is trimmed and must pass `isPartyHint`, the fingerprint must be canonical, the ID must fit. |
| `assertPartyMatchesPublicKey(partyId, key): string` | Checks the party's namespace is the key's fingerprint; returns the fingerprint.                                           |

### Party hints for new parties

A hint only has to be unique among one key's parties. It is public and permanent on the ledger:
never a name, email or other personal data.

| Export                                                            | Does                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `suggestPartyHint({ base?, fallback?, taken? }): string`          | `base` (an app label or nickname) reduced to lowercase letters, digits and dashes, at most 24 characters; else `fallback` reduced the same way; else `DEFAULT_PARTY_HINT` (`wallet`). Then `-2`, `-3`, ... until it is not in `taken`. Always passes `validateNewPartyHint`. |
| `validateNewPartyHint(hint, taken?): NewPartyHintProblem \| null` | For a hint a user typed, after trimming: `'empty'`, `'too-long'` (over `MAX_NEW_PARTY_HINT_LENGTH`, 40), `'charset'` (not a letter or digit followed by letters, digits, `-`, `_`) or `'taken'`; null when fine. Only for new parties: an existing party keeps its own hint. |

### Finding a key's parties

`discoverExternalParties(input): Promise<ExternalPartyDiscovery>` answers "which parties does this
key control?" over two callbacks you supply; this package never calls a participant itself.
canton-node-sdk's Ledger JSON API directory is one implementation of the callbacks.

```ts
import {
  discoverExternalParties,
  fingerprintEd25519PublicKey,
} from '@fairmint/canton-protocol/party';

const found = await discoverExternalParties({
  publicKeyFingerprint: fingerprintEd25519PublicKey(publicKeyBase64),
  hints: ['wallet'], // looked up exactly when the list does not show them (at most 16)
  signal,
  listParties: async ({ signal }) => ({ parties: [{ partyId, hostedHere: true }], complete: true }),
  findParty: async ({ partyId, signal }) => ({ exists: true, hostedHere: true }),
});
// found: { parties: [{ partyId, partyHint, hostedHere }], complete, hintsChecked }, frozen, sorted by hint
```

- Only parties in the key's namespace are kept, whatever `listParties` answers.
- The hints are looked up even when the list says it is complete (a cached list can predate a party
  allocated since). With a complete list a failed lookup is skipped; with an incomplete one it fails
  the call (`LOOKUP_FAILED`).
- Without `listParties` the answer is never `complete`. With an incomplete list and no `findParty`,
  `hintsChecked` is false: a hint not in `parties` may still be taken.
- `signal` is passed to each callback and each call is raced against it, so a callback that ignores
  it cannot hold the call open (`ABORTED`).
- A callback failure is `LIST_FAILED` or `LOOKUP_FAILED` with the original as `cause`; an unreadable
  answer is `INVALID_RESPONSE`. A `CantonProtocolError` with code `ABORTED` or `INVALID_RESPONSE`
  thrown by a callback passes through unchanged.

Types: `DiscoverExternalPartiesInput`, `ExternalPartyDiscovery`, `ExternalPartyListing`,
`ExternalPartyEntry`, `ExternalPartyListAnswer`, `ExternalPartyLookupAnswer`, and the constant
`MAX_EXTERNAL_PARTY_LOOKUP_HINTS` (16).

### Errors

`CantonProtocolError` has a `code` (`CantonProtocolErrorCode`), a `message`, a `partyId` for a party
lookup, and a non-enumerable `cause`:

| Code                            | When                                                                     |
| ------------------------------- | ------------------------------------------------------------------------ |
| `INVALID_INPUT`                 | A key, hash, fingerprint, hint or option the caller passed is not valid. |
| `INVALID_RESPONSE`              | A discovery callback answered something unreadable.                      |
| `ABORTED`                       | The caller's `signal` aborted discovery.                                 |
| `LIST_FAILED` / `LOOKUP_FAILED` | The `listParties` / `findParty` callback failed.                         |

Match errors with `isCantonProtocolError(error, ...codes)`, not `instanceof`: it checks a registered
symbol brand, so an error from another copy of the package (two versions, or a bundled copy) is
recognised.

### Not here

- **Ed25519 signature verification.** Both SDKs verify signatures, but with platform primitives
  (`node:crypto` in canton-node-sdk, WebCrypto in canton-privy-sdk). Adding it here would mean
  `@noble/curves` or an async WebCrypto API; neither is in this version.
- **Prepared-transaction hashing.** A planned subpath over `@canton-network/core-tx-hashing`. The
  prepared-transaction hash is 32 bytes and is not a Canton multihash.
- **Ledger clients, party allocation, wallet logic.** These do I/O and stay in canton-node-sdk.

## Development

```bash
npm ci
npm run check   # typecheck, lint, format, test, build, check:deps, check:browser, check:bundle, check:pack
```

Each push to `main` publishes the `package.json` version to npm when it has no `v<version>` tag yet
(`.github/workflows/publish.yml`), through npm trusted publishing.

## License

MIT, Fairmint.
