/**
 * Party IDs: `hint::namespace`, a Daml-LF Party (at most 255 characters of ASCII letters, digits, space, `:`, `-` and
 * `_`). An external party's namespace is its key's fingerprint, so its ID is `hint::fingerprint`. The hint is Canton's
 * `UniqueIdentifier` identifier: a Daml-LF Party without `::`, at most 185 characters (255, less 68 for the
 * fingerprint and 2 for `::`).
 */
import { invalidInput } from './errors.js';
import { isCantonHash } from './hash.js';
import { fingerprintEd25519PublicKey, type Ed25519PublicKey } from './keys.js';

/** The longest party ID: a Daml-LF Party is at most 255 characters. */
export const MAX_PARTY_ID_LENGTH = 255;

/** The longest party hint: Canton's identifier limit (`String185`), so that `hint::fingerprint` fits in 255. */
export const MAX_PARTY_HINT_LENGTH = 185;

const PARTY_CHARACTERS = /^[A-Za-z0-9:_ -]+$/;

/** A party ID's two parts. */
export interface ParsedPartyId {
  /** What precedes `::`. */
  readonly partyHint: string;
  /** What follows `::`: for an external party, its key's fingerprint. */
  readonly namespace: string;
}

/**
 * Whether `hint` can start a party ID, by Canton's own rules: 1 to {@link MAX_PARTY_HINT_LENGTH} Daml-LF Party
 * characters, no `::`, and no trailing `:` (which would run into the separator, so the ID would not parse back). Not
 * trimmed.
 */
export function isPartyHint(hint: unknown): hint is string {
  return (
    typeof hint === 'string' &&
    hint.length <= MAX_PARTY_HINT_LENGTH &&
    PARTY_CHARACTERS.test(hint) &&
    !hint.includes('::') &&
    !hint.endsWith(':')
  );
}

/**
 * The parts of a party ID: a Daml-LF Party with exactly one `::` and both sides non-empty. Null for anything else. Not
 * trimmed.
 */
export function parsePartyId(partyId: unknown): ParsedPartyId | null {
  if (typeof partyId !== 'string' || partyId.length > MAX_PARTY_ID_LENGTH || !PARTY_CHARACTERS.test(partyId)) {
    return null;
  }
  const separator = partyId.indexOf('::');
  if (separator <= 0 || separator !== partyId.lastIndexOf('::') || separator + 2 >= partyId.length) return null;
  return { partyHint: partyId.slice(0, separator), namespace: partyId.slice(separator + 2) };
}

/** The namespace of a party ID ({@link parsePartyId}), or null. */
export function readPartyNamespace(partyId: unknown): string | null {
  return parsePartyId(partyId)?.namespace ?? null;
}

/**
 * Checks that `hint` can start a party ID ({@link isPartyHint}), and throws `INVALID_INPUT` naming the first rule it
 * breaks. Not trimmed: a hint with surrounding spaces keeps them, as Canton would.
 */
export function assertPartyHint(hint: string): void {
  if (typeof hint !== 'string' || hint === '') throw invalidInput('partyHint is required');
  if (hint.length > MAX_PARTY_HINT_LENGTH) {
    throw invalidInput(`partyHint is too long: at most ${MAX_PARTY_HINT_LENGTH} characters`);
  }
  if (hint.includes('::') || hint.endsWith(':')) {
    throw invalidInput('partyHint cannot include the reserved "::" separator or end with ":"');
  }
  if (!isPartyHint(hint)) {
    throw invalidInput('partyHint may hold only ASCII letters, digits, spaces, ":", "-" and "_"');
  }
}

/**
 * The external party ID `hint::fingerprint`. The hint must pass {@link assertPartyHint} (it is not trimmed); the
 * fingerprint must be a canonical Canton hash. The ID then fits in {@link MAX_PARTY_ID_LENGTH} characters.
 */
export function buildExternalPartyId(partyHint: string, fingerprint: string): string {
  assertPartyHint(partyHint);
  if (!isCantonHash(fingerprint)) {
    throw invalidInput('fingerprint must be a Canton hash (1220 and 64 lowercase hex characters)');
  }
  return `${partyHint}::${fingerprint}`;
}

/** Checks that `partyId` is an external party of `publicKey`: its namespace is the key's fingerprint. */
export function assertPartyMatchesPublicKey(partyId: string, publicKey: Ed25519PublicKey): void {
  const parsed = parsePartyId(partyId);
  if (parsed === null) throw invalidInput('partyId must be a party ID (hint::namespace)');
  if (parsed.namespace !== fingerprintEd25519PublicKey(publicKey)) {
    throw invalidInput("The party ID's namespace is not the public key's fingerprint");
  }
}
