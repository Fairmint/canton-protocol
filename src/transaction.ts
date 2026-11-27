/**
 * `@fairmint/canton-protocol/transaction`: prepared transactions. A participant returns a prepared transaction with its
 * hash, and the external party signs the hash. Never sign the participant's word for it: recompute the hash from the
 * transaction bytes and check that the transaction's metadata names what you asked for. Async (WebCrypto SHA-256),
 * over `@canton-network/core-tx-hashing`; never re-exported from the root. See the README for the API.
 */
import { PreparedTransaction } from '@canton-network/core-ledger-proto';
import { computePreparedTransactionHash, TxHashingError } from '@canton-network/core-tx-hashing';
import { bytesToHex, decodeBase64, hexToBytes } from './encoding.js';
import { CantonProtocolError, invalidInput } from './errors.js';
import { parsePartyId } from './party-id.js';

export { CantonProtocolError, isCantonProtocolError, type CantonProtocolErrorCode } from './errors.js';

/**
 * A prepared-transaction hashing scheme, as the JSON API names it. Pass the scheme you asked the participant to prepare
 * under, never the one its answer names: refuse an answer that names another scheme before calling, or a participant can
 * downgrade V3 to V2, which carries no `maxRecordTime` (no ledger-enforced expiry).
 */
export type HashingScheme = 'HASHING_SCHEME_VERSION_V2' | 'HASHING_SCHEME_VERSION_V3';

/** What the prepared transaction's own metadata says, read from the bytes whose hash the party signs. */
export interface PreparedTransactionMetadata {
  /** `submitter_info.act_as`, in the transaction's order. */
  readonly actAs: readonly string[];
  /** `submitter_info.command_id`. */
  readonly commandId: string;
  /** The synchronizer, in the physical form a participant writes (`<logical id>::<protocol version>-<serial>`). */
  readonly synchronizerId: string;
  /**
   * When the participant prepared the transaction, in signed microseconds since the epoch (`0n` when unset). The proto
   * field is a `uint64` that the participant fills with a signed int64, and the hash reads it as int64, so a value with
   * the high bit set is negative (before 1970) here too.
   */
  readonly preparationTimeMicros: bigint;
  /**
   * `max_record_time` in signed microseconds since the epoch (read as int64, like `preparationTimeMicros`), only when set
   * (only hashing scheme V3 covers it).
   */
  readonly maxRecordTimeMicros?: bigint;
}

/** What the caller asked the participant to prepare, compared with the transaction's metadata. */
export interface PreparedTransactionSubject {
  /** The parties the transaction must act as: the exact set, without duplicates. */
  readonly actAs: readonly string[];
  readonly commandId: string;
  /** The requested synchronizer: the transaction's must be it, or its physical form (`<id>::<pv>-<serial>`). */
  readonly synchronizerId: string;
}

/** The input of {@link verifyPreparedTransaction}. */
export interface VerifyPreparedTransactionInput {
  /** The participant's prepared transaction: canonical padded standard base64, as the JSON API returns it. */
  readonly preparedTransaction: string;
  /** The scheme you asked the participant to prepare under (not the one its answer names; see {@link HashingScheme}). */
  readonly hashingScheme: HashingScheme;
  /** The participant's hash of it: 32 bytes, hex (either case) or base64 / base64url, trimmed. */
  readonly hash: string;
  readonly expected: PreparedTransactionSubject;
}

/** What {@link verifyPreparedTransaction} verified. */
export interface VerifiedPreparedTransaction {
  /** The hash recomputed from the transaction, 64 lowercase hex characters: what the party signs. */
  readonly hash: string;
  readonly metadata: PreparedTransactionMetadata;
}

const SCHEMES: readonly string[] = ['HASHING_SCHEME_VERSION_V2', 'HASHING_SCHEME_VERSION_V3'];
const HASH_LENGTH = 32;
const HASH_HEX_PATTERN = /^[0-9a-fA-F]{64}$/;
const PHYSICAL_SUFFIX = /^\d+-\d+$/;
const INVALID_HASH = 'hash must be a 32-byte prepared-transaction hash, hex or base64';

/**
 * Recomputes the hash of a participant's prepared transaction under `hashingScheme`, compares it with the
 * participant's `hash`, then checks that the transaction's metadata acts as `expected.actAs`, under
 * `expected.commandId`, on `expected.synchronizerId`. Resolves the recomputed hash (what the party signs) and the
 * metadata. Rejects with a {@link CantonProtocolError}, whose `field` names what is refused (never a value):
 *
 * - `INVALID_INPUT`: an input is malformed (`field` `preparedTransaction`, `hashingScheme`, `hash` or `expected.*`);
 * - `UNSUPPORTED`: the platform has no WebCrypto `crypto.subtle.digest`, or hashing failed for a reason that is not the
 *   transaction's (`cause` is the platform's error);
 * - `UNDECODABLE` (`field` `preparedTransaction`): `@canton-network/core-tx-hashing` refuses the transaction (not
 *   canonical standard base64, not a `PreparedTransaction`, an unknown field, a node or Daml-LF version or a field the
 *   scheme does not cover, over its traversal limits); `cause` is its `TxHashingError`, with `code` and `path`;
 * - `HASH_MISMATCH` (`field` `hash`): the participant's hash is not the hash of the transaction under the scheme;
 * - `UNEXPECTED` (`field` `actAs`, `commandId` or `synchronizerId`, checked in that order): the metadata does not name
 *   what `expected` asks for.
 */
export async function verifyPreparedTransaction(
  input: VerifyPreparedTransactionInput
): Promise<VerifiedPreparedTransaction> {
  // Checked at runtime too: JavaScript callers can pass anything.
  const value = input as unknown;
  if (typeof value !== 'object' || value === null) {
    throw invalidInput('Expected { preparedTransaction, hashingScheme, hash, expected }');
  }
  const { preparedTransaction, hashingScheme } = value as Record<string, unknown>;
  if (typeof preparedTransaction !== 'string') {
    throw invalidInput('preparedTransaction must be a base64 string', 'preparedTransaction');
  }
  if (typeof hashingScheme !== 'string' || !SCHEMES.includes(hashingScheme)) {
    throw invalidInput('hashingScheme must be HASHING_SCHEME_VERSION_V2 or HASHING_SCHEME_VERSION_V3', 'hashingScheme');
  }
  const participantHash = decodeHash((value as Record<string, unknown>)['hash']);
  const expected = checkSubject((value as Record<string, unknown>)['expected']);

  const subtle = (globalThis as { readonly crypto?: { readonly subtle?: Partial<SubtleCrypto> } }).crypto?.subtle;
  if (typeof subtle?.digest !== 'function') {
    throw new CantonProtocolError('UNSUPPORTED', 'Hashing a prepared transaction needs WebCrypto (crypto.subtle)');
  }

  let recomputed: Uint8Array;
  try {
    recomputed = await computePreparedTransactionHash(preparedTransaction, hashingScheme as HashingScheme);
  } catch (error) {
    if (error instanceof TxHashingError) {
      throw new CantonProtocolError('UNDECODABLE', `The prepared transaction cannot be hashed (${error.code})`, {
        cause: error,
        field: 'preparedTransaction',
      });
    }
    throw new CantonProtocolError('UNSUPPORTED', 'This platform failed to hash the prepared transaction', {
      cause: error,
    });
  }
  if (!sameBytes(recomputed, participantHash)) {
    throw new CantonProtocolError(
      'HASH_MISMATCH',
      "The participant's hash is not the hash of its prepared transaction",
      {
        field: 'hash',
      }
    );
  }

  const metadata = readMetadata(preparedTransaction);
  const field = subjectMismatch(metadata, expected);
  if (field !== undefined) {
    throw new CantonProtocolError('UNEXPECTED', `The prepared transaction's ${field} differs from the expected one`, {
      field,
    });
  }
  return Object.freeze({ hash: bytesToHex(recomputed), metadata });
}

/** The participant's 32-byte hash, from hex (either case) or base64 / base64url. */
function decodeHash(value: unknown): Uint8Array {
  if (typeof value !== 'string') throw invalidInput(INVALID_HASH, 'hash');
  const trimmed = value.trim();
  let bytes: Uint8Array;
  if (HASH_HEX_PATTERN.test(trimmed)) {
    bytes = hexToBytes(trimmed);
  } else {
    try {
      bytes = decodeBase64(trimmed, 'hash');
    } catch {
      throw invalidInput(INVALID_HASH, 'hash');
    }
  }
  if (bytes.length !== HASH_LENGTH) throw invalidInput(INVALID_HASH, 'hash');
  return bytes;
}

/** The checked subject, with `actAs` as a set. */
interface Subject {
  readonly actAs: ReadonlySet<string>;
  readonly commandId: string;
  readonly synchronizerId: string;
}

function checkSubject(value: unknown): Subject {
  if (typeof value !== 'object' || value === null) throw invalidInput('expected must be an object', 'expected');
  const { actAs, commandId, synchronizerId } = value as Record<string, unknown>;
  if (!Array.isArray(actAs) || actAs.length === 0) {
    throw invalidInput('actAs must name at least one party', 'expected.actAs');
  }
  const parties = new Set<string>();
  for (let index = 0; index < actAs.length; index += 1) {
    const party: unknown = actAs[index];
    if (typeof party !== 'string' || parsePartyId(party) === null) {
      throw invalidInput('Expected a party ID (hint::namespace)', `expected.actAs[${index}]`);
    }
    if (parties.has(party)) throw invalidInput('The party is repeated', `expected.actAs[${index}]`);
    parties.add(party);
  }
  if (typeof commandId !== 'string' || commandId === '') {
    throw invalidInput('commandId must be a non-empty string', 'expected.commandId');
  }
  if (typeof synchronizerId !== 'string' || synchronizerId === '') {
    throw invalidInput('synchronizerId must be a non-empty string', 'expected.synchronizerId');
  }
  return { actAs: parties, commandId, synchronizerId };
}

/**
 * The metadata of a transaction `computePreparedTransactionHash` has hashed: it decoded the same bytes (canonical
 * standard base64, refusing unknown fields), so neither step here can fail; the guard keeps the contract regardless.
 */
function readMetadata(preparedTransaction: string): PreparedTransactionMetadata {
  try {
    // Canonical standard base64 (the hashing library checked it), so `atob` reads it as is.
    const bytes = Uint8Array.from(atob(preparedTransaction), (char) => char.charCodeAt(0));
    const decoded = PreparedTransaction.fromBinary(bytes).metadata;
    const maxRecordTime = decoded?.maxRecordTime;
    return Object.freeze({
      actAs: Object.freeze([...(decoded?.submitterInfo?.actAs ?? [])]),
      commandId: decoded?.submitterInfo?.commandId ?? '',
      synchronizerId: decoded?.synchronizerId ?? '',
      // Read as int64, as core-tx-hashing (and Canton) hash them, so the metadata states the time the hash commits to.
      preparationTimeMicros: BigInt.asIntN(64, decoded?.preparationTime ?? 0n),
      ...(maxRecordTime !== undefined ? { maxRecordTimeMicros: BigInt.asIntN(64, maxRecordTime) } : {}),
    });
  } catch (error) {
    throw new CantonProtocolError('UNDECODABLE', "The prepared transaction's metadata cannot be decoded", {
      cause: error,
      field: 'preparedTransaction',
    });
  }
}

/** The first field of `metadata` that is not what `expected` asks for, or undefined when every field is. */
function subjectMismatch(
  metadata: PreparedTransactionMetadata,
  expected: Subject
): 'actAs' | 'commandId' | 'synchronizerId' | undefined {
  const actAs = new Set(metadata.actAs);
  if (
    actAs.size !== metadata.actAs.length ||
    actAs.size !== expected.actAs.size ||
    metadata.actAs.some((party) => !expected.actAs.has(party))
  ) {
    return 'actAs';
  }
  if (metadata.commandId !== expected.commandId) return 'commandId';
  if (!isSameSynchronizer(expected.synchronizerId, metadata.synchronizerId)) return 'synchronizerId';
  return undefined;
}

/**
 * Whether the transaction's synchronizer is `requested`: the same id, or its physical form (`requested` followed by
 * `::<protocol version>-<serial>`, as a participant names it in a prepared transaction).
 */
function isSameSynchronizer(requested: string, prepared: string): boolean {
  if (prepared === requested) return true;
  if (!prepared.startsWith(`${requested}::`)) return false;
  return PHYSICAL_SUFFIX.test(prepared.slice(requested.length + 2));
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}
