# Changelog

## 0.1.0

First release: the party-identity module, moved out of `@fairmint/canton-node-sdk`
(`src/external-parties`: keys, hints, errors and discovery) and the browser-safe parts of its
`utils/external-signing/canton-protocol.ts`, and replacing the copy in `@fairmint/canton-privy-sdk`
(`src/internal/external-parties.ts`).

- Canton hashes: `isCantonHash`, `decodeCantonHash`, `normalizeCantonHash` (hex or base64/base64url
  SHA-256 multihashes).
- Ed25519 public keys: `decodeEd25519PublicKey`, `normalizeEd25519PublicKeyForCanton`,
  `fingerprintEd25519PublicKey`, taking a raw or DER key as base64 or bytes.
- Party IDs: `isPartyHint`, `parsePartyId`, `readPartyNamespace`, `buildExternalPartyId`,
  `assertPartyMatchesPublicKey`, `MAX_PARTY_ID_LENGTH`, `MAX_PARTY_HINT_LENGTH`. Hints follow
  Canton's rules only (a Daml-LF Party of at most 185 characters, no `::`, no trailing `:`).
- Discovery over caller-supplied callbacks: `discoverExternalParties`,
  `MAX_EXTERNAL_PARTY_LOOKUP_HINTS`.
- One error type, `CantonProtocolError`, matched by `isCantonProtocolError` through a registered
  symbol brand, and the same class from every entry point.

Packaging: ESM only (CommonJS consumers load it through Node's require(esm); no top-level await),
Node 20.19 or later, `@noble/hashes` 2.4.0 as the one runtime dependency. Entry points
`@fairmint/canton-protocol/party` (everything above) and the root, which re-exports it.

Changes from the node-sdk code it replaces: `ExternalPartyError` is `CantonProtocolError` (new
brand); `deriveCantonEd25519PublicKeyFingerprint` and `fingerprintRawEd25519PublicKey` are one
`fingerprintEd25519PublicKey`; keys may be passed as bytes; `parseExternalPartyId` is `parsePartyId`
and now also requires a Daml-LF Party (length and characters); `isExternalPartyHint` is
`isPartyHint` and now also refuses a hint over 185 characters; `buildExternalPartyId` requires a
lowercase fingerprint. The Fairmint naming policy for new hints (`suggestExternalPartyHint`,
`validateExternalPartyHint`: a 40-character cap and a URL-safe character set) is not Canton's and is
left out; it belongs to the application.
