/**
 * `@fairmint/canton-protocol`: the data formats and cryptography the Canton protocol defines, browser-safe and without
 * I/O. See the README for the rules and the API.
 */
export {
  discoverExternalParties,
  MAX_EXTERNAL_PARTY_LOOKUP_HINTS,
  type DiscoverExternalPartiesInput,
  type ExternalPartyDiscovery,
  type ExternalPartyEntry,
  type ExternalPartyListAnswer,
  type ExternalPartyListing,
  type ExternalPartyLookupAnswer,
} from './discovery.js';
export { CantonProtocolError, isCantonProtocolError, type CantonProtocolErrorCode } from './errors.js';
export { decodeCantonHash, isCantonHash, normalizeCantonHash } from './hash.js';
export {
  DEFAULT_PARTY_HINT,
  MAX_NEW_PARTY_HINT_LENGTH,
  suggestPartyHint,
  validateNewPartyHint,
  type NewPartyHintProblem,
} from './hints.js';
export {
  decodeEd25519PublicKey,
  fingerprintEd25519PublicKey,
  normalizeEd25519PublicKeyForCanton,
  type Ed25519PublicKey,
} from './keys.js';
export {
  assertPartyMatchesPublicKey,
  buildExternalPartyId,
  isPartyHint,
  MAX_PARTY_ID_LENGTH,
  parsePartyId,
  readPartyNamespace,
  type ParsedPartyId,
} from './party-id.js';
