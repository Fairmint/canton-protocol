# @fairmint/canton-protocol

The Canton code shared by [`@fairmint/canton-node-sdk`](https://github.com/Fairmint/canton-node-sdk)
and [`@fairmint/canton-privy-sdk`](https://github.com/Fairmint/canton-privy-sdk): the data formats
and cryptography the Canton protocol defines, and the token-standard commands a Canton wallet signs.
It runs unchanged in Node and in browsers.

## Rules

> **Logically shared Canton code that does not fit naturally in canton-node-sdk or canton-privy-sdk
> belongs here, provided it stays a lightweight, browser-safe dependency: protocol formats and
> hashes, I/O-free algorithms over caller-supplied callbacks, and shared Canton and token-standard
> reading that is neither node-sdk- nor Privy-specific. Code that does I/O, holds state of its own,
> or is specific to Privy or an application does not.**

Splice, Amulet and DA Utility Registry knowledge is welcome where every consumer reads it the same
way (the CIP-56 token standard, the registry's command shapes); which of those commands an
application allows, and what it shows, stays with the application. These rules are the package's
reason to exist. CI enforces each one it can and review covers the rest; a change that needs to
break one needs an owner decision first.

| Rule                                                                                                                                                                                                                                             | Enforced by                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Browser-safe.** No `node:` or Node built-in imports, no `Buffer`, no `process`, no CommonJS in `src/`, no top-level await.                                                                                                                     | `npm run check:browser` (parses every built file), `npm run check:bundle` (bundles each entry point for `platform=browser` and runs it in a V8 context without Node globals), ESLint on `src/`                                                        |
| **No I/O.** No `fetch`, sockets, storage, timers or module state. Clients stay in canton-node-sdk; anything that needs the network takes a caller-supplied callback or its answer.                                                               | `npm run check:browser` (the I/O and timer globals, and module-level `let`/`var`); review (mutable objects behind a module-level `const`)                                                                                                             |
| **Very few dependencies.** `@noble/hashes` and `@noble/curves` (Ed25519) at runtime, plus, for `./transaction` alone, `@canton-network/core-tx-hashing` and the `core-ledger-proto` it pins; each exact-pinned. Adding one is an owner decision. | `npm run check:deps` (also: only `dist/transaction.js` imports `@canton-network/*`, and `core-ledger-proto` is the version core-tx-hashing pins)                                                                                                      |
| **Portable.** Every entry point ships an ESM build and a CommonJS build generated from the same source; `require()` never depends on Node's require(esm).                                                                                        | `npm run check:require` (requires each entry point with require(esm) turned off and checks real vectors), `npm run check:pack` (both builds export the same API), `npm run check:deps` (the CommonJS build requires only packages that ship CommonJS) |
| **Small.** Each entry point stays under its gzip budget (see [Entry points](#entry-points)).                                                                                                                                                     | `npm run check:size` (bundles each entry point for `platform=browser`, minified, and gzips it)                                                                                                                                                        |
| **Streamlined.** Each module serves a consumer today. No speculative modules, no compatibility shims.                                                                                                                                            | Review                                                                                                                                                                                                                                                |
| **Shared, not specific.** Code for more than one consumer (canton-node-sdk, canton-privy-sdk, canton-explorer), with nothing Privy-, node-sdk- or application-specific: no policy defaults, prompt copy or an application's own templates.       | Review                                                                                                                                                                                                                                                |

`@canton-network/core-tx-hashing` (the prepared-transaction hash) lives behind its own entry point,
`./transaction`, which the root never re-exports (`check:pack`), so the rest of the package stays
this small. The root leaves out `./token-standard` too, which would make it half again as large.

## Install

```bash
npm install @fairmint/canton-protocol
```

MIT-licensed. The light entry points (`./party`, `./signature`, `./topology` and the root) depend on
`@noble/hashes` (SHA-256) and, for `./signature` and the root, `@noble/curves` (Ed25519, where
WebCrypto has none; same author, and `@noble/hashes` is its only dependency); `./daml` and
`./token-standard` have none. `./transaction` adds `@canton-network/core-tx-hashing` 2.0.0 and
`@canton-network/core-ledger-proto` 1.19.0 (Apache-2.0, Digital Asset), which bring
`@protobuf-ts/runtime` and `@protobuf-ts/runtime-rpc` (core-ledger-proto asks for `^2.11.1`). Each
direct dependency is pinned to an exact version. npm installs all of them with the package; a
bundler includes the `@canton-network` packages only when you import `./transaction`.

## Using it

- **ESM and CommonJS.** `import` gets the ESM build (`dist/`), `require()` the CommonJS build
  (`dist/cjs/`), through the `import` and `require` conditions of `exports`. The CommonJS build
  never loads an ES module, so it does not depend on Node's require(esm): it works where a host runs
  Node with require(esm) turned off (`--no-require-module`), where a CommonJS consumer of an
  ESM-only package fails at load with `ERR_REQUIRE_ESM` (canton-node-sdk 0.0.301 took a Vercel
  deployment down that way), and under loaders that do not implement require(esm) (Jest's CommonJS
  mode). It inlines what it uses from `@noble/hashes` 2 and `@noble/curves` 2, which are ESM-only
  (SHA-256, and the Ed25519 verify with its SHA-512); `./transaction` requires the CommonJS builds
  the `@canton-network` packages ship. Both builds come from the same source and have no module
  state, and errors are matched by a brand, so a process that loads both (an ESM app importing the
  package beside a CommonJS dependency requiring it) works: `isCantonProtocolError` from either
  recognises an error from the other, though `instanceof` across the two builds does not.
  `"sideEffects": false` lets bundlers keep only what you use.
- **Node.** 20.19 or later (`engines.node`, the floor of `@noble/hashes` 2), through `import` and
  `require` alike. Node 20 and early 22 releases mark WebCrypto Ed25519 as experimental and print a
  one-time `ExperimentalWarning`; the results are correct, and Node 24 prints none. CI runs the full
  suite on Node 22 and 24, and on Node 20.19.0 checks that every entry point loads through `import`
  and `require`, with require(esm) turned off as well, and that the browser bundles verify a real
  signature with that Node's WebCrypto.
- **TypeScript.** Any `module` and `moduleResolution` resolves the types: `node16`, `nodenext` and
  `bundler` through `exports` (a CommonJS project on `node16` gets the CommonJS declarations), and
  `node10` (TypeScript 5's default for `module: commonjs`) through `typesVersions`. The declarations
  name the global `AbortSignal`, so include `lib: ["DOM"]` or `@types/node` (or set `skipLibCheck`).
- **Browsers.** The code is ES2022 (BigInt, class fields). `./topology` needs `atob`, `btoa` and
  `Object.hasOwn`, which `@noble/hashes` 2 calls while its module loads; `./party` and the root also
  need `AbortSignal` with `reason` (discovery): Chrome 93+, Firefox 92+, Safari 15.4+. `./signature`
  verifies with WebCrypto Ed25519 (`globalThis.crypto.subtle`) where the platform has it (Chrome
  137+, Firefox 129+, Safari 17+, Node 20.19+, and in a browser only in a secure context: HTTPS or
  `localhost`), and with `@noble/curves`' Ed25519 everywhere else (older browsers, plain HTTP, React
  Native), with the same results. `./transaction` needs `crypto.subtle.digest` (SHA-256, in every
  current browser, again only in a secure context), `atob`, and global `TextEncoder` and
  `TextDecoder`, which its protobuf runtime reads as soon as the module loads: without them
  importing `./transaction` throws a `ReferenceError`. Without `crypto.subtle.digest`,
  `verifyPreparedTransaction` and `hashPreparedTransaction` reject with `UNSUPPORTED`, and the
  message names the fix.
- **Bytes from another realm** (an iframe, `node:vm`, a jsdom or happy-dom test environment) are
  accepted wherever a `Uint8Array` is: the check is the one `@noble/hashes` makes, not `instanceof`.
- **React Native.** The subpaths resolve through package `exports`, which Metro reads by default
  from React Native 0.79; older Metro needs `unstable_enablePackageExports` or the root import. The
  code needs global `atob` and `btoa` (Hermes has them from React Native 0.74). React Native has no
  `crypto.subtle`: `verifyCantonHashSignature` and `verifyEd25519Signature` need no polyfill (they
  fall back to `@noble/curves`), but `verifyPreparedTransaction` and `hashPreparedTransaction` need
  one that provides SHA-256 `digest`. A `crypto.subtle.digest` that answers SHA-256 alone is enough
  for the hash (tested with `@noble/hashes`' `sha256` behind it; the hash runs inside
  core-tx-hashing, which calls `globalThis.crypto.subtle.digest` itself and takes no injected
  digest). `./transaction` also needs global `TextEncoder` and `TextDecoder` before it is imported.
- **Bundlers and frameworks** (Next.js, Vite, esbuild, webpack) need no configuration: the package
  imports no Node built-ins, and `./signature` and `./transaction` read `globalThis.crypto` only
  when called.
- **Next to wallet-sdk.** An app that installs `@canton-network/wallet-sdk` 1.7.0 (the latest today)
  next to canton-protocol gets two copies of `@canton-network/core-tx-hashing` and of
  `@canton-network/core-ledger-proto`: wallet-sdk exact-pins core-tx-hashing 1.2.0 and
  core-ledger-proto 1.17.0, canton-protocol pins 2.0.0 and 1.19.0 (hashing scheme V4 needs them). An
  app that bundles both pays about 50 KB gzipped more, the size of `./transaction`'s dependencies
  (core-ledger-proto's protobuf messages are most of it). It works correctly: canton-protocol uses
  its own copies, and nothing passes between the two (its API takes and returns bytes, base64 and
  plain objects, never a protobuf message or a core-tx-hashing value). An app that wants one copy
  can force it with npm `overrides` in its own `package.json`:

  ```json
  {
    "overrides": {
      "@canton-network/core-tx-hashing": "2.0.0",
      "@canton-network/core-ledger-proto": "1.19.0"
    }
  }
  ```

  That is at the app's own risk and not a recommendation: it moves wallet-sdk onto a major version
  of core-tx-hashing that Digital Asset has not tested it with. `npm run check:dedupe` (see
  [Development](#development)) watches for a wallet-sdk release that removes the split.

- **Jest** in CommonJS mode (the default, including the `ts-jest` preset) resolves the `require`
  condition and loads the CommonJS build: no transform or `transformIgnorePatterns` is needed
  (0.1.0, ESM only, needed both). Vitest needs no configuration either.

## Entry points

Each entry point is a separate module graph, tree-shakeable on its own. The root re-exports the
light entry points only: never `./transaction` or `./token-standard`. Within each build (ESM or
CommonJS) every entry point exports the same `CantonProtocolError` class (one shared module, not a
copy per entry).

<!-- check:size:start: `npm run size:update` writes the sizes and budgets in this block; `npm run check:size` fails when they differ from the measured ones. -->

| Import                                     | Holds                                                                                                                      | Gzipped  | Budget   |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | -------- | -------- |
| `@fairmint/canton-protocol/daml`           | Daml-LF value formats: contract IDs, ledger strings, numerics, template IDs, errors                                        | 1,055 B  | 1,310 B  |
| `@fairmint/canton-protocol/party`          | Ed25519 public keys, fingerprints, Canton hashes, party IDs and hints, discovery, errors                                   | 6,097 B  | 7,290 B  |
| `@fairmint/canton-protocol/signature`      | Ed25519 signature checks (WebCrypto, else @noble/curves), signature and DER key decoding, the external signer type, errors | 15,575 B | 19,470 B |
| `@fairmint/canton-protocol/token-standard` | Token-standard (CIP-56 V1 and V2), DA Utility Registry and Amulet commands read back; the CNTN builders, errors            | 6,145 B  | 7,270 B  |
| `@fairmint/canton-protocol/topology`       | Topology multi-hashes, the PartyToParticipant decoder, the onboarding check, participant UIDs, errors                      | 7,610 B  | 9,100 B  |
| `@fairmint/canton-protocol/transaction`    | The prepared-transaction hash, its metadata, its decoder and the verification (over core-tx-hashing), errors               | 50,177 B | 58,330 B |
| `@fairmint/canton-protocol`                | Everything in `./daml`, `./party`, `./signature` and `./topology` (not `./token-standard` or `./transaction`)              | 22,140 B | 27,680 B |

Sizes are for importing everything an entry point exports, its dependencies included: esbuild,
`platform=browser`, ESM, minified, then gzip level 9, as measured by `npm run check:size`. Importing
less costs less; these single named imports have budgets of their own:

| Named import                          | From               | Gzipped  | Budget   |
| ------------------------------------- | ------------------ | -------- | -------- |
| `isPartyHint`                         | `.`                | 163 B    | 210 B    |
| `verifyCantonHashSignature`           | `.`                | 15,403 B | 19,470 B |
| `isParticipantUid`                    | `.`                | 278 B    | 400 B    |
| `isContractId`                        | `./daml`           | 135 B    | 170 B    |
| `isPartyHint`                         | `./party`          | 163 B    | 210 B    |
| `isCantonProtocolError`               | `./signature`      | 176 B    | 220 B    |
| `isParticipantUid`                    | `./topology`       | 278 B    | 400 B    |
| `computeTopologyMultiHash`            | `./topology`       | 3,766 B  | 4,600 B  |
| `decodePartyToParticipantTransaction` | `./topology`       | 2,099 B  | 2,520 B  |
| `parseCantonTokenCommand`             | `./token-standard` | 4,134 B  | 4,800 B  |
| `targetsCantonToken`                  | `./token-standard` | 744 B    | 920 B    |
| `verifyPreparedTransaction`           | `./transaction`    | 49,001 B | 58,280 B |
| `decodePreparedTransaction`           | `./transaction`    | 43,143 B | 51,480 B |
| `isCantonProtocolError`               | `./transaction`    | 176 B    | 220 B    |

<!-- check:size:end -->

`verifyCantonHashSignature` alone leaves out SHA-256 (most of it is `@noble/curves`' Ed25519 verify
and its SHA-512), the topology functions alone leave out the key and party checks,
`decodePreparedTransaction` alone leaves out core-tx-hashing (only the protobuf messages), and the
token-standard reader alone leaves out the CNTN builders. `./transaction` is core-tx-hashing,
core-ledger-proto's generated protobuf messages (most of it) and the protobuf-ts runtime; its own
code (with the shared errors, encoding and party-ID modules) is about 5 KB minified. Each budget
sits about 25% above the size measured when it was set, and CI fails over it; raising one is a
review decision. The measured sizes must match the code exactly (esbuild and gzip are deterministic;
Node 22 and 24 measure the same bytes): after a change that moves them, run `npm run size:update`.
The single-import budgets catch a change that stops an entry point from tree-shaking (such as
dropping `"sideEffects": false`, which `check:pack` also requires).

## API

Every function is synchronous and pure except `discoverExternalParties`, which awaits the callbacks
you pass it, and `verifyCantonHashSignature`, `verifyEd25519Signature`, `verifyPreparedTransaction`
and `hashPreparedTransaction`, which await WebCrypto (the first two only where the platform has
Ed25519 in it). Every refusal is a [`CantonProtocolError`](#errors), except
`discoverExternalParties`', which are [`ExternalPartyDiscoveryError`](#errors). No function trims a
party hint or party ID.

### Canton hashes

A Canton hash is a SHA-256 multihash: `0x12 0x20` and the 32-byte digest. Key fingerprints and
topology transaction hashes (`multiHash`) are Canton hashes. Their canonical text is 68 lowercase
hex characters starting `1220`.

| Export                                                            | Does                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `isCantonHash(value): value is string`                            | Whether `value` is a Canton hash in canonical form.                                                                                                                                                                                                                                                                           |
| `decodeCantonHash(value: string \| Uint8Array): Uint8Array`       | The 34 bytes of a hash given as bytes, hex (either case) or base64/base64url, trimmed. These are the bytes an external party signs for a topology transaction (a prepared transaction's hash is 32 bytes; see [Signatures](#signatures)).                                                                                     |
| `normalizeCantonHash(value: string \| Uint8Array): string`        | The canonical hex of a hash given as bytes, hex or base64/base64url.                                                                                                                                                                                                                                                          |
| `computeCantonHash(purpose: number, content: Uint8Array): string` | Canton's hash of `content` for a hash purpose (11 a topology transaction, 55 a set of them, 12 a key fingerprint; any int32), canonical hex: the SHA-256 multihash of `int32be(purpose) ‖ content`. Synchronous; core-tx-hashing's `computeSha256CantonHash` is the async equivalent. `INVALID_INPUT` (`purpose`, `content`). |

### Ed25519 public keys

`Ed25519PublicKey` is `string | Uint8Array`: the raw 32-byte key or its DER X.509
SubjectPublicKeyInfo (44 bytes), as bytes, hex (either case, optional `0x`) or base64/base64url.
Every key is checked before use: a non-canonical encoding (y at or above the field prime), a y that
is not on the curve (no private key could sign for it, so a party ID built on it would be unusable)
and the eight small-order points are refused with `INVALID_INPUT`.

| Export                                     | Does                                                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `decodeEd25519PublicKey(key): Uint8Array`  | The raw 32-byte key (a copy), of a raw or DER key.                                                                 |
| `rawEd25519PublicKey(der): Uint8Array`     | The raw 32-byte key of a DER key only (also from `./signature`): a raw key is refused, for input that must be DER. |
| `encodeCantonPublicKey(key): string`       | Canton's encoding: DER SubjectPublicKeyInfo, standard base64.                                                      |
| `fingerprintEd25519PublicKey(key): string` | The key's Canton fingerprint: `1220` + hex(sha256(int32be(12) ‖ rawKey)), hash purpose 12.                         |

`CantonPublicKey` is the type of a key in all three forms Canton consumers use,
`{ der, raw, fingerprint }` (DER and raw as standard base64), as `CantonExternalSigner.publicKey`
holds it.

### Daml values

From `./daml` (and the root). The Daml-LF value formats a Canton ledger writes, checked as Daml-LF
defines them (`IdString.scala` in the Daml SDK). Pure checks: no I/O, no trimming, and nothing about
Splice or an application.

| Export                                                 | Does                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `isContractId(value): boolean`                         | A V1 contract ID as the Ledger API writes it: lowercase hex of `00`, a 32-byte discriminator and a 0- to 94-byte suffix (66 to 254 characters). The only version on DevNet and MainNet (checked 2 Dec 2026); another version is refused until it is seen on a network. |
| `isLedgerString(value): boolean`                       | A Daml-LF `LedgerString`, what a command, submission or workflow ID must be: 1 to 255 ASCII letters, digits and `._:-#/ `.                                                                                                                                             |
| `parseNumeric(value, scale = 10): DamlNumeric \| null` | `{ units, scale }`, the numeric as a `bigint` count of `10^-scale`, or null. Takes `-` optionally, no leading zeros, no exponent, and an optional point followed by 0 to `scale` digits (`7.`, as Daml-LF writes a `Numeric 0`); 38 digits of precision.               |
| `formatNumeric(units, scale = 10): string`             | The numeric as Daml-LF writes it, every digit of the scale after the point: `1.5000000000` at scale 10, `7.` at scale 0. `INVALID_INPUT` (`units` or `scale`) when out of range.                                                                                       |
| `parseTemplateId(value): DamlTemplateId \| null`       | `{ packageRef, moduleName, entityName }` of `#<package name>:<module>:<entity>` (`packageRef: { name }`) or `<package id>:<module>:<entity>` (`{ id }`, 64 lowercase hex), with dotted Daml-LF names of at most 1,000 characters; else null.                           |

Tested on every contract ID, command ID, numeric and template a Canton 3.5.10 and 3.6.4 participant
wrote in Digital Asset's vector set (`test/fixtures/da-tx-hashing`, read back with
`@canton-network/core-tx-visualizer`), and on Daml-LF's limits.

Types: `DamlNumeric`, `DamlTemplateId`.

### Party IDs

A party ID is `hint::namespace`, a Daml-LF Party (at most 255 characters of ASCII letters, digits,
space, `:`, `-` and `_`). An external party's namespace is its key's fingerprint. The hint follows
Canton's own rules only: a Daml-LF Party of at most 185 characters without `::` (Canton's
`UniqueIdentifier`; 255 less 68 for the fingerprint and 2 for `::`), and no trailing `:`, which
would run into the separator. A hint is public and permanent on the ledger: never a name, email or
other personal data. Any stricter naming policy for new parties belongs to the application.

| Export                                            | Does                                                                                                            |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `MAX_PARTY_ID_LENGTH`                             | `255`.                                                                                                          |
| `MAX_PARTY_HINT_LENGTH`                           | `185`.                                                                                                          |
| `isPartyHint(value): value is string`             | Whether `value` can start a party ID: 1 to 185 Daml-LF Party characters, no `::`, no trailing `:`. Not trimmed. |
| `assertPartyHint(hint): void`                     | The same rule, throwing `INVALID_INPUT` with a message naming the rule the hint breaks. Not trimmed.            |
| `parsePartyId(value): ParsedPartyId \| null`      | `{ partyHint, namespace }` of a Daml-LF Party with exactly one `::`, else null.                                 |
| `readPartyNamespace(value): string \| null`       | `parsePartyId(value)?.namespace ?? null`.                                                                       |
| `buildExternalPartyId(hint, fingerprint): string` | `hint::fingerprint`; the hint must pass `assertPartyHint` (not trimmed), the fingerprint must be canonical.     |
| `assertPartyMatchesPublicKey(partyId, key): void` | Checks the party's namespace is the key's fingerprint.                                                          |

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
- Every error it throws is an `ExternalPartyDiscoveryError` (see [Errors](#errors)): `INVALID_INPUT`
  for a bad fingerprint or hint, `LIST_FAILED` or `LOOKUP_FAILED` for a callback failure (the
  original as `cause`), `INVALID_RESPONSE` for an unreadable answer, `ABORTED`. An
  `ExternalPartyDiscoveryError` with code `ABORTED` or `INVALID_RESPONSE` thrown by a callback
  passes through unchanged; any other error a callback throws is its failure.

Types: `DiscoverExternalPartiesInput`, `ExternalPartyDiscovery`, `ExternalPartyListing`,
`ExternalPartyEntry`, `ExternalPartyListAnswer`, `ExternalPartyLookupAnswer`, and the constant
`MAX_EXTERNAL_PARTY_LOOKUP_HINTS` (16).

### Signatures

`verifyCantonHashSignature({ hash, signature, publicKey }): Promise<boolean>`, from `./signature`
(or the root), checks an external party's Ed25519 signature over the hash it signed: with WebCrypto
where the platform has Ed25519 in `crypto.subtle`, otherwise with `@noble/curves`' Ed25519.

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
| `publicKey` | An `Ed25519PublicKey`, decoded by `decodeEd25519PublicKey`: non-canonical, off-curve and small-order keys are refused.                                                                                              |

- It resolves `true` when the signature verifies and `false` when it does not (another key, another
  hash, a tampered signature). A `false` is not an error: check the result, as the example does.
  Code moving from node-sdk's `assertCantonHashSignature`, which threw, must add that check, or it
  accepts any well-formed signature.
- It rejects, never resolves `false`, when an input is malformed: `INVALID_INPUT` for a hash that is
  not 32 bytes or a 34-byte Canton hash, a signature that is not 64 bytes, an unreadable encoding,
  or a key `decodeEd25519PublicKey` refuses or WebCrypto's `importKey` refuses with a `DataError`.
- It verifies with `@noble/curves` (strict RFC 8032 rules, `zip215: false`, as WebCrypto: an `S` of
  the group order or more is refused) when `globalThis.crypto.subtle` is missing, lacks `importKey`
  or `verify`, or has no Ed25519. Any other failure of `importKey`, and any failure of `verify`
  other than the spec's `OperationError` or `DataError` (which resolve `false`), counts as no
  Ed25519: a partial `crypto.subtle` polyfill falls back too, never answering for a bad key or
  signature. It never rejects with `UNSUPPORTED` (before 0.8.0 it did, in each of these cases).
- The hash is verified as given: the signature over a 32-byte digest does not verify against the
  34-byte Canton hash that wraps it.

Types: `VerifyCantonHashSignatureInput`.

The other signature exports, from `./signature` (or the root):

| Export                                                      | Does                                                                                                                                                                                                         |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `verifyEd25519Signature({ message, signature, publicKey })` | The same check over any message bytes (a `signMessage` payload, for instance): resolves `true` or `false`, rejects `INVALID_INPUT` (the message not bytes, a malformed signature or key), not `UNSUPPORTED`. |
| `decodeEd25519Signature(value): Uint8Array`                 | The 64 bytes of a raw Ed25519 signature given as bytes, hex (either case, optional `0x`) or base64/base64url, trimmed; `INVALID_INPUT` otherwise. The decoder both verify functions use.                     |
| `rawEd25519PublicKey(der): Uint8Array`                      | See [Ed25519 public keys](#ed25519-public-keys).                                                                                                                                                             |

`CantonExternalSigner` (a type only, no code) is the external signer canton-privy-sdk,
canton-node-sdk and wallets share: `publicKey: CantonPublicKey`,
`signPreparedTransaction(request, { signal })` and `signTopology(request, { signal })`, each
resolving the raw 64-byte signature as standard base64. An implementer signs only what it has
checked: it recomputes the hash (`hashPreparedTransaction` or `verifyPreparedTransaction`) or
multi-hash (`verifyPartyOnboardingTopology`) from the bytes, compares it with the participant's, and
checks the content against the request's `expected`. When `expected` (or a field of it) is absent: a
prepared transaction must act as exactly one party whose namespace is the signer's fingerprint, and
its `commandId` and `synchronizerId` are reported, not compared; a topology must host the party on
the implementer's configured participant with `CONFIRMATION`, threshold 1 and the default key
usages, and with no configured participant the signer refuses. Types:
`SignPreparedTransactionRequest`, `SignTopologyRequest`, `VerifyEd25519SignatureInput`.

### Topology

From `./topology` (or the root). An external party is onboarded with topology transactions the
participant generates (`/v2/parties/external/generate-topology`) and their multi-hash, which the
party's key signs. Never sign the participant's word for either: check the transactions against what
you asked for and sign the multi-hash recomputed from them.

| Export                                               | Does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `computeTopologyMultiHash(transactions): string`     | Canton's multi-hash of topology transactions (the `UntypedVersionedMessage` bytes, each given as bytes or as the JSON API's base64), canonical hex: `cantonHash(11, bytes)` per transaction (hash purpose 11), deduplicated, sorted by hex, then `cantonHash(55, int32be(n) ‖ (int32be(34) ‖ hash)*)`. `INVALID_INPUT` for an empty list or a transaction that is neither non-empty bytes nor canonical padded standard base64. The same hash as core-tx-hashing's `computeTopologyMultiHash` (a test checks every run), but synchronous, as hex, and without its protobuf bundle. |
| `computeTopologyMultiHashFromHashes(hashes): string` | The same multi-hash from the transactions' own hashes (`computeCantonHash(11, transaction)`, each as bytes, hex or base64), for a caller that holds the hashes and not the transactions. Deduplicated like the transactions. `INVALID_INPUT` (`hashes`, `hashes[i]`).                                                                                                                                                                                                                                                                                                              |
| `verifyPartyOnboardingTopology(input)`               | Checks a generated onboarding topology against an expectation and, when given, the participant's multi-hash; returns `{ multiHash }`, the recomputed canonical hex (what the party signs).                                                                                                                                                                                                                                                                                                                                                                                         |
| `decodePartyToParticipantTransaction(transaction)`   | Reads one `PartyToParticipant` topology transaction (strict padded standard base64, as the JSON API returns it, or its bytes): its party, threshold, hosting participants and the party's signing keys. Checks the encoding only, never the content: use it to learn what a transaction states (the party ID a wallet did not send), and `verifyPartyOnboardingTopology` before signing.                                                                                                                                                                                           |
| `isParticipantUid(value): value is string`           | Whether `value` is a participant's unique identifier as a topology names it: `name(:name)*::1220<64 lowercase hex>`, at most 255 characters, without the `PAR::` prefix.                                                                                                                                                                                                                                                                                                                                                                                                           |

```ts
import { verifyPartyOnboardingTopology } from '@fairmint/canton-protocol/topology';

const { multiHash } = verifyPartyOnboardingTopology({
  transactions: topology.topologyTransactions, // the participant's answer
  multiHash: topology.multiHash, // optional: bytes, hex (either case) or base64
  expected: {
    partyId, // hint::fingerprint of publicKey
    publicKey: publicKeyBase64, // the party's only signing key, raw or DER
    threshold: 1,
    participants: [{ participantUid, permission: 'CONFIRMATION' }], // the exact set, any order
    keyUsages: ['NAMESPACE', 'PROTOCOL', 'PROOF_OF_OWNERSHIP'], // the exact set
  },
});
// Sign multiHash, not the participant's.
```

`verifyPartyOnboardingTopology` checks, in order, and throws at the first failure, with `field`
naming what is refused (never a value):

1. `expected` and `multiHash` are well formed, otherwise `INVALID_INPUT` (`field` `expected.*` or
   `multiHash`): the key passes `decodeEd25519PublicKey`, the party's namespace is its fingerprint,
   `threshold` is a positive integer, `participants` has at least one entry, each a participant UID
   (no duplicates) with a `ParticipantPermission` (`SUBMISSION`, `CONFIRMATION`, `OBSERVATION`),
   `keyUsages` has at least one `SigningKeyUsage` (`NAMESPACE`, `SEQUENCER_AUTHENTICATION`,
   `PROTOCOL`, `PROOF_OF_OWNERSHIP`) and no duplicates, and `multiHash`, when given, passes
   `decodeCantonHash`. `transactions` that is not an array is `INVALID_INPUT` too.
2. Exactly one transaction, the shape Canton 3.4 and later generate, otherwise `UNEXPECTED`
   (`transactions`). The three-transaction shape of Canton 3.3 and earlier is refused.
3. The transaction decodes, otherwise `UNDECODABLE`: strict padded standard base64 of an
   `UntypedVersionedMessage` of version 30 or 31 holding a `TopologyTransaction` whose mapping is a
   `PartyToParticipant`, encoded canonically (fields ascending, each with its known wire type,
   singular fields once and never at their default, minimal varints, packed `usage`, no trailing
   bytes, strings in printable ASCII). v30's `onboarding` flag and the deprecated key `scheme` are
   refused.
4. Its content is the expectation, otherwise `UNEXPECTED`, with `field` the first that differs:
   `operation` (`ADD_REPLACE`), `serial` (1), `party`, `threshold`, `participants` (the exact set,
   then `participants[i].participantUid`, `.permission`, and in v31 `.state`, which must be
   `ACTIVE`), `partySigningKeys` (present), `partySigningKeys.threshold` (1),
   `partySigningKeys.keys` (exactly one), and that key's `format` (DER SubjectPublicKeyInfo),
   `keySpec` (`EC_CURVE25519`), `publicKey` and `usage` (the exact set).
5. When `multiHash` is given, the recomputed multi-hash is it, otherwise `HASH_MISMATCH`
   (`multiHash`). Without it nothing is compared: sign the returned one.

What the protocol fixes for an external party is built in: `ADD_REPLACE`, serial 1 (a new party),
one Ed25519 key with key threshold 1, `ACTIVE` hosting. What varies by application is passed in: the
hosting participants and their permissions, the threshold and the key usages. A length cap on the
transactions is the caller's.

`decodePartyToParticipantTransaction` decodes exactly what `verifyPartyOnboardingTopology` does
(step 3 above, the same strict canonical encoding) and returns a
`DecodedPartyToParticipantTransaction`, the enum values as Canton's numbers:

```ts
import { decodePartyToParticipantTransaction } from '@fairmint/canton-protocol/topology';

const decoded = decodePartyToParticipantTransaction(topology.topologyTransactions[0]);
decoded.party; // 'alice::1220…'
decoded.threshold; // the confirmation threshold
decoded.participants; // [{ participantUid, permission, state? }]
decoded.partySigningKeys; // { keys: [{ format, publicKey, usage, keySpec }], threshold } or undefined
```

| Field                             | Holds                                                                                                                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `protoVersion`                    | `30` or `31`, the `UntypedVersionedMessage` version.                                                                                                                                                   |
| `operation`, `serial`             | `TopologyChangeOp` (1 `ADD_REPLACE`, 2 `REMOVE`) and the serial.                                                                                                                                       |
| `party`, `threshold`              | The party ID, as the mapping states it, and the confirmation threshold.                                                                                                                                |
| `participants[]`                  | `participantUid` (no `PAR::` prefix), `permission` (1 `SUBMISSION`, 2 `CONFIRMATION`, 3 `OBSERVATION`), and in v31 `state` (4 `ACTIVE`).                                                               |
| `partySigningKeys` (when present) | `keys[]`, each `format` (4 DER SubjectPublicKeyInfo), `publicKey` (bytes in that format), `usage` (`SigningKeyUsage` numbers, encoded order) and `keySpec` (1 `EC_CURVE25519`); and their `threshold`. |

It throws a `CantonProtocolError` with `field` `transaction`: `INVALID_INPUT` for anything but a
string or bytes, `UNDECODABLE` for a string that is not strict base64 or for bytes that are not a
canonical version 30 or 31 `PartyToParticipant` transaction. Bytes are copied, a Node `Buffer`
included: the result never shares the caller's buffer. Unlike the module's other results, it is not
frozen: each call returns a fresh value the caller owns.

Types: `VerifyPartyOnboardingTopologyInput`, `PartyOnboardingTopologyExpectation`,
`HostingParticipantExpectation`, `VerifiedPartyOnboardingTopology`, `ParticipantPermission`,
`SigningKeyUsage`, `DecodedPartyToParticipantTransaction`, `DecodedHostingParticipant`,
`DecodedTopologySigningKey`.

### Prepared transactions

From `./transaction` only (the root never re-exports it). A participant prepares a transaction for
an external party (`/v2/interactive-submission/prepare`) and returns it with its hash, which the
party's key signs. Never sign the participant's word for the hash: recompute it from the transaction
bytes, and check that the transaction acts for whom, under which command and on which synchronizer
you asked.

`verifyPreparedTransaction(input): Promise<VerifiedPreparedTransaction>` recomputes the hash with
[`@canton-network/core-tx-hashing`](https://www.npmjs.com/package/@canton-network/core-tx-hashing)
(hashing schemes V2, V3 and V4, over WebCrypto SHA-256), compares it with the participant's when
given, then reads the transaction's metadata and compares it with `expected`.

| Export                                           | Does                                                                                                                                                                                                                                      |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HASHING_SCHEMES`                                | `['HASHING_SCHEME_VERSION_V2', 'HASHING_SCHEME_VERSION_V3', 'HASHING_SCHEME_VERSION_V4']`, frozen: the schemes this package hashes, the ones core-tx-hashing hashes. V4 (Canton 3.6) adds external calls. `HashingScheme` is one of them. |
| `hashPreparedTransaction(transaction, scheme)`   | `Promise<string>`: the hash (64 lowercase hex) of a transaction given as bytes or canonical base64. It checks nothing about the content: use `verifyPreparedTransaction` to compare the metadata with your request too.                   |
| `decodePreparedTransactionMetadata(transaction)` | The metadata a transaction states, read without hashing (`INVALID_INPUT`, `UNDECODABLE`). It proves nothing alone: hash the same bytes before acting on it.                                                                               |
| `decodePreparedTransaction(transaction)`         | Its metadata, root nodes, input contracts and external calls, read without hashing, as below.                                                                                                                                             |
| `verifyPreparedTransaction(input)`               | Both, against `expected`, as below.                                                                                                                                                                                                       |

```ts
import { verifyPreparedTransaction } from '@fairmint/canton-protocol/transaction';

// Refuse an answer that names another scheme than the one you asked for (a downgrade to V2, which
// carries no maxRecordTime) before verifying.
if (prepared.hashingSchemeVersion !== requestedScheme) throw new Error('hashing scheme downgrade');
const { hash, metadata } = await verifyPreparedTransaction({
  preparedTransaction: prepared.preparedTransaction, // the participant's base64
  hashingScheme: requestedScheme, // the scheme you asked to prepare under, never the answer's
  hash: prepared.preparedTransactionHash, // optional; 32 bytes: hex (either case) or base64
  expected: { actAs: [partyId], commandId, synchronizerId }, // what you asked to prepare
});
// Sign hash, not the participant's. metadata: { actAs, commandId, synchronizerId,
// preparationTimeMicros, maxRecordTimeMicros? } for your own checks (times, expiry).
```

| Input                     | Accepts                                                                                                                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preparedTransaction`     | The JSON API's `preparedTransaction`: canonical padded standard base64 of a `PreparedTransaction`, as the participant writes it (base64url or whitespace is refused), or its bytes. |
| `hashingScheme`           | One of `HASHING_SCHEMES` (V2, V3 or V4): the scheme you asked to prepare under. Refuse an answer whose `hashingSchemeVersion` differs first.                                        |
| `hash`                    | Optional. The participant's `preparedTransactionHash`: 32 bytes, as bytes, hex (either case) or base64/base64url, trimmed. Without it nothing is compared: sign the returned hash.  |
| `expected.actAs`          | The parties the transaction must act as: party IDs, the exact set (any order, no duplicates).                                                                                       |
| `expected.commandId`      | The command ID you asked for.                                                                                                                                                       |
| `expected.synchronizerId` | The synchronizer you asked for. The transaction names the same id or its physical form, `<id>::<protocol version>-<serial>`, as a participant writes it.                            |

It checks, in order, and rejects at the first failure, with `field` naming what is refused (never a
value):

1. The inputs are well formed, otherwise `INVALID_INPUT` (`field` `preparedTransaction` when it is
   not bytes or a string, `hashingScheme`, `hash` or `expected.*`).
2. `globalThis.crypto.subtle.digest` exists, otherwise `UNSUPPORTED`, with a message naming the fix
   (a `crypto.subtle.digest` polyfill).
3. core-tx-hashing hashes the transaction, otherwise `UNDECODABLE` (`preparedTransaction`), with its
   `TxHashingError` as `cause` (its `code`, such as `DECODE_FAILED`, `UNKNOWN_FIELD` or
   `FIELD_NOT_COVERED_BY_SCHEME`, and `path`; the message names the code). It refuses bytes that are
   not canonical standard base64 or not a `PreparedTransaction`, an unknown field (the hash would
   not cover it), a node or Daml-LF version or a field the scheme does not cover (such as
   `maxRecordTime` under V2), and a transaction over its traversal limits. Any other failure while
   hashing is the platform's: `UNSUPPORTED`, with its error as `cause`.
4. When `hash` is given, the recomputed hash is it, otherwise `HASH_MISMATCH` (`hash`).
5. The metadata names `expected`, otherwise `UNEXPECTED`, with `field` the first that differs:
   `actAs`, `commandId`, then `synchronizerId`.

It resolves `{ hash, metadata }`, frozen: the recomputed hash as 64 lowercase hex characters (the
bytes the party signs) and the metadata as the transaction states it, with `preparationTimeMicros`
(`0n` when unset) and `maxRecordTimeMicros` (only when set, so only under V3 or V4) in signed
microseconds since the epoch as `bigint`. Both are `uint64` fields that the participant fills with a
signed int64, and the hash (core-tx-hashing, like Canton) reads them as int64, so they are read as
int64 here too: a value with the high bit set is reported as negative (before 1970), the time the
hash commits to.

A matching hash and subject do not make a transaction safe to sign. The transaction's nodes (its
ledger effects), its input contracts, `mediatorGroup` and `transactionUuid` are not compared with
anything: the participant is trusted for them. The function hashes under the scheme you pass and
never compares it with the participant's `hashingSchemeVersion`: pass the scheme you asked for and
refuse an answer that names another, or a participant can downgrade V3 or V4 to V2, which carries no
`maxRecordTime`, so the transaction has no ledger-enforced expiry. (A V4 transaction with an
external call cannot be hashed as V3: core-tx-hashing refuses its Daml-LF version.) Time windows, an
expiry against `maxRecordTimeMicros`, the scheme to ask for and a length cap are the application's
policy. Decoding is not bounded by core-tx-hashing's traversal limits, so cap the length of a
transaction from an untrusted participant before calling.

Types: `VerifyPreparedTransactionInput`, `PreparedTransactionSubject`,
`VerifiedPreparedTransaction`, `PreparedTransactionMetadata`, `HashingScheme`.

Tested against Digital Asset's full V2, V3 and V4 vector set (`test/fixtures/da-tx-hashing`: 67
transactions a Canton 3.5.10 participant prepared under V2 and V3 and 36 a Canton 3.6.4 participant
prepared under V4, with the hashes they returned, among them creates, consuming, non-consuming and
interface exercises, fetches, rollbacks, several roots, input and disclosed contracts,
`maxRecordTime`, external calls and a physical synchronizer id; and 22 one-byte mutations), with the
metadata, roots, input contracts and external calls cross-checked against
`@canton-network/core-tx-visualizer`'s decoder.

#### Decoding a prepared transaction

`decodePreparedTransaction(transaction): DecodedPreparedTransaction` reads what a transaction does,
so an application can show it or compare it with the commands it asked for. It takes the same bytes
or canonical base64 as `verifyPreparedTransaction` and returns, frozen:

- `metadata`: as `decodePreparedTransactionMetadata` reads it.
- `roots`: the root nodes in the transaction's order, each a `PreparedNode` by `kind`. A `create`
  has `contractId`, `packageName`, `templateId`, `argument`, `signatories` and `stakeholders`. An
  `exercise` has `contractId`, `packageName`, `templateId`, `interfaceId` (an interface choice
  only), `choice`, `consuming`, `argument` (the choice argument), `actingParties` and
  `externalCalls` (its own, in order; empty when none). A `fetch` has `contractId`, `packageName`,
  `templateId`, `interfaceId?` and `actingParties`. A `rollback` has nothing more. Children are not
  returned: the roots are what the submitter commands.
- `inputContracts`: the metadata's input contracts (disclosed ones among them), each with
  `contractId`, `packageName`, `templateId` and its create `argument`.
- `externalCalls`: every external call in the transaction, made by any exercise node, a root or a
  node below one (which `roots` does not return), in the order of the transaction's nodes. Empty
  when none.

External calls (hashing scheme V4, Canton 3.6) are calls an exercise made to an extension service of
the participant; the transaction carries their results so validators replay them, and the V4 hash
covers them. V2 and V3 cannot hash a transaction that has one (core-tx-hashing refuses it), so after
a V2 or V3 `verifyPreparedTransaction` the list is empty. Each is a `PreparedExternalCall`:
`extensionId` and `functionId` (never empty), then `config` (the hash of the extension's
configuration), `input` and `output` as lowercase hex, as Daml passes bytes to and from an external
call (`BytesHex`). The bytes may be empty: a Canton 3.6.4 participant prepares calls with an empty
`config` and `input`, although the proto calls them required. They are read, never interpreted: a
signer that does not show them should refuse a transaction whose `externalCalls` is not empty, and
one that shows them shows each call's extension, function, input and output.

Templates and interfaces are `PreparedIdentifier`s, `{ packageId, moduleName, entityName }`, by
package ID as the transaction names them. Arguments are `LedgerJsonValue`s in the Ledger JSON API's
encoding:

| Daml value                        | JSON                                                                                      |
| --------------------------------- | ----------------------------------------------------------------------------------------- |
| Record                            | An object, one key per field label (a field without a label or a repeated one is refused) |
| Variant, enum                     | `{ tag, value }`; the constructor as a string                                             |
| Optional                          | `null` or the value; `Some` of an optional wraps it: `[]`, `[[]]`, `[x]`, `[[x]]`         |
| List, text map, generic map       | An array; an object (a repeated key is refused); an array of `[key, value]` pairs         |
| Int64, numeric                    | A string: numerics exactly as the transaction writes them (scale kept, no trimming)       |
| Text, party, contract ID, boolean | A string; a string; a string; a boolean                                                   |
| Date, timestamp                   | `YYYY-MM-DD`; ISO-8601 UTC with 0, 3 or 6 fractional digits (Daml's range only)           |
| Unit                              | `{}`                                                                                      |

Keys are defined, not assigned, so a field labelled `__proto__` stays a field. It throws
`INVALID_INPUT` when the transaction is not bytes or a string, and `UNDECODABLE` (`field`
`preparedTransaction`) for bytes that are not a `PreparedTransaction` in canonical base64, a missing
transaction, a root naming no node or several, a repeated root, a node or input contract of an
unknown version or kind (any node, root or not, since it may hide an external call), an identifier,
contract ID, extension or function left empty, and a value it cannot write (including one deeper
than 101 levels, core-tx-hashing's default limit).

It proves nothing on its own: hash the same bytes (`verifyPreparedTransaction`) before acting on
what it reads. It knows no Splice, token standard or application: mapping nodes to commands, and any
limit on roots or input contracts, is the caller's. Like the hash, it is not bounded by length: cap
a transaction from an untrusted participant before calling.

Types: `DecodedPreparedTransaction`, `PreparedNode`, `PreparedInputContract`,
`PreparedExternalCall`, `PreparedIdentifier`, `LedgerJsonValue`.

### Token-standard commands

From `./token-standard` (not the root). The commands a Canton wallet signs for the CIP-56 token
standard (V1 and V2), the DA Utility Registry (CNTN) and Splice Amulet's lock release, read back
from a Ledger JSON API command, and the CNTN commands built from the registry's choice context.
canton-privy-sdk keys its approval prompts and command policies on the reader; which actions to
allow, and how to show them, stays with the application.

| Export                                                                  | Does                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parseCantonTokenCommand(command: unknown): CantonTokenCommand \| null` | The token action the command is, with every argument it signs bound (amounts, parties, accounts, instrument, times, holdings, the registry's choice context); null for any other command or shape. Throws nothing (a throwing getter or proxy reads as null).                                                    |
| `targetsCantonToken(command: unknown): boolean`                         | Whether the command names a template, interface or choice the reader reads, in any command kind and by package name or package ID: a command this is true of and the reader refuses is a token command in another form, never an ordinary one. Throws nothing.                                                   |
| `buildCntnRegistryCommand(options): CntnRegistrySubmission`             | The one command of a CNTN action (`options.type`, one of `CNTN_TOKEN_ACTIONS`), key for key as node-sdk 0.0.301's builders write it, with the registry's disclosed contracts (`debug*` fields dropped). `requestedAt` is required (the builder reads no clock). `INVALID_INPUT` when the reader would refuse it. |
| `hasInvisibleCharacters(value: string): boolean`                        | Whether the text holds a character an approval cannot show as signed (controls, separators, invisible and default-ignorable characters, unassigned and private-use code points, blank fillers).                                                                                                                  |

`CantonTokenAction` names the actions, which never change: `transfer`, `transfer.accept`,
`transfer.reject`, `transfer.withdraw`, `mintOffer.accept`, `mintOffer.reject`, `burn.request`,
`burn.cancel`, `preapproval.create`, `preapproval.remove`, `lock.release`, `allocation.allocate`,
`allocation.withdraw` and `allocation.execute`. `CantonTokenCommand` has one variant per action
(fields and variants are only ever added):

| Action                                                    | Reads                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `transfer`                                                | `TransferFactory_Transfer` on the V1 or V2 `TransferFactory` interface (`standard`). V1: `expectedAdmin`, sender and receiver parties. V2: `actors`, and `senderAccount`/`receiverAccount` (`{ owner, provider, id }`; `sender` and `receiver` are their owners). Both: `amount`, `instrumentId`, `requestedAt`, `executeBefore`, `inputHoldingCids`, `choiceContext`, `meta` and `memo`.                                                                   |
| `transfer.accept`, `transfer.reject`, `transfer.withdraw` | The V1 or V2 `TransferInstruction` choice: `standard`, `contractId`, `choiceContext`, and (V2) `actors`.                                                                                                                                                                                                                                                                                                                                                    |
| `allocation.allocate`                                     | `AllocationFactory_Allocate` on the V1 or V2 interface. V1: `expectedAdmin`, `settlement` (executor, reference, deadlines, `meta`), `transferLegId` and `transferLeg` (with its `meta`). V2: `actors`, `settlement` (executors, ID, reference, `meta`) and `allocation` (admin, authorizer account, transfer-leg sides with their `meta`, deadline, next-iteration funding, `committed`, `meta`). Both: `requestedAt`, `inputHoldingCids`, `choiceContext`. |
| `allocation.withdraw`, `allocation.execute`               | `Allocation_Withdraw` (V1, V2 with `actors`) and `Allocation_ExecuteTransfer` (V1; V2 settles through a settlement factory) on the `Allocation` interface: `standard`, `contractId`, `choiceContext`.                                                                                                                                                                                                                                                       |
| `mintOffer.accept`, `mintOffer.reject`                    | DA's `MintOffer`: `contractId` with the `choiceContext`, or with a bounded `reason`.                                                                                                                                                                                                                                                                                                                                                                        |
| `burn.request`, `burn.cancel`                             | DA's `AllocationFactory_RequestBurn` (`factoryId`, `expectedAdmin`, `holder`, `amount`, `instrumentId`, `reference`, times, `holdingCids`, `choiceContext`) and `BurnRequest_Cancel` (`contractId`).                                                                                                                                                                                                                                                        |
| `preapproval.create`, `preapproval.remove`                | DA's `TransferPreapproval` create (`operator`, `receiver`, `instrumentAdmin`, at most 10 distinct `instrumentIds`; none: every instrument) and `TransferPreapproval_Withdraw` (`contractId`, `actor`).                                                                                                                                                                                                                                                      |
| `lock.release`                                            | Amulet's `LockedAmulet_OwnerExpireLockV2` with its empty argument: `contractId`.                                                                                                                                                                                                                                                                                                                                                                            |

The reader keys on the interface (or template) by package name (`#package:Module:Entity`), as DA's
wallet SDK and node-sdk write it, and on the exact keys of each argument: optional fields the
standard allows (a V2 account's `provider`, a settlement's reference, a V2 allocation's deadline and
next-iteration funding) may be absent or null, and any other key is refused. Party IDs follow
`parsePartyId` with a hex namespace, contract IDs `isContractId`, amounts are positive
`parseNumeric` values (10 places), times are ISO 8601. Text it binds is bounded and must show as
signed (no `hasInvisibleCharacters`, Unicode NFC); an identifier also has no leading, trailing or
repeated space. A transfer's metadata holds nothing or its memo
(`splice.lfdecentralizedtrust.org/reason`, at most 280 characters). An allocation's metadata (V1 and
V2: the settlement's, each leg's, and the V2 allocation's own) is returned as signed
(`CantonTokenMetadata`, the standard has wallets copy it verbatim): at most 100 entries, each key an
identifier and each value bounded text (at most 512 characters, possibly empty), none with hidden
characters. Every other metadata is empty, including `extraArgs.meta` and a burn's. A V2 account
must name its `owner`. V2 `actors` and settlement executors are non-empty and at most 100. A V2
allocation's leg sides are at most 100, and empty only for an iterated settlement, as Splice's
`isValidAllocationSpecificationV2` requires: `nextIterationFunding` not null, possibly `{}` (nothing
reserved; the executors add each iteration's legs). Its amounts are zero or more, as the standard
allows; it reads as null when iterated settlement is off (absent or null as signed), never as `{}`.
The reader reads what the standard allows; whether to allow such an allocation (one that reserves
nothing, or whose legs the executors add later) is the application's policy. Choices no action names
(allocation cancels, allocation-instruction withdrawals, allocation requests) read as null.

`CantonRegistryChoiceContext` is the registry's answer for a choice, passed as it is:
`{ choiceContextData: { values? }, disclosedContracts }`; the builder copies the values, checks each
disclosed contract (a contract ID, a template ID when given, a blob, at most 100 and 2 MiB in all)
and drops the registry's `debug*`, `createdAt` and `domainId` fields. The registry's HTTP call stays
with the caller.

Constants: the interfaces and templates read (`TRANSFER_FACTORY_INTERFACE`,
`TRANSFER_INSTRUCTION_INTERFACE`, their `_V2_` forms, `ALLOCATION_FACTORY_INTERFACE`,
`ALLOCATION_INTERFACE`, their `_V2_` forms, `DA_MINT_OFFER_TEMPLATE`,
`DA_ALLOCATION_FACTORY_TEMPLATE`, `DA_BURN_REQUEST_TEMPLATE`, `DA_TRANSFER_PREAPPROVAL_TEMPLATE`,
`AMULET_LOCKED_AMULET_TEMPLATE`, `AMULET_OWNER_EXPIRE_LOCK_CHOICE`), `TRANSFER_REASON_META_KEY`,
`MAX_TRANSFER_MEMO_LENGTH`, `MAX_MINT_OFFER_REJECT_REASON_LENGTH`, `MAX_PREAPPROVAL_INSTRUMENTS`,
`MAX_TOKEN_LIST_LENGTH`, `BURN_REFERENCE_PATTERN` and `CNTN_TOKEN_ACTIONS`.

Types: `CantonTokenAction`, `CantonTokenCommand`, `CantonTokenCommandOf<A>`, `CantonInstrumentId`,
`CantonTokenAccount`, `CantonChoiceContextValues`, `CantonTokenMetadata`, `CantonSettlementV1`,
`CantonTransferLegV1`, `CantonSettlementV2`, `CantonAllocationSpecificationV2`,
`CantonTransferLegSideV2`, `CantonLedgerCommand`, `CantonDisclosedContract`,
`CantonRegistryChoiceContext`, `BuildCntnRegistryCommandOptions`, `CntnRegistrySubmission`.
`CantonLedgerCommand` and `CantonDisclosedContract` are the Ledger JSON API v2 shapes CIP-0103
carries.

Tested against the commands DA's wallet SDK 1.7.0 (`@canton-network/core-token-standard-service`
2.4.0, Apache-2.0) and node-sdk 0.0.301 (MIT) build, generated by canton-privy-sdk with canned
registry answers (`test/fixtures/token-standard`): every fixture is classified as an action with its
arguments bound or as null, and `buildCntnRegistryCommand` is byte-identical to node-sdk's builders
for every CNTN action and reads back as the same command.

### Errors

`CantonProtocolError` has a `code` (`CantonProtocolErrorCode`), a `message`, a `field` naming the
input or decoded field a refusal is about (a path such as `expected.partyId` or
`partySigningKeys.keys[0].usage`, never a value), and a non-enumerable `cause`. Messages never echo
a party ID, key or hash. Its constructor is
`new CantonProtocolError(code, message, { cause?, field? })`.

| Code            | When                                                                                                                                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `INVALID_INPUT` | An input the caller passed is not valid: a key, hash, signature, fingerprint, hint, option, topology transaction list, prepared transaction, hashing scheme or expectation. `field` names it where it can. |
| `UNSUPPORTED`   | The platform lacks WebCrypto SHA-256 `digest` (the prepared-transaction hash). The signature checks fall back to `@noble/curves` instead.                                                                  |
| `UNDECODABLE`   | The bytes are not a canonical encoding of a supported message (a topology transaction, or a prepared transaction core-tx-hashing refuses).                                                                 |
| `UNEXPECTED`    | The bytes decode, but differ from the caller's expectation; `field` names the first difference.                                                                                                            |
| `HASH_MISMATCH` | The hash the caller was given is not the hash recomputed from the bytes.                                                                                                                                   |

`discoverExternalParties` throws `ExternalPartyDiscoveryError` instead (from `./party` or the root):
a `code` (`ExternalPartyDiscoveryErrorCode`), a `message`, a `partyId` for a failed, aborted or
unreadable lookup, and a non-enumerable `cause`; its constructor is
`new ExternalPartyDiscoveryError(code, message, { cause?, partyId? })` (a callback may throw one).

| Code                            | When                                                       |
| ------------------------------- | ---------------------------------------------------------- |
| `INVALID_INPUT`                 | The fingerprint or a hint the caller passed is not valid.  |
| `INVALID_RESPONSE`              | A callback answered something unreadable.                  |
| `ABORTED`                       | The caller's `signal` aborted discovery.                   |
| `LIST_FAILED` / `LOOKUP_FAILED` | The `listParties` / `findParty` callback failed (`cause`). |

Match errors with `isCantonProtocolError(error, ...codes)` and
`isExternalPartyDiscoveryError(error, ...codes)`, not `instanceof`: each checks a registered symbol
brand, so an error from another copy of the package (two versions, or a bundled copy) is recognised.

### Not here

- **Signing.** Private keys stay with the wallet (Privy, a KMS, a hardware key); this package only
  verifies.
- **Signing policy on prepared transactions.** Time windows, expiries, length caps and the scheme to
  ask for are the application's: `verifyPreparedTransaction` returns the metadata for them.
- **Ledger clients, party allocation, wallet logic.** These do I/O and stay in canton-node-sdk.
- **Token policy and prompts.** Which token actions a wallet or backend allows, its deadlines and
  what an approval shows are the application's (canton-privy-sdk's policies and describers):
  `./token-standard` only reads and builds the commands.

## Development

```bash
npm ci
npm run check
```

`npm run check` runs every check CI runs: typecheck, lint, format, tests, build, then `check:deps`
(the dependency allowlist, exact pins, and `@canton-network/*` imported by `./transaction` only),
`check:browser` (no Node built-ins, Node globals or I/O in either build; no CommonJS, module-level
`let`/`var` or top-level await in the ESM build), `check:bundle` (each entry point of each build
bundled for the browser runs real vectors in a V8 context without Node globals), `check:size` (the
gzip budgets, per entry point and per single named import, and the README's sizes matching them;
`npm run size:update` rewrites those), `check:pack` (the shipped files, `"sideEffects": false`,
`exports` and `typesVersions` pointing at them, and each entry point loading through `import` and
`require` with the same API) and `check:require` (each entry point loads and works through
`require()` in a Node with require(esm) turned off). `npm run build` writes both builds: `tsc` the
ESM one, then `scripts/build-cjs.mjs` the CommonJS one. It needs Node 22.12+ (Vitest 5).
[`AGENTS.md`](AGENTS.md) holds the conventions for changes.

`npm run check:dedupe` (after `npm run build`; it needs the npm registry, so `npm run check` leaves
it out) installs the packed package alone, then next to the latest `@canton-network/wallet-sdk` (or
the version given: `npm run check:dedupe -- 1.7.0`), and counts the copies of
`@canton-network/core-tx-hashing` and `@canton-network/core-ledger-proto`. It fails on a duplicate
canton-protocol causes: more than one copy in its own install, or, next to wallet-sdk, a copy that
wallet-sdk's exact pin of an older version does not explain (a range, a newer pin, a copy
canton-protocol's own tree uses). When the only extra copies come from wallet-sdk exact-pinning
older versions, as wallet-sdk 1.7.0 does today (see "Next to wallet-sdk" in [Using it](#using-it)),
it passes with a warning naming both versions and the cost: a GitHub `::warning::` annotation and a
job summary in CI. `.github/workflows/dedupe.yml` runs it weekly, on demand (with a wallet-sdk
version) and on pull requests that change the pins or the check. It is not a required check.

## Releasing

Every merge to `main` publishes. `.github/workflows/publish.yml` runs `npm run check`, then
`scripts/prepare-release.mjs` picks the version, and the workflow publishes it to npm through npm
trusted publishing (no token) and pushes its `v<version>` tag.

- **A patch is automatic.** When `package.json`'s version is already released, the merge publishes
  the next patch after the newest tag (0.8.0, then 0.8.1, 0.8.2, ...). The workflow writes that
  version into `package.json` in its own workspace only and never commits it back, so `package.json`
  on `main` may lag behind the newest patch; the git tags and npm are the record.
- **A minor or major version is a person's choice.** Set it in `package.json` (and its
  `CHANGELOG.md` entry) in the pull request; the merge publishes exactly that version. A prerelease
  (`1.2.0-beta.1`) publishes under the `next` dist-tag, and later merges publish its next candidate
  (`1.2.0-beta.2`), never a stable release.
- A version older than the newest tag is refused. A manual run of the workflow publishes only a new
  `package.json` version, never an automatic patch.
- Publishes run one at a time: merges that land during a publish wait in the queue (`queue: max`)
  rather than replace each other. GitHub does not guarantee the queue's order, so a run whose commit
  does not contain the newest release's commit publishes nothing: that merge already went out inside
  the later release.

The first publish needs one manual step: npm configures a trusted publisher in the package's own
settings, so the package must exist on npm before `publish.yml` can publish it. An owner publishes
0.1.0 by hand from the merged `main` (`npm run check`, then `npm publish --access public`), pushes
its tag (`git tag v0.1.0 && git push origin v0.1.0`; without it every later push to `main` tries to
publish 0.1.0 again and fails), then adds the GitHub trusted publisher on npmjs.com (repository
`Fairmint/canton-protocol`, workflow `publish.yml`). Every later version goes out through the
workflow.

## License

MIT, Fairmint.
