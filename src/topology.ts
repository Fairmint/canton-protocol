/**
 * `@fairmint/canton-protocol/topology`: topology transactions. Canton's multi-hash of topology transactions, and the
 * check of an external party's onboarding topology against what the caller expects, before the party signs the
 * multi-hash. Synchronous, `@noble/hashes` only. See the README for the API.
 */
import { bytesToHex, isBytes, strictBase64 } from './encoding.js';
import { CantonProtocolError, invalidInput, isCantonProtocolError } from './errors.js';
import { decodeCantonHash } from './hash.js';
import {
  decodeEd25519PublicKey,
  derEncodeEd25519PublicKey,
  fingerprintEd25519PublicKey,
  type Ed25519PublicKey,
} from './keys.js';
import { parsePartyId } from './party-id.js';
import {
  readPartyToParticipantTransaction,
  topologyMultiHash,
  type DecodedPartyToParticipantTransaction,
} from './topology-decode.js';

export { CantonProtocolError, isCantonProtocolError, type CantonProtocolErrorCode } from './errors.js';
export type { Ed25519PublicKey } from './keys.js';
export { computeTopologyMultiHash, computeTopologyMultiHashFromHashes } from './topology-decode.js';
export type {
  DecodedHostingParticipant,
  DecodedPartyToParticipantTransaction,
  DecodedTopologySigningKey,
} from './topology-decode.js';

/** A hosting participant's permission (`ParticipantPermission`). */
export type ParticipantPermission = 'SUBMISSION' | 'CONFIRMATION' | 'OBSERVATION';

/** A signing key's usage (`SigningKeyUsage`; the deprecated `IDENTITY_DELEGATION` is left out). */
export type SigningKeyUsage = 'NAMESPACE' | 'SEQUENCER_AUTHENTICATION' | 'PROTOCOL' | 'PROOF_OF_OWNERSHIP';

/** One participant the party must be hosted on, and with which permission. */
export interface HostingParticipantExpectation {
  /** The participant's unique identifier, `name::1220<64 hex>` (see {@link isParticipantUid}). */
  readonly participantUid: string;
  readonly permission: ParticipantPermission;
}

/** What the onboarding topology must state, exactly. */
export interface PartyOnboardingTopologyExpectation {
  /** The party being onboarded, `hint::fingerprint`; its namespace must be the fingerprint of `publicKey`. */
  readonly partyId: string;
  /** The party's only signing key: raw or DER, as bytes or base64 (see `decodeEd25519PublicKey`). */
  readonly publicKey: Ed25519PublicKey;
  /** `PartyToParticipant.threshold`: how many confirming participants must confirm. A positive integer. */
  readonly threshold: number;
  /** Every hosting participant and its permission: the exact set, in any order, without duplicates. */
  readonly participants: readonly HostingParticipantExpectation[];
  /** The key's usages: the exact set, without duplicates. */
  readonly keyUsages: readonly SigningKeyUsage[];
}

/** The input of {@link verifyPartyOnboardingTopology}. */
export interface VerifyPartyOnboardingTopologyInput {
  /** The participant's generated topology transactions, base64, as the JSON API returns them. */
  readonly transactions: readonly string[];
  /**
   * The participant's multi-hash of them: bytes, hex (either case) or base64 / base64url. Optional: when left out,
   * nothing is compared and the result's `multiHash` (recomputed) is what to sign.
   */
  readonly multiHash?: string | Uint8Array;
  readonly expected: PartyOnboardingTopologyExpectation;
}

/** What {@link verifyPartyOnboardingTopology} verified. */
export interface VerifiedPartyOnboardingTopology {
  /** The multi-hash recomputed from the transactions, canonical hex: what the party signs. */
  readonly multiHash: string;
}

/** `participant::1220<64 hex>`: a participant's unique identifier, without the `PAR::` member prefix. */
const PARTICIPANT_UID = /^[A-Za-z0-9_-]{1,185}(?::[A-Za-z0-9_-]{1,185})*::1220[0-9a-f]{64}$/;
const MAX_PARTICIPANT_UID_LENGTH = 255;

const PERMISSIONS: Readonly<Record<ParticipantPermission, number>> = Object.freeze({
  SUBMISSION: 1,
  CONFIRMATION: 2,
  OBSERVATION: 3,
});
const KEY_USAGES: Readonly<Record<SigningKeyUsage, number>> = Object.freeze({
  NAMESPACE: 1,
  SEQUENCER_AUTHENTICATION: 3,
  PROTOCOL: 4,
  PROOF_OF_OWNERSHIP: 5,
});
/** `TopologyChangeOp.ADD_REPLACE`. */
const OPERATION_ADD_REPLACE = 1;
/** v31 `HostingParticipant.HostingState.ACTIVE`. */
const HOSTING_STATE_ACTIVE = 4;
/** `CryptoKeyFormat.DER_X509_SUBJECT_PUBLIC_KEY_INFO`. */
const KEY_FORMAT_DER_SPKI = 4;
/** `SigningKeySpec.EC_CURVE25519`. */
const KEY_SPEC_EC_CURVE25519 = 1;

/**
 * Whether `value` is a participant's unique identifier as `HostingParticipant.participant_uid` holds it:
 * `name(:name)*::1220<64 lowercase hex>`, at most 255 characters, without the `PAR::` prefix.
 */
export function isParticipantUid(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_PARTICIPANT_UID_LENGTH && PARTICIPANT_UID.test(value);
}

/** The checked expectation, in the form the decoded transaction is compared with. */
interface Expectation {
  readonly partyId: string;
  /** DER SPKI, as the topology states the key. */
  readonly derKey: Uint8Array;
  readonly threshold: number;
  /** Participant UID → permission number. */
  readonly participants: ReadonlyMap<string, number>;
  /** Usage numbers, ascending. */
  readonly keyUsages: readonly number[];
}

/**
 * Checks a participant's generated onboarding topology for an external party against `expected`, then recomputes its
 * multi-hash and compares it with the participant's `multiHash` (when given). Returns the recomputed multi-hash, the bytes the
 * party signs. Throws a {@link CantonProtocolError}, whose `field` names what is refused (never a value):
 *
 * - `INVALID_INPUT`: `expected` or `multiHash` is malformed (`field` `expected.*` or `multiHash`), or `transactions` is
 *   not an array;
 * - `UNEXPECTED` (`field` `transactions`): not exactly one transaction, the shape Canton 3.4 and later generate;
 * - `UNDECODABLE`: the transaction is not strict standard base64 or not a canonical encoding of a version 30 or 31
 *   `PartyToParticipant` transaction;
 * - `UNEXPECTED` (`field` the first decoded field that differs): anything but an `ADD_REPLACE`, serial 1, of a
 *   `PartyToParticipant` for `expected.partyId` with `expected.threshold`, hosted on exactly `expected.participants`
 *   (each `ACTIVE` in v31), whose `party_signing_keys` hold one key, threshold 1: `expected.publicKey` as DER SPKI
 *   `EC_CURVE25519` with exactly `expected.keyUsages`;
 * - `HASH_MISMATCH` (`field` `multiHash`): the participant's multi-hash is not the hash of the transaction.
 */
export function verifyPartyOnboardingTopology(
  input: VerifyPartyOnboardingTopologyInput
): VerifiedPartyOnboardingTopology {
  const value = input as unknown;
  if (typeof value !== 'object' || value === null)
    throw invalidInput('Expected { transactions, multiHash?, expected }');
  const expected = checkExpectation(input.expected);
  const given = input.multiHash;
  const participantHash = given === undefined ? undefined : withField('multiHash', () => decodeCantonHash(given));
  const transactions = input.transactions as unknown;
  if (!Array.isArray(transactions)) throw invalidInput('transactions must be an array', 'transactions');
  if (transactions.length !== 1) {
    throw new CantonProtocolError('UNEXPECTED', 'The onboarding topology is not exactly one transaction', {
      field: 'transactions',
    });
  }
  const bytes = strictBase64(transactions[0]);
  if (bytes === null) {
    throw new CantonProtocolError('UNDECODABLE', 'The topology transaction is not canonical, padded standard base64', {
      field: 'transactions',
    });
  }
  const decoded = readPartyToParticipantTransaction(bytes);
  const field = unexpectedField(decoded, expected);
  if (field !== undefined) {
    throw new CantonProtocolError('UNEXPECTED', `The onboarding topology does not match the expectation: ${field}`, {
      field,
    });
  }
  const multiHash = topologyMultiHash([bytes]);
  if (participantHash !== undefined && !sameBytes(multiHash, participantHash)) {
    throw new CantonProtocolError(
      'HASH_MISMATCH',
      "The participant's multi-hash is not the hash of its topology transactions",
      { field: 'multiHash' }
    );
  }
  return Object.freeze({ multiHash: bytesToHex(multiHash) });
}

/**
 * Reads one topology transaction holding a `PartyToParticipant` mapping (an `UntypedVersionedMessage` of version 30 or
 * 31): its party, threshold, hosting participants and the party's signing keys, the enum values as numbers. The
 * transaction is strict padded standard base64, as the JSON API returns it, or its bytes (copied, a Node `Buffer` included: the
 * result never shares the caller's buffer, and it is a fresh, unfrozen value the caller owns). It checks the encoding only, not the content: compare what it reads with what you
 * expect, or use {@link verifyPartyOnboardingTopology}. Throws a {@link CantonProtocolError} with `field`
 * `transaction`: `INVALID_INPUT` for anything but a string or bytes, `UNDECODABLE` for a string that is not strict
 * base64 or bytes that are not a canonical encoding of a version 30 or 31 `PartyToParticipant` transaction.
 */
export function decodePartyToParticipantTransaction(
  transaction: string | Uint8Array
): DecodedPartyToParticipantTransaction {
  let bytes: Uint8Array | null;
  if (typeof transaction === 'string') bytes = strictBase64(transaction);
  // Uint8Array.from: Buffer#slice would return a view over the caller's memory.
  else if (isBytes(transaction)) bytes = Uint8Array.from(transaction);
  else throw invalidInput('transaction must be base64 or bytes', 'transaction');
  if (bytes === null) {
    throw new CantonProtocolError('UNDECODABLE', 'The topology transaction is not canonical, padded standard base64', {
      field: 'transaction',
    });
  }
  try {
    return readPartyToParticipantTransaction(bytes);
  } catch (error) {
    if (isCantonProtocolError(error, 'UNDECODABLE')) {
      throw new CantonProtocolError('UNDECODABLE', error.message, { field: 'transaction', cause: error });
    }
    throw error;
  }
}

function checkExpectation(value: unknown): Expectation {
  if (typeof value !== 'object' || value === null) throw invalidInput('expected must be an object', 'expected');
  const { partyId, publicKey, threshold, participants, keyUsages } = value as Record<string, unknown>;
  if (typeof publicKey !== 'string' && !isBytes(publicKey)) {
    throw invalidInput('publicKey must be base64 or bytes', 'expected.publicKey');
  }
  const raw = withField('expected.publicKey', () => decodeEd25519PublicKey(publicKey));
  const parsed = parsePartyId(partyId);
  if (parsed === null || typeof partyId !== 'string')
    throw invalidInput('partyId must be a party ID (hint::namespace)', 'expected.partyId');
  if (parsed.namespace !== fingerprintEd25519PublicKey(raw)) {
    throw invalidInput("The party ID's namespace is not the public key's fingerprint", 'expected.partyId');
  }
  if (typeof threshold !== 'number' || !Number.isSafeInteger(threshold) || threshold < 1) {
    throw invalidInput('threshold must be a positive integer', 'expected.threshold');
  }
  if (!Array.isArray(participants) || participants.length === 0) {
    throw invalidInput('participants must name at least one hosting participant', 'expected.participants');
  }
  const hosting = new Map<string, number>();
  for (let index = 0; index < participants.length; index += 1) {
    const path = `expected.participants[${index}]`;
    const participant: unknown = participants[index];
    if (typeof participant !== 'object' || participant === null) throw invalidInput('Expected an object', path);
    const { participantUid, permission } = participant as Record<string, unknown>;
    if (!isParticipantUid(participantUid)) {
      throw invalidInput('participantUid must be a participant unique identifier', `${path}.participantUid`);
    }
    if (hosting.has(participantUid)) throw invalidInput('participantUid is repeated', `${path}.participantUid`);
    if (typeof permission !== 'string' || !Object.hasOwn(PERMISSIONS, permission)) {
      throw invalidInput('permission must be SUBMISSION, CONFIRMATION or OBSERVATION', `${path}.permission`);
    }
    hosting.set(participantUid, PERMISSIONS[permission as ParticipantPermission]);
  }
  if (!Array.isArray(keyUsages) || keyUsages.length === 0) {
    throw invalidInput('keyUsages must name at least one usage', 'expected.keyUsages');
  }
  const usages: number[] = [];
  for (let index = 0; index < keyUsages.length; index += 1) {
    const usage: unknown = keyUsages[index];
    if (typeof usage !== 'string' || !Object.hasOwn(KEY_USAGES, usage)) {
      throw invalidInput(
        'Expected NAMESPACE, SEQUENCER_AUTHENTICATION, PROTOCOL or PROOF_OF_OWNERSHIP',
        `expected.keyUsages[${index}]`
      );
    }
    usages.push(KEY_USAGES[usage as SigningKeyUsage]);
  }
  if (new Set(usages).size !== usages.length) throw invalidInput('keyUsages has a duplicate', 'expected.keyUsages');
  const derKey = derEncodeEd25519PublicKey(raw);
  return {
    partyId,
    derKey,
    threshold,
    participants: hosting,
    keyUsages: usages.sort((a, b) => a - b),
  };
}

/** The first field of `decoded` that is not what `expected` asks for, or undefined when every field is. */
function unexpectedField(decoded: DecodedPartyToParticipantTransaction, expected: Expectation): string | undefined {
  if (decoded.operation !== OPERATION_ADD_REPLACE) return 'operation';
  if (decoded.serial !== 1) return 'serial';
  if (decoded.party !== expected.partyId) return 'party';
  if (decoded.threshold !== expected.threshold) return 'threshold';
  if (decoded.participants.length !== expected.participants.size) return 'participants';
  const seen = new Set<string>();
  for (const [index, participant] of decoded.participants.entries()) {
    const permission = expected.participants.get(participant.participantUid);
    if (permission === undefined || seen.has(participant.participantUid)) {
      return `participants[${index}].participantUid`;
    }
    seen.add(participant.participantUid);
    if (participant.permission !== permission) return `participants[${index}].permission`;
    if (decoded.protoVersion === 31 && participant.state !== HOSTING_STATE_ACTIVE) {
      return `participants[${index}].state`;
    }
  }
  const keys = decoded.partySigningKeys;
  if (keys === undefined) return 'partySigningKeys';
  if (keys.threshold !== 1) return 'partySigningKeys.threshold';
  const [key, ...others] = keys.keys;
  if (key === undefined || others.length > 0) return 'partySigningKeys.keys';
  if (key.format !== KEY_FORMAT_DER_SPKI) return 'partySigningKeys.keys[0].format';
  if (key.keySpec !== KEY_SPEC_EC_CURVE25519) return 'partySigningKeys.keys[0].keySpec';
  if (!sameBytes(key.publicKey, expected.derKey)) return 'partySigningKeys.keys[0].publicKey';
  const usage = [...key.usage].sort((a, b) => a - b);
  if (usage.length !== expected.keyUsages.length || usage.some((value, index) => value !== expected.keyUsages[index])) {
    return 'partySigningKeys.keys[0].usage';
  }
  return undefined;
}

/** `read()`, with an `INVALID_INPUT` it throws re-thrown naming `field`. */
function withField<T>(field: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (isCantonProtocolError(error, 'INVALID_INPUT')) {
      throw new CantonProtocolError('INVALID_INPUT', error.message, { field, cause: error });
    }
    throw error;
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}
