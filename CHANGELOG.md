# Changelog

## 0.1.0

First release: the party-identity module, moved out of `@fairmint/canton-node-sdk`
(`src/external-parties`: keys, errors and discovery; not the naming policy in `hints.ts`, nor
`createExternalPartyDirectory`, which does I/O and stays in node-sdk) and the browser-safe parts of
its `utils/external-signing/canton-protocol.ts`, and replacing the copy in
`@fairmint/canton-privy-sdk` (`src/internal/external-parties.ts`).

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
- One error type, `CantonProtocolError`, matched by `isCantonProtocolError` through a registered
  symbol brand, and the same class from every entry point.

Packaging: ESM only (CommonJS consumers load it through Node's require(esm); no top-level await),
Node 20.19 or later, `@noble/hashes` 2.4.0 as the one runtime dependency. Entry points
`@fairmint/canton-protocol/party` (keys, hashes, party IDs, discovery, errors),
`@fairmint/canton-protocol/signature` (`verifyCantonHashSignature`, errors) and the root, which
re-exports both, with `typesVersions` so TypeScript's `node10` resolution finds the subpath types.
Each entry point is tree-shakeable on its own: gzipped about 6.3 KiB (root), 5.7 KiB (`./party`) and
2.1 KiB (`./signature`), `@noble/hashes` included, each held under a gzip budget checked in CI, as
is one small named import per entry point (tree-shaking within it). Published to npm with public
access.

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
prepared-transaction hash is planned as `./transaction`.

From privy-sdk: `verifyCantonEd25519Signature({ publicKeyBase64, payloadHex, signatureBase64 })` is
`verifyCantonHashSignature({ hash, signature, publicKey })`. Where it resolved `false` for a
signature that was not 64 bytes or a key WebCrypto refused, the new function rejects with
`INVALID_INPUT` (or `UNSUPPORTED` when the failure is the platform's lack of Ed25519), and it
accepts only a 32-byte hash or a 34-byte Canton hash, not any payload.
