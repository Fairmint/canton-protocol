/**
 * `@fairmint/canton-protocol/transaction`: prepared transactions. A participant returns a prepared transaction with its
 * hash, and the external party signs the hash. Never sign the participant's word for it: recompute the hash from the
 * transaction bytes and check that the transaction's metadata names what you asked for. Async (WebCrypto SHA-256),
 * over `@canton-network/core-tx-hashing`; never re-exported from the root. See the README for the API.
 */
import { PreparedTransaction } from '@canton-network/core-ledger-proto';
import {
  computePreparedTransactionHash,
  TxHashingError,
  type HashingScheme as UpstreamHashingScheme,
} from '@canton-network/core-tx-hashing';
import { bytesToBase64, bytesToHex, decodeBase64, hexToBytes, isBytes } from './encoding.js';
import { CantonProtocolError, invalidInput } from './errors.js';
import { parsePartyId } from './party-id.js';

import {
  HASHING_SCHEMES,
  type HashingScheme,
  type PreparedTransactionMetadata,
  type PreparedTransactionSubject,
} from './transaction-types.js';

export { CantonProtocolError, isCantonProtocolError, type CantonProtocolErrorCode } from './errors.js';
export {
  HASHING_SCHEMES,
  type HashingScheme,
  type PreparedTransactionMetadata,
  type PreparedTransactionSubject,
} from './transaction-types.js';

/** The input of {@link verifyPreparedTransaction}. */
export interface VerifyPreparedTransactionInput {
  /** The participant's prepared transaction: its bytes, or canonical padded standard base64 as the JSON API returns it. */
  readonly preparedTransaction: string | Uint8Array;
  /** The scheme you asked the participant to prepare under (not the one its answer names; see {@link HashingScheme}). */
  readonly hashingScheme: HashingScheme;
  /**
   * The participant's hash of it: 32 bytes, as bytes, hex (either case) or base64 / base64url, trimmed. Optional: when
   * left out, nothing is compared and the result's `hash` (recomputed) is what to sign.
   */
  readonly hash?: string | Uint8Array;
  readonly expected: PreparedTransactionSubject;
}

/** What {@link verifyPreparedTransaction} verified. */
export interface VerifiedPreparedTransaction {
  /** The hash recomputed from the transaction, 64 lowercase hex characters: what the party signs. */
  readonly hash: string;
  readonly metadata: PreparedTransactionMetadata;
}

/** Typed as core-tx-hashing's schemes: a compile error if this package ever accepts one upstream does not hash. */
const SCHEMES: readonly UpstreamHashingScheme[] = HASHING_SCHEMES;
const HASH_LENGTH = 32;
const HASH_HEX_PATTERN = /^[0-9a-fA-F]{64}$/;
const PHYSICAL_SUFFIX = /^\d+-\d+$/;
const INVALID_HASH = 'hash must be a 32-byte prepared-transaction hash, as bytes, hex or base64';
const NO_DIGEST =
  'Hashing a prepared transaction needs WebCrypto SHA-256 (globalThis.crypto.subtle.digest): on React Native or Expo, install a crypto.subtle.digest polyfill first (canton-privy-sdk: installCantonPrivyExpoCrypto() from /expo)';

/**
 * Recomputes the hash of a participant's prepared transaction under `hashingScheme`, compares it with the
 * participant's `hash` (when given), then checks that the transaction's metadata acts as `expected.actAs`, under
 * `expected.commandId`, on `expected.synchronizerId`. Resolves the recomputed hash (what the party signs) and the
 * metadata. Rejects with a {@link CantonProtocolError}, whose `field` names what is refused (never a value):
 *
 * - `INVALID_INPUT`: an input is malformed (`field` `preparedTransaction`, `hashingScheme`, `hash` or `expected.*`);
 * - `UNSUPPORTED`: the platform has no WebCrypto `crypto.subtle.digest` (the message names the fix: a
 *   `crypto.subtle.digest` polyfill), or hashing failed for a reason that is not the transaction's (`cause` is the
 *   platform's error);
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
    throw invalidInput('Expected { preparedTransaction, hashingScheme, hash?, expected }');
  }
  const fields = value as Record<string, unknown>;
  const preparedTransaction = checkPreparedTransaction(fields['preparedTransaction']);
  const hashingScheme = checkScheme(fields['hashingScheme']);
  const participantHash = fields['hash'] === undefined ? undefined : decodeHash(fields['hash']);
  const expected = checkSubject(fields['expected']);

  const recomputed = await hashBytes(preparedTransaction, hashingScheme);
  if (participantHash !== undefined && !sameBytes(recomputed, participantHash)) {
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

/**
 * The hash of a prepared transaction (its bytes, or canonical padded standard base64) under `scheme`, 64 lowercase hex
 * characters: what the party signs. It checks nothing about the transaction's content; {@link verifyPreparedTransaction}
 * also compares the metadata with what was asked for. Rejects as {@link verifyPreparedTransaction} does: `INVALID_INPUT`,
 * `UNSUPPORTED` (no WebCrypto SHA-256; the message names the fix) or `UNDECODABLE`.
 */
export async function hashPreparedTransaction(
  preparedTransaction: string | Uint8Array,
  scheme: HashingScheme
): Promise<string> {
  return bytesToHex(await hashBytes(checkPreparedTransaction(preparedTransaction), checkScheme(scheme)));
}

/**
 * The metadata a prepared transaction states (its bytes, or canonical padded standard base64), read without hashing.
 * It proves nothing on its own: a participant can answer any bytes. Hash the same bytes before acting on it, or use
 * {@link verifyPreparedTransaction}, which does both. Throws `INVALID_INPUT` (not bytes or base64) or `UNDECODABLE`
 * (not a `PreparedTransaction`).
 */
export function decodePreparedTransactionMetadata(
  preparedTransaction: string | Uint8Array
): PreparedTransactionMetadata {
  return readMetadata(checkPreparedTransaction(preparedTransaction));
}

/**
 * The transaction as core-tx-hashing reads it: a copy of the bytes (so the caller cannot change them between the hash
 * and the metadata read), or the base64 string, which core-tx-hashing checks (`INVALID_INPUT` for anything else).
 */
function checkPreparedTransaction(value: unknown): string | Uint8Array {
  if (isBytes(value)) return Uint8Array.from(value);
  if (typeof value !== 'string') {
    throw invalidInput('preparedTransaction must be bytes or a base64 string', 'preparedTransaction');
  }
  return value;
}

function checkScheme(value: unknown): HashingScheme {
  if (typeof value !== 'string' || !(SCHEMES as readonly string[]).includes(value)) {
    throw invalidInput(`hashingScheme must be one of ${HASHING_SCHEMES.join(', ')}`, 'hashingScheme');
  }
  return value as HashingScheme;
}

/** core-tx-hashing's hash of the transaction, with its refusals mapped to this package's codes. */
async function hashBytes(preparedTransaction: string | Uint8Array, scheme: HashingScheme): Promise<Uint8Array> {
  const subtle = (globalThis as { readonly crypto?: { readonly subtle?: Partial<SubtleCrypto> } }).crypto?.subtle;
  if (typeof subtle?.digest !== 'function') throw new CantonProtocolError('UNSUPPORTED', NO_DIGEST);
  try {
    return await computePreparedTransactionHash(preparedTransaction, scheme);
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
}

/** The participant's 32-byte hash, from hex (either case) or base64 / base64url. */
function decodeHash(value: unknown): Uint8Array {
  if (isBytes(value)) {
    if (value.length !== HASH_LENGTH) throw invalidInput(INVALID_HASH, 'hash');
    return Uint8Array.from(value);
  }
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
 * The metadata of a transaction given as bytes or canonical padded standard base64 (refused otherwise, as
 * core-tx-hashing refuses it): `UNDECODABLE` when the bytes are not a `PreparedTransaction`.
 */
function readMetadata(preparedTransaction: string | Uint8Array): PreparedTransactionMetadata {
  let bytes: Uint8Array;
  if (typeof preparedTransaction === 'string') {
    try {
      bytes = Uint8Array.from(atob(preparedTransaction), (char) => char.charCodeAt(0));
    } catch (error) {
      throw undecodableMetadata(error);
    }
    if (bytesToBase64(bytes) !== preparedTransaction) throw undecodableMetadata(undefined);
  } else {
    bytes = preparedTransaction;
  }
  if (bytes.length === 0) throw undecodableMetadata(undefined);
  try {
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
    throw undecodableMetadata(error);
  }
}

function undecodableMetadata(cause: unknown): CantonProtocolError {
  return new CantonProtocolError('UNDECODABLE', "The prepared transaction's metadata cannot be decoded", {
    cause,
    field: 'preparedTransaction',
  });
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
