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

`./signature` checks signatures with WebCrypto Ed25519 (`crypto.subtle`, no dependency): Chrome
137+, Firefox 129+, Safari 17+, Node 20.19+ and 22. React Native has no `crypto.subtle`; install a
polyfill that provides Ed25519 before calling it. Without one the call rejects with `UNSUPPORTED`.

### Entry points

Each entry point is a separate module graph, tree-shakeable on its own. The root re-exports the
light entry points only. Every entry point exports the same `CantonProtocolError` class.

| Import                                | Holds                                                                                    |
| ------------------------------------- | ---------------------------------------------------------------------------------------- |
| `@fairmint/canton-protocol/party`     | Ed25519 public keys, fingerprints, Canton hashes, party IDs and hints, discovery, errors |
| `@fairmint/canton-protocol/signature` | `verifyCantonHashSignature` (WebCrypto Ed25519), errors                                  |
| `@fairmint/canton-protocol`           | Everything in `./party` and `./signature`                                                |

## API

Every function is synchronous and pure except `discoverExternalParties`, which awaits the callbacks
you pass it, and `verifyCantonHashSignature`, which awaits WebCrypto. Every refusal is a
[`CantonProtocolError`](#errors).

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
space, `:`, `-` and `_`). An external party's namespace is its key's fingerprint. The hint follows
Canton's own rules only: a Daml-LF Party of at most 185 characters without `::` (Canton's
`UniqueIdentifier`; 255 less 68 for the fingerprint and 2 for `::`), and no trailing `:`, which
would run into the separator. A hint is public and permanent on the ledger: never a name, email or
other personal data. Any stricter naming policy for new parties belongs to the application.

| Export                                              | Does                                                                                                            |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `MAX_PARTY_ID_LENGTH`                               | `255`.                                                                                                          |
| `MAX_PARTY_HINT_LENGTH`                             | `185`.                                                                                                          |
| `isPartyHint(value): value is string`               | Whether `value` can start a party ID: 1 to 185 Daml-LF Party characters, no `::`, no trailing `:`. Not trimmed. |
| `parsePartyId(value): ParsedPartyId \| null`        | `{ partyHint, namespace }` of a Daml-LF Party with exactly one `::`, else null.                                 |
| `readPartyNamespace(value): string \| null`         | `parsePartyId(value)?.namespace ?? null`.                                                                       |
| `buildExternalPartyId(hint, fingerprint): string`   | `hint::fingerprint`; the hint is trimmed and must pass `isPartyHint`, the fingerprint must be canonical.        |
| `assertPartyMatchesPublicKey(partyId, key): string` | Checks the party's namespace is the key's fingerprint; returns the fingerprint.                                 |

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

### Signatures

`verifyCantonHashSignature({ hash, signature, publicKey }): Promise<boolean>`, from `./signature`
(or the root), checks an external party's Ed25519 signature over the hash it signed, with WebCrypto.

```ts
import { verifyCantonHashSignature } from '@fairmint/canton-protocol/signature';

const valid = await verifyCantonHashSignature({
  hash: multiHash, // or a prepared transaction's hash
  signature: signatureBase64,
  publicKey: publicKeyBase64,
});
if (!valid) throw new Error('Not signed by this key');
```

| Input       | Accepts                                                                                                                                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hash`      | The bytes the party signs: a 34-byte Canton hash (`1220` and a SHA-256 digest, a topology transaction's `multiHash`) or a 32-byte prepared-transaction hash. Bytes, hex (either case) or base64/base64url, trimmed. |
| `signature` | The raw 64-byte Ed25519 signature. Bytes, hex (either case) or base64/base64url, trimmed.                                                                                                                           |
| `publicKey` | An `Ed25519PublicKey`, decoded by `decodeEd25519PublicKey`: non-canonical and small-order keys are refused.                                                                                                         |

- It resolves `true` when the signature verifies and `false` when it does not (another key, another
  hash, a tampered signature).
- It rejects, never resolves `false`, when an input is malformed: `INVALID_INPUT` for a hash that is
  not 32 bytes or a 34-byte Canton hash, a signature that is not 64 bytes, an unreadable encoding,
  or a key `decodeEd25519PublicKey` or WebCrypto refuses.
- It rejects with `UNSUPPORTED` when `globalThis.crypto.subtle` is missing or has no Ed25519 (see
  [Install](#install) for browser support).
- The hash is verified as given: the signature over a 32-byte digest does not verify against the
  34-byte Canton hash that wraps it.

Types: `VerifyCantonHashSignatureInput`.

### Errors

`CantonProtocolError` has a `code` (`CantonProtocolErrorCode`), a `message`, a `partyId` for a party
lookup, and a non-enumerable `cause`:

| Code                            | When                                                                     |
| ------------------------------- | ------------------------------------------------------------------------ |
| `INVALID_INPUT`                 | A key, hash, fingerprint, hint or option the caller passed is not valid. |
| `INVALID_RESPONSE`              | A discovery callback answered something unreadable.                      |
| `ABORTED`                       | The caller's `signal` aborted discovery.                                 |
| `LIST_FAILED` / `LOOKUP_FAILED` | The `listParties` / `findParty` callback failed.                         |
| `UNSUPPORTED`                   | The platform has no WebCrypto Ed25519 (`verifyCantonHashSignature`).     |

Match errors with `isCantonProtocolError(error, ...codes)`, not `instanceof`: it checks a registered
symbol brand, so an error from another copy of the package (two versions, or a bundled copy) is
recognised.

### Not here

- **Signing.** Private keys stay with the wallet (Privy, a KMS, a hardware key); this package only
  verifies.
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
