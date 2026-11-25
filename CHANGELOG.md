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
  `INVALID_INPUT`, a platform without WebCrypto Ed25519 with `UNSUPPORTED`. Replaces node-sdk's
  `assertCantonHashSignature` (`node:crypto`) and privy-sdk's `verifyCantonEd25519Signature`.
- One error type, `CantonProtocolError`, matched by `isCantonProtocolError` through a registered
  symbol brand, and the same class from every entry point.

Packaging: ESM only (CommonJS consumers load it through Node's require(esm); no top-level await),
Node 20.19 or later, `@noble/hashes` 2.4.0 as the one runtime dependency. Entry points
`@fairmint/canton-protocol/party` (keys, hashes, party IDs, discovery, errors),
`@fairmint/canton-protocol/signature` (`verifyCantonHashSignature`, errors) and the root, which
re-exports both, with `typesVersions` so TypeScript's `node10` resolution finds the subpath types.
Each entry point is tree-shakeable on its own: gzipped about 6.2 KiB (root), 5.7 KiB (`./party`) and
2.0 KiB (`./signature`), `@noble/hashes` included, each held under a gzip budget checked in CI.
Published to npm with public access.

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
