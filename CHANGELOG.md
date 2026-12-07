# Changelog

## 0.8.0

- `./signature` (and the root): `verifyCantonHashSignature` and `verifyEd25519Signature` verify
  without WebCrypto. Where `crypto.subtle` is missing or has no Ed25519 (React Native, older
  browsers, plain HTTP, a partial polyfill), they verify with `@noble/curves`' Ed25519 (strict RFC
  8032 rules, `zip215: false`) instead of rejecting with `UNSUPPORTED`; where WebCrypto has Ed25519
  nothing changes. New runtime dependency `@noble/curves` 2.4.0, exact-pinned, its Ed25519 module
  only (owner decision D2); it depends only on `@noble/hashes` 2.4.0, the version already pinned.
  The CommonJS build inlines it, as it does `@noble/hashes`. Cost: `./signature` is 15,575 B gzipped
  (was 2,326 B), the root 22,140 B (was 10,289 B); entries that do not import the verify functions
  are unchanged. React Native apps no longer need an Ed25519 polyfill for these two functions
  (prepared-transaction hashing still needs a SHA-256 `crypto.subtle.digest`).

## 0.7.0

- `./token-standard`: `parseCantonTokenCommand` reads the CIP-56 V2 iterated-settlement allocations
  DA's Utility Registry receives on DevNet (an AMM's `AllocationFactory_Allocate` with no leg sides,
  `nextIterationFunding` and its own metadata), which read as null before. An allocation's metadata
  (V1 and V2: the settlement's and each leg's; V2: the allocation's own) is no longer required to be
  empty: it is returned as signed, as the new `CantonTokenMetadata` (`meta` on `CantonSettlementV1`,
  `CantonTransferLegV1`, `CantonSettlementV2`, `CantonTransferLegSideV2` and
  `CantonAllocationSpecificationV2`; additive), bounded to 100 entries, identifier keys and text
  values of at most 512 characters with no hidden characters. A V2 allocation's `transferLegSides`
  may be empty when iterated settlement is on (`nextIterationFunding` not null, `{}` included), and
  funding amounts may be zero, as Splice's `isValidAllocationSpecificationV2` allows; no leg sides
  with iterated settlement off (null or absent funding), negative amounts, `extraArgs.meta`, burn
  metadata and transfer metadata beyond the memo stay refused. `nextIterationFunding` reads as null
  (iterated settlement off) or a map, `{}` included, never one for the other.

## 0.6.0

- New entry `./token-standard` (not re-exported from the root: about 6.0 KB gzipped, budget 7,270
  B): the token-standard commands a Canton wallet signs, moved from canton-privy-sdk (owner
  decisions D8 and D9) and extended. `parseCantonTokenCommand` reads a Ledger JSON API command as
  its `CantonTokenAction` with every signed argument bound: CIP-56 V1 and now V2 transfers and
  transfer-instruction accept/reject/withdraw (V2 `actors`, account-shaped sender and receiver), V1
  allocation allocate/execute/withdraw and V2 allocation allocate/withdraw, the DA Utility
  Registry's mint offers, burns and preapprovals, and Amulet's owner lock release. Optional fields
  the standard allows may be absent or null; unknown keys, unknown metadata keys and unbounded memos
  are refused. `targetsCantonToken`, `hasInvisibleCharacters`, the interface and template constants,
  and `buildCntnRegistryCommand`, the CNTN builders, byte-identical to node-sdk 0.0.301 (but
  `requestedAt` is required: the builder reads no clock); its refusals are `CantonProtocolError`
  `INVALID_INPUT` (canton-privy-sdk threw `INVALID_SIGNING_REQUEST`). The action names are
  canton-privy-sdk's frozen ones; `transfer.accept`, `transfer.reject`, `transfer.withdraw`,
  `allocation.*` gain `standard` (and `actors` in V2), `transfer` gains `senderAccount` and
  `receiverAccount` (V2), `allocation.allocate` becomes one variant per standard with its settlement
  and legs, and `allocation.withdraw` and `allocation.execute` gain `choiceContext`. Tested on the
  commands DA's wallet SDK 1.7.0 and node-sdk 0.0.301 build (`test/fixtures/token-standard`).
- Rules rewritten (owner decision D5): canton-protocol is the home for any logically shared Canton
  code that does not fit naturally in canton-node-sdk or canton-privy-sdk, provided it stays a
  lightweight, browser-safe dependency.

## 0.5.0

- `./transaction`: `decodePreparedTransaction` reads the external calls of a hashing-scheme V4
  transaction (Canton 3.6). An `exercise` root has `externalCalls`, its own; the decoded transaction
  has `externalCalls`, every call of any exercise node, a root or a node below one (which `roots`
  does not return), in the order of the nodes. Both are empty when there is none, so a signer that
  does not show them refuses a transaction whose `externalCalls` is not empty. Each is a
  `PreparedExternalCall`, `{ extensionId, functionId, config, input, output }`, the bytes in
  lowercase hex (possibly empty), never interpreted. New refusals as `UNDECODABLE`: an external call
  without its extension or function, and a node below the roots of an unknown version or kind (it
  may hide a call; roots were already refused). Tested on the five V4 external-call vectors (one
  with its call below the root) and their five mutations, cross-checked against
  `@canton-network/core-tx-visualizer`.

## 0.4.0

- New entry `./daml` (also re-exported from the root): the Daml-LF value formats a Canton ledger
  writes. `isContractId` (V1, lowercase hex: the only version on DevNet and MainNet),
  `isLedgerString` (command, submission and workflow IDs), `parseNumeric` and `formatNumeric` (units
  as `bigint`, Daml-LF's canonical form with every digit of the scale, `7.` at scale 0) and
  `parseTemplateId` (by package name or package ID). Types `DamlNumeric` and `DamlTemplateId`.
  canton-privy-sdk replaces its own contract-ID and numeric checks with them.

## 0.3.1

- `./transaction`: `decodePreparedTransaction(transaction)`, a prepared transaction (bytes or
  canonical base64) decoded into protocol terms: its metadata, its root nodes in order (`create`,
  `exercise`, `fetch` or `rollback`, with template, interface, choice, contract ID, parties and
  argument) and its input contracts with their create arguments. Values are in the Ledger JSON API
  encoding, numerics exactly as written. It throws `INVALID_INPUT` or `UNDECODABLE` (`field`
  `preparedTransaction`), and proves nothing alone: hash the same bytes before acting on it. Types
  `DecodedPreparedTransaction`, `PreparedNode`, `PreparedInputContract`, `PreparedIdentifier` and
  `LedgerJsonValue`. canton-privy-sdk reads the commands it shows and checks from it, so it no
  longer depends on core-ledger-proto itself.

## 0.3.0

Follows Digital Asset's `@canton-network` packages to their current versions.

- `./transaction`: over `@canton-network/core-tx-hashing` 2.0.0 and `core-ledger-proto` 1.19.0 (were
  1.2.0 and 1.17.0). `HASHING_SCHEMES` adds `HASHING_SCHEME_VERSION_V4` (Canton 3.6, external
  calls), which core-tx-hashing 2.0.0 hashes; tested on Digital Asset's 36 V4 participant vectors
  and 6 V4 mutations. A transaction given as bytes goes to core-tx-hashing as bytes (it was
  re-encoded to base64 first), copied once so the hash and the metadata read the same bytes. The
  `hashingScheme` refusal names every accepted scheme. A transaction given as base64 is decoded in
  one linear pass for its metadata. V2 and V3 hashes are unchanged (all 83 vectors).
- `./topology` (and the root): at parity with core-tx-hashing's topology hashing.
  `computeTopologyMultiHash` also takes each transaction as bytes and no longer caps the list at 64
  (Canton has no cap); its base64 decoding is one linear pass, so a very large transaction no longer
  exhausts memory. New `computeTopologyMultiHashFromHashes(hashes)`, the multi-hash from the
  transactions' own hashes (core-tx-hashing's `computeMultiHashForTopology`, hashed).
- `./party` (and the root): new `computeCantonHash(purpose, content)`, Canton's hash for any hash
  purpose, canonical hex (core-tx-hashing's `computeSha256CantonHash`, synchronous). Its hash is
  checked against core-tx-hashing 2.0.0's `computeTopologyMultiHash` on every test run (identical on
  the vectors and on random sets, with repeats). It stays this package's own, synchronous code:
  core-tx-hashing's is async and would bring its protobuf bundle (about 45 KB gzipped) into
  `./topology` and the root.

## 0.2.1

- `./topology` (and the root): `decodePartyToParticipantTransaction(transaction)`, the strict
  `PartyToParticipant` decoder `verifyPartyOnboardingTopology` runs, now public, with its types
  `DecodedPartyToParticipantTransaction`, `DecodedHostingParticipant` and
  `DecodedTopologySigningKey`. It takes the transaction as strict base64 (as the JSON API returns
  it) or bytes, and throws `UNDECODABLE` or `INVALID_INPUT` with `field` `transaction`.
  canton-privy-sdk's Wallet Gateway driver reads the party ID, hosting and keys from a generated
  topology transaction with it when the gateway sends no party ID.

## 0.2.0

The API canton-privy-sdk 1.0, its signers and canton-node-sdk code against, with the renames for 1.0
(no aliases: update the call sites).

- `./signature`: `verifyEd25519Signature({ message, signature, publicKey })`, the WebCrypto Ed25519
  check over any message bytes (a `signMessage` payload), resolving `true` or `false`;
  `decodeEd25519Signature`, the signature decoder both checks use (bytes, hex with an optional `0x`,
  base64/base64url); `rawEd25519PublicKey`, the raw key of a DER key only (also from `./party`); and
  the types `CantonExternalSigner`, `SignPreparedTransactionRequest`, `SignTopologyRequest` (the
  shared external signer, type only, with its `expected` fallbacks documented) and `CantonPublicKey`
  (`{ der, raw, fingerprint }`).
- `./transaction`: `HASHING_SCHEMES` (V2 and V3; V4 refused),
  `hashPreparedTransaction(transaction, scheme)`, and
  `decodePreparedTransactionMetadata(transaction)`. `verifyPreparedTransaction`'s `hash` is optional
  (without it nothing is compared; sign the returned hash), and the transaction and hash may be
  bytes. Without `crypto.subtle.digest` the `UNSUPPORTED` message names the fix: a
  `crypto.subtle.digest` polyfill (core-tx-hashing 1.2.0 calls `globalThis.crypto.subtle.digest`
  itself and takes no injected digest; a SHA-256-only shim over `@noble/hashes` is tested).
- `./topology`: `verifyPartyOnboardingTopology`'s `multiHash` is optional, and may be bytes.
- `./party`: `assertPartyHint(hint)`, throwing `INVALID_INPUT` with the rule the hint breaks.
- Renames and changes for 1.0:
  - `normalizeEd25519PublicKeyForCanton` is now `encodeCantonPublicKey`.
  - `assertPartyMatchesPublicKey` returns nothing (it returned the fingerprint; use
    `fingerprintEd25519PublicKey`).
  - No trimming of party hints anywhere: `buildExternalPartyId('  alice ', fp)` is `  alice ::<fp>`
    (it trimmed to `alice`), as `isPartyHint` and Canton read it. `discoverExternalParties` takes
    such hints and accepts such party IDs in a listing (it refused both).
  - Hash, key and signature inputs take `string | Uint8Array` throughout: `decodeCantonHash` and
    `normalizeCantonHash` take bytes, and keys may be hex.
  - `discoverExternalParties` throws `ExternalPartyDiscoveryError` (`isExternalPartyDiscoveryError`,
    codes `INVALID_INPUT`, `INVALID_RESPONSE`, `ABORTED`, `LIST_FAILED`, `LOOKUP_FAILED`, with
    `partyId`) and passes through only that type's `ABORTED` and `INVALID_RESPONSE` from a callback.
    `CantonProtocolError` loses those four discovery codes and `partyId`.
- Tests: Digital Asset's full V2/V3 prepared-transaction vector set (`canton-network/wallet`
  `daf3f2c`, Apache-2.0: 24 V2, 31 V3 and 12 held-out V3 transactions a Canton 3.5.10 participant
  prepared, with its hashes, and 16 mutations), the metadata cross-checked against
  `@canton-network/core-tx-visualizer`; RFC 8032 and node:crypto vectors for
  `verifyEd25519Signature`.
- The README no longer lists canton-explorer as a user (it does not use the package).

## 0.1.1

- A CommonJS build beside the ESM one: `require()` now gets `dist/cjs/` through the `require`
  condition of every `exports` entry, and never loads an ES module, so CommonJS consumers no longer
  depend on Node's require(esm). Where a host runs Node with require(esm) turned off, `require()` of
  0.1.0 failed at load with `ERR_REQUIRE_ESM`; that took down every route of a Vercel service that
  loads canton-node-sdk 0.0.301. The CommonJS build inlines the SHA-256 it uses from `@noble/hashes`
  2 (ESM-only) and requires the CommonJS builds of the `@canton-network` packages. `import` is
  unchanged.
- `main`, `types` and `typesVersions` name the CommonJS build. A CommonJS TypeScript project on
  `module: node16` now resolves the package (0.1.0 was refused with TS1479), and Jest in CommonJS
  mode loads it without a transform.
- `check:require` loads every entry point through `require()` with require(esm) turned off, in CI on
  Node 20.19.0, 22 and 24.

## 0.1.0

First release: the party-identity module, moved out of `@fairmint/canton-node-sdk`
(`src/external-parties`: keys, errors and discovery; not the naming policy in `hints.ts`, nor
`createExternalPartyDirectory`, which does I/O and stays in node-sdk) and the browser-safe parts of
its `utils/external-signing/canton-protocol.ts`, and replacing the copy in
`@fairmint/canton-privy-sdk` (its `src/internal/external-parties.ts`, since deleted), plus the
topology mechanisms of privy-sdk's onboarding check (`src/server/party-topology.ts`) and its
prepared-transaction hash check (`src/server/prepared-hash.ts`).

- Canton hashes: `isCantonHash`, `decodeCantonHash`, `normalizeCantonHash` (hex or base64/base64url
  SHA-256 multihashes).
- Ed25519 public keys: `decodeEd25519PublicKey`, `normalizeEd25519PublicKeyForCanton`,
  `fingerprintEd25519PublicKey`, taking a raw or DER key as base64 or bytes, and refusing a
  non-canonical, off-curve or small-order key.
- Party IDs: `isPartyHint`, `parsePartyId`, `readPartyNamespace`, `buildExternalPartyId`,
  `assertPartyMatchesPublicKey`, `MAX_PARTY_ID_LENGTH`, `MAX_PARTY_HINT_LENGTH`. Hints follow
  Canton's rules only (a Daml-LF Party of at most 185 characters, no `::`, no trailing `:`).
- Discovery over caller-supplied callbacks: `discoverExternalParties`,
  `MAX_EXTERNAL_PARTY_LOOKUP_HINTS`.
- Signature checks: `verifyCantonHashSignature({ hash, signature, publicKey })`, async over
  WebCrypto Ed25519 (no dependency), for a 34-byte Canton hash (topology) or a 32-byte
  prepared-transaction hash. Resolves `true` or `false`; malformed input rejects with
  `INVALID_INPUT`, a platform without WebCrypto Ed25519 (a partial `crypto.subtle` polyfill
  included) with `UNSUPPORTED`. Replaces node-sdk's `assertCantonHashSignature` (`node:crypto`) and
  privy-sdk's `verifyCantonEd25519Signature`.
- Topology: `computeTopologyMultiHash` (Canton's multi-hash of topology transactions, hash purposes
  11 and 55), `verifyPartyOnboardingTopology` (a strict decoder of the one `PartyToParticipant`
  transaction, proto v30 or v31, that Canton 3.4 and later generate for an external party, checked
  against the caller's expected party, key, threshold, hosting participants with their permissions
  and key usages, then the recomputed multi-hash compared with the participant's) and
  `isParticipantUid`, with the types `ParticipantPermission`, `SigningKeyUsage`,
  `PartyOnboardingTopologyExpectation`, `HostingParticipantExpectation`,
  `VerifyPartyOnboardingTopologyInput` and `VerifiedPartyOnboardingTopology`.
- Prepared transactions, from `./transaction` only: `verifyPreparedTransaction` recomputes a
  prepared transaction's hash under hashing scheme V2 or V3 with `@canton-network/core-tx-hashing`,
  compares it with the participant's, and checks the transaction's metadata against the caller's
  expected `actAs` (the exact set), `commandId` and `synchronizerId` (the id or its physical form),
  resolving the recomputed hash and the metadata (`actAs`, `commandId`, `synchronizerId`,
  `preparationTimeMicros`, `maxRecordTimeMicros`, signed microseconds read as int64 as the hash
  reads them), with the types `HashingScheme`, `PreparedTransactionMetadata`,
  `PreparedTransactionSubject`, `VerifyPreparedTransactionInput` and `VerifiedPreparedTransaction`.
- One error type, `CantonProtocolError`, matched by `isCantonProtocolError` through a registered
  symbol brand, and the same class from every entry point. It carries a `field` naming the input or
  decoded field a refusal is about (never a value), and the topology and prepared-transaction checks
  add the codes `UNDECODABLE`, `UNEXPECTED` and `HASH_MISMATCH`.

Packaging: ESM only (CommonJS consumers load it through Node's require(esm); no top-level await),
Node 20.19 or later, `@noble/hashes` 2.4.0 as the one runtime dependency of the light entry points,
and `@canton-network/core-tx-hashing` 1.2.0 with the `@canton-network/core-ledger-proto` 1.17.0 it
pins for `./transaction` only (owner decision). Entry points `@fairmint/canton-protocol/party`
(keys, hashes, party IDs, discovery, errors), `@fairmint/canton-protocol/signature`
(`verifyCantonHashSignature`, errors), `@fairmint/canton-protocol/topology` (multi-hashes, the
onboarding topology check, errors), `@fairmint/canton-protocol/transaction`
(`verifyPreparedTransaction`, errors) and the root, which re-exports the first three and never
`./transaction`, with `typesVersions` so TypeScript's `node10` resolution finds the subpath types.
Each entry point is tree-shakeable on its own: gzipped about 9.0 KiB (root), 5.7 KiB (`./party`),
2.1 KiB (`./signature`), 7.1 KiB (`./topology`) and 45.6 KiB (`./transaction`), dependencies
included, each held under a gzip budget checked in CI, as is one small named import per entry point
(tree-shaking within it). Published to npm with public access.

Changes from the node-sdk code it replaces: `ExternalPartyError` is `CantonProtocolError` (new
brand), `ExternalPartyErrorCode` is `CantonProtocolErrorCode` (adding `UNSUPPORTED`) and
`isExternalPartyError` is `isCantonProtocolError`; `deriveCantonEd25519PublicKeyFingerprint` and
`fingerprintRawEd25519PublicKey` are one `fingerprintEd25519PublicKey`;
`isCantonPublicKeyFingerprint` is `isCantonHash`; `MAX_EXTERNAL_PARTY_ID_LENGTH` is
`MAX_PARTY_ID_LENGTH`; keys may be passed as bytes, and a key whose y is not on the curve is now
refused; `parseExternalPartyId` is `parsePartyId` and now also requires a Daml-LF Party (length and
characters); `isExternalPartyHint` is `isPartyHint` and now also refuses a hint over 185 characters.
`createExternalPartyDirectory` (the Ledger JSON API implementation of the discovery callbacks) stays
in node-sdk. The Fairmint naming policy for new hints (`suggestExternalPartyHint`,
`validateExternalPartyHint`: a 40-character cap and a URL-safe character set) is not Canton's and is
left out; it belongs to the application.

From node-sdk's `utils/external-signing/canton-protocol.ts`: `assertCantonHashSignature` (returned
nothing and threw on a bad signature) is `verifyCantonHashSignature`, which is async and resolves
`false` for a well-formed signature that does not verify, so a caller must check the result, or it
accepts forged signatures; it takes `{ hash, signature, publicKey }` and also accepts a 32-byte
prepared-transaction hash.
`assertCantonPartyMatchesPublicKey({ partyId, publicKeyBase64, publicKeyFingerprint? })` is
`assertPartyMatchesPublicKey(partyId, key)`: positional arguments, and no check of a caller-supplied
fingerprint (compare it with `fingerprintEd25519PublicKey(key)` if you have one).
`normalizeCantonHashToHex` is `normalizeCantonHash`, and `assertCantonSha256MultihashHex` (hex only,
lowercased; threw) is `normalizeCantonHash` (which also takes base64) or `isCantonHash` (a
canonical-form test). `extractPublicKeyFingerprint` (threw) is `readPartyNamespace`, which returns
null for a value that is not a party ID. `extractRawEd25519PublicKey` (returned a `Buffer`) is
`decodeEd25519PublicKey`, which returns a `Uint8Array` copy. That file's `buildExternalPartyId` is
replaced by this package's stricter `buildExternalPartyId`: where the old one took any hint without
`::` and lowercased an uppercase fingerprint, the new one refuses, with `INVALID_INPUT`, characters
outside the Daml-LF Party set, a trailing `:`, a hint over 185 characters and a fingerprint that is
not lowercase. `hashHexToBase64` and `assertEd25519Signature` (a signature over an arbitrary
payload, which `verifyCantonHashSignature`, taking only a 32- or 34-byte hash, does not replace)
stay in node-sdk. The rest of that file (prepare tokens, payload hashing, Solana addresses, the
prepared-transaction hash helpers) uses `node:crypto` or is not Canton's, and stays in node-sdk; the
prepared-transaction hash is `./transaction` (below).

From privy-sdk: `verifyCantonEd25519Signature({ publicKeyBase64, payloadHex, signatureBase64 })` is
`verifyCantonHashSignature({ hash, signature, publicKey })`. Where it resolved `false` for a
signature that was not 64 bytes or a key WebCrypto refused, the new function rejects with
`INVALID_INPUT` (or `UNSUPPORTED` when the failure is the platform's lack of Ed25519), and it
accepts only a 32-byte hash or a 34-byte Canton hash, not any payload.

From privy-sdk's `src/server/party-topology.ts`: `computeCantonTopologyMultiHashHex` is
`computeTopologyMultiHash`, which throws `CantonProtocolError` `INVALID_INPUT` instead of `Error`.
`isCantonParticipantUid` is `isParticipantUid`. `checkPartyTopology` (which never threw and answered
`{ ok, reason }`) is `verifyPartyOnboardingTopology`, which throws: `UNDECODABLE` for privy's
`undecodable`, `UNEXPECTED` for `unexpected` (an `INVALID_INPUT` naming `expected.*` too), and
`HASH_MISMATCH` (or an `INVALID_INPUT` naming `multiHash`) for `mismatch`. Privy's onboarding policy
stays in privy and is passed in as the expectation: one participant with `CONFIRMATION`, threshold
1, the usages `NAMESPACE`, `PROTOCOL` and `PROOF_OF_OWNERSHIP`, and the 4096-character cap
(`too-large`). Other changes: the multi-hash may be given as uppercase hex or base64 (privy refused
anything but lowercase hex), strings in the transaction must be printable ASCII (privy read strict
UTF-8, so a non-ASCII party or participant is now `UNDECODABLE` rather than `unexpected`), refusals
name the field (`participants[0].permission`) instead of describing it, and `expected` is checked
more strictly, with `INVALID_INPUT`: `expected.publicKey` must be canonical base64 (privy accepted
non-canonical trailing bits) of an on-curve key that is not of small order, and `expected.partyId`
must parse as a party ID with exactly one `::`. The decoder (`decodePartyToParticipantTransaction`)
is internal.

From privy-sdk's `src/server/prepared-hash.ts`: `checkPreparedTransactionHash(tx, scheme, hashHex)`
(which never threw and answered `{ ok, reason }`) and `preparedSubjectMismatch(metadata, subject)`
are one `verifyPreparedTransaction({ preparedTransaction, hashingScheme, hash, expected })`, which
rejects: `UNDECODABLE` (or `UNSUPPORTED` without WebCrypto `digest`) for privy's `unverifiable`,
still with the library's `TxHashingError` as `cause`; `HASH_MISMATCH` (or an `INVALID_INPUT` naming
`hash`) for `mismatch`; and `UNEXPECTED` naming `actAs`, `commandId` or `synchronizerId` for what
`preparedSubjectMismatch` returned. `isSameSynchronizer` is internal to that check. Privy's subject
`{ partyId }` is `expected.actAs: [partyId]` (the exact set, so several parties may be expected).
Other changes: the hash may be given as base64 as well as hex, a hash that is not 32 bytes is
refused before hashing, and the mismatch message no longer prints both hashes (the caller holds
them). `expected` is checked more strictly, with `INVALID_INPUT`: each `expected.actAs` entry must
be a party ID, and `commandId` and `synchronizerId` must be non-empty strings (privy compared an
empty command ID as given). `preparationTimeMicros` and `maxRecordTimeMicros` are read as int64, as
the hash reads them, where privy's metadata held the raw `uint64` (a pre-1970 time read as far
future). The binding-token cap (`too-large`), `checkPreparedTransactionTimes`, `microsOf`, the
clock-skew allowance and the check that the answered scheme is the one requested stay in privy as
policy.
