/**
 * `@fairmint/canton-protocol/transaction`: prepared transactions. A participant returns a prepared transaction with its
 * hash, and the external party signs the hash. Never sign the participant's word for it: recompute the hash from the
 * transaction bytes and check that the transaction's metadata names what you asked for. Async (WebCrypto SHA-256),
 * over `@canton-network/core-tx-hashing`; never re-exported from the root. See the README for the API.
 */
import {
  PreparedTransaction,
  type DamlTransaction_Node,
  type Exercise as ProtoExercise,
  type Identifier as ProtoIdentifier,
  type Metadata as ProtoMetadata,
  type Value as ProtoValue,
} from '@canton-network/core-ledger-proto';
import {
  computePreparedTransactionHash,
  TxHashingError,
  type HashingScheme as UpstreamHashingScheme,
} from '@canton-network/core-tx-hashing';
import { bytesToHex, decodeBase64, hexToBytes, isBytes, strictBase64 } from './encoding.js';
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
  return metadataOf(decodeProto(preparedTransaction).metadata);
}

/** The `PreparedTransaction` proto of bytes or canonical padded standard base64; `UNDECODABLE` for anything else. */
function decodeProto(preparedTransaction: string | Uint8Array): PreparedTransaction {
  const bytes = typeof preparedTransaction === 'string' ? strictBase64(preparedTransaction) : preparedTransaction;
  if (bytes === null || bytes.length === 0) throw undecodableMetadata(undefined);
  try {
    return PreparedTransaction.fromBinary(bytes);
  } catch (error) {
    throw undecodableMetadata(error);
  }
}

function metadataOf(decoded: ProtoMetadata | undefined): PreparedTransactionMetadata {
  const maxRecordTime = decoded?.maxRecordTime;
  return Object.freeze({
    actAs: Object.freeze([...(decoded?.submitterInfo?.actAs ?? [])]),
    commandId: decoded?.submitterInfo?.commandId ?? '',
    synchronizerId: decoded?.synchronizerId ?? '',
    // Read as int64, as core-tx-hashing (and Canton) hash them, so the metadata states the time the hash commits to.
    preparationTimeMicros: BigInt.asIntN(64, decoded?.preparationTime ?? 0n),
    ...(maxRecordTime !== undefined ? { maxRecordTimeMicros: BigInt.asIntN(64, maxRecordTime) } : {}),
  });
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

/** A Daml value in the Ledger JSON API's encoding (see {@link decodePreparedTransaction}). */
export type LedgerJsonValue =
  string | boolean | null | readonly LedgerJsonValue[] | { readonly [key: string]: LedgerJsonValue };

/** A template or interface as a transaction names it: by package ID. */
export interface PreparedIdentifier {
  readonly packageId: string;
  readonly moduleName: string;
  readonly entityName: string;
}

/**
 * The result of an external call an exercise made (hashing scheme V4, Canton 3.6): a deterministic call to an extension
 * service of the participant, whose result the transaction carries for replay and validation. Read as the transaction
 * states it, never interpreted. The bytes are lowercase hex, as Daml passes them to and from an external call
 * (`BytesHex`), and may be empty.
 */
export interface PreparedExternalCall {
  /** The extension service, never empty. */
  readonly extensionId: string;
  /** The function within the extension, never empty. */
  readonly functionId: string;
  /** The hash of the extension's configuration, lowercase hex. */
  readonly config: string;
  /** What was sent to the extension, lowercase hex. */
  readonly input: string;
  /** What the extension returned, lowercase hex. */
  readonly output: string;
}

/** A root node of a prepared transaction, in protocol terms. */
export type PreparedNode =
  | {
      readonly kind: 'create';
      readonly contractId: string;
      readonly packageName: string;
      readonly templateId: PreparedIdentifier;
      readonly argument: LedgerJsonValue;
      readonly signatories: readonly string[];
      readonly stakeholders: readonly string[];
    }
  | {
      readonly kind: 'exercise';
      readonly contractId: string;
      readonly packageName: string;
      readonly templateId: PreparedIdentifier;
      /** The interface the choice is exercised through, when it is an interface choice. */
      readonly interfaceId?: PreparedIdentifier;
      readonly choice: string;
      readonly consuming: boolean;
      readonly argument: LedgerJsonValue;
      readonly actingParties: readonly string[];
      /** The external calls this exercise made, in order (V4 only); empty when none. Its children's are not here. */
      readonly externalCalls: readonly PreparedExternalCall[];
    }
  | {
      readonly kind: 'fetch';
      readonly contractId: string;
      readonly packageName: string;
      readonly templateId: PreparedIdentifier;
      readonly interfaceId?: PreparedIdentifier;
      readonly actingParties: readonly string[];
    }
  | { readonly kind: 'rollback' };

/** A contract the transaction uses as input (an input contract of its metadata), with its create argument. */
export interface PreparedInputContract {
  readonly contractId: string;
  readonly packageName: string;
  readonly templateId: PreparedIdentifier;
  readonly argument: LedgerJsonValue;
}

/** A prepared transaction decoded into protocol terms: what {@link decodePreparedTransaction} returns. */
export interface DecodedPreparedTransaction {
  readonly metadata: PreparedTransactionMetadata;
  /** The root nodes, in the transaction's order. */
  readonly roots: readonly PreparedNode[];
  readonly inputContracts: readonly PreparedInputContract[];
  /**
   * Every external call in the transaction, of every exercise node (roots and their descendants alike), in the order of
   * the transaction's nodes and, within a node, in its order. Empty when none: a signer that cannot show them refuses a
   * transaction where it is not.
   */
  readonly externalCalls: readonly PreparedExternalCall[];
}

/** core-ledger-proto does not export the message type itself. */
type ProtoExternalCallResult = ProtoExercise['externalCallResults'][number];

/** Levels of a value, the outermost at level 1: core-tx-hashing's default `maxValueDepth`. */
const MAX_VALUE_DEPTH = 101;
/** Daml's timestamp range, in microseconds since the epoch: 0001-01-01T00:00:00Z to 9999-12-31T23:59:59.999999Z. */
const MIN_TIMESTAMP_MICROS = -62_135_596_800_000_000n;
const MAX_TIMESTAMP_MICROS = 253_402_300_799_999_999n;
/** Daml's date range, in days since the epoch: 0001-01-01 to 9999-12-31. */
const MIN_DATE_DAYS = -719_162;
const MAX_DATE_DAYS = 2_932_896;

class Unreadable extends Error {}

/**
 * A prepared transaction (its bytes, or canonical padded standard base64) decoded into protocol terms: its metadata, its
 * root nodes in order (create, exercise, fetch or rollback, with their arguments; an exercise with its own external
 * calls), its input contracts, and every external call of any node, root or not (`externalCalls`, empty when none;
 * hashing scheme V4 only, Canton 3.6: V2 and V3 cannot hash a transaction that has one). Values are in the Ledger JSON
 * API's encoding: records as objects (every field labelled), variants as `{ tag, value }`, enums as their constructor,
 * optionals as `null` or the value (`[]` / `[value]` when nested), text maps as objects, generic maps as `[key, value]`
 * pairs, int64 and numerics as strings exactly as the transaction writes them, dates as `YYYY-MM-DD`, timestamps as
 * ISO-8601 UTC with 0, 3 or 6 fractional digits, unit as `{}`. External call bytes are lowercase hex.
 *
 * It proves nothing on its own: hash the same bytes (`verifyPreparedTransaction`) before acting on what it reads. Throws
 * `INVALID_INPUT` (not bytes or a string) or `UNDECODABLE` (`field` `preparedTransaction`): not a `PreparedTransaction`,
 * no transaction, a root that names no node or more than one, a node (root or not) or input contract of an unknown
 * version or kind, a template without its name, an external call without its extension or function, or a value it
 * cannot write (a record field without its label, a repeated field or key, a date or time out of Daml's range, deeper
 * than 101 levels). No Splice or application knowledge: a caller maps the nodes to its own commands, and external calls
 * are read, never interpreted.
 */
export function decodePreparedTransaction(preparedTransaction: string | Uint8Array): DecodedPreparedTransaction {
  const decoded = decodeProto(checkPreparedTransaction(preparedTransaction));
  try {
    const transaction = decoded.transaction;
    if (transaction === undefined || new Set(transaction.roots).size !== transaction.roots.length) {
      throw new Unreadable();
    }
    // Indexed once (a root naming several nodes maps to null), so many roots cost no more than one scan of the nodes.
    const byId = new Map<string, DamlTransaction_Node | null>();
    const externalCalls: PreparedExternalCall[] = [];
    for (const node of transaction.nodes) {
      byId.set(node.nodeId, byId.has(node.nodeId) ? null : node);
      for (const call of externalCallsOf(node)) externalCalls.push(call);
    }
    const roots = transaction.roots.map((rootId) => {
      const node = byId.get(rootId);
      if (node === undefined || node === null) throw new Unreadable();
      return nodeOf(node);
    });
    const inputContracts = (decoded.metadata?.inputContracts ?? []).map((input) => {
      if (input.contract.oneofKind !== 'v1') throw new Unreadable();
      const { contractId, packageName, templateId, argument } = input.contract.v1;
      return Object.freeze({
        contractId: required(contractId),
        packageName: required(packageName),
        templateId: identifierOf(templateId),
        argument: toJson(argument, MAX_VALUE_DEPTH),
      });
    });
    return Object.freeze({
      metadata: metadataOf(decoded.metadata),
      roots: Object.freeze(roots),
      inputContracts: Object.freeze(inputContracts),
      externalCalls: Object.freeze(externalCalls),
    });
  } catch (error) {
    throw new CantonProtocolError('UNDECODABLE', 'The prepared transaction cannot be decoded', {
      cause: error,
      field: 'preparedTransaction',
    });
  }
}

function nodeOf(node: DamlTransaction_Node): PreparedNode {
  if (node.versionedNode.oneofKind !== 'v1') throw new Unreadable();
  const type = node.versionedNode.v1.nodeType;
  switch (type.oneofKind) {
    case 'create': {
      const create = type.create;
      return Object.freeze({
        kind: 'create',
        contractId: required(create.contractId),
        packageName: required(create.packageName),
        templateId: identifierOf(create.templateId),
        argument: toJson(create.argument, MAX_VALUE_DEPTH),
        signatories: Object.freeze([...create.signatories]),
        stakeholders: Object.freeze([...create.stakeholders]),
      });
    }
    case 'exercise': {
      const exercise = type.exercise;
      return Object.freeze({
        kind: 'exercise',
        contractId: required(exercise.contractId),
        packageName: required(exercise.packageName),
        templateId: identifierOf(exercise.templateId),
        ...(exercise.interfaceId !== undefined ? { interfaceId: identifierOf(exercise.interfaceId) } : {}),
        choice: required(exercise.choiceId),
        consuming: exercise.consuming,
        argument: toJson(exercise.chosenValue, MAX_VALUE_DEPTH),
        actingParties: Object.freeze([...exercise.actingParties]),
        externalCalls: Object.freeze(exercise.externalCallResults.map(externalCallOf)),
      });
    }
    case 'fetch': {
      const fetched = type.fetch;
      return Object.freeze({
        kind: 'fetch',
        contractId: required(fetched.contractId),
        packageName: required(fetched.packageName),
        templateId: identifierOf(fetched.templateId),
        ...(fetched.interfaceId !== undefined ? { interfaceId: identifierOf(fetched.interfaceId) } : {}),
        actingParties: Object.freeze([...fetched.actingParties]),
      });
    }
    case 'rollback':
      return Object.freeze({ kind: 'rollback' });
    default:
      throw new Unreadable();
  }
}

/**
 * The external calls of any node, root or not: those of an exercise, none for another kind. A node of an unknown version
 * or kind is refused, since it may hide calls.
 */
function externalCallsOf(node: DamlTransaction_Node): PreparedExternalCall[] {
  if (node.versionedNode.oneofKind !== 'v1') throw new Unreadable();
  const type = node.versionedNode.v1.nodeType;
  switch (type.oneofKind) {
    case 'exercise':
      return type.exercise.externalCallResults.map(externalCallOf);
    case 'create':
    case 'fetch':
    case 'rollback':
    case 'queryByKey':
      return [];
    default:
      throw new Unreadable();
  }
}

/** One external call; its bytes are read as given, empty included (a participant leaves `config` and `input` empty). */
function externalCallOf(call: ProtoExternalCallResult): PreparedExternalCall {
  return Object.freeze({
    extensionId: required(call.extensionId),
    functionId: required(call.functionId),
    config: bytesToHex(call.config),
    input: bytesToHex(call.input),
    output: bytesToHex(call.output),
  });
}

function required(value: string): string {
  if (value === '') throw new Unreadable();
  return value;
}

function identifierOf(id: ProtoIdentifier | undefined): PreparedIdentifier {
  if (id === undefined) throw new Unreadable();
  return Object.freeze({
    packageId: required(id.packageId),
    moduleName: required(id.moduleName),
    entityName: required(id.entityName),
  });
}

function toJson(value: ProtoValue | undefined, depth: number): LedgerJsonValue {
  if (value === undefined || depth <= 0) throw new Unreadable();
  const sum = value.sum;
  switch (sum.oneofKind) {
    case 'unit':
      return Object.freeze({});
    case 'bool':
      return sum.bool;
    case 'int64':
      return String(BigInt(sum.int64));
    case 'numeric':
      return sum.numeric;
    case 'party':
      return sum.party;
    case 'text':
      return sum.text;
    case 'contractId':
      return required(sum.contractId);
    case 'date':
      return isoDate(sum.date);
    case 'timestamp':
      return isoTimestamp(BigInt(sum.timestamp));
    case 'optional': {
      // As the JSON API nests them: `None` is null and `Some v` is v, except when v is itself an optional, which is
      // wrapped: `Some None` is [], `Some (Some None)` [[]], `Some (Some x)` [x], `Some (Some (Some x))` [[x]].
      const inner = sum.optional.value;
      if (inner === undefined) return null;
      if (inner.sum.oneofKind !== 'optional') return toJson(inner, depth - 1);
      if (inner.sum.optional.value === undefined) {
        // The inner `None` is a level of its own, held to the same depth limit.
        if (depth - 1 <= 0) throw new Unreadable();
        return Object.freeze([]);
      }
      return Object.freeze([toJson(inner, depth - 1)]);
    }
    case 'list':
      return Object.freeze(sum.list.elements.map((element) => toJson(element, depth - 1)));
    case 'textMap': {
      const object: Record<string, LedgerJsonValue> = {};
      for (const entry of sum.textMap.entries) {
        if (Object.hasOwn(object, entry.key)) throw new Unreadable();
        define(object, entry.key, toJson(entry.value, depth - 1));
      }
      return Object.freeze(object);
    }
    case 'genMap':
      return Object.freeze(
        sum.genMap.entries.map((entry) => Object.freeze([toJson(entry.key, depth - 1), toJson(entry.value, depth - 1)]))
      );
    case 'record': {
      const object: Record<string, LedgerJsonValue> = {};
      for (const field of sum.record.fields) {
        if (field.label === '' || Object.hasOwn(object, field.label)) throw new Unreadable();
        define(object, field.label, toJson(field.value, depth - 1));
      }
      return Object.freeze(object);
    }
    case 'variant':
      if (sum.variant.constructor === '') throw new Unreadable();
      return Object.freeze({ tag: sum.variant.constructor, value: toJson(sum.variant.value, depth - 1) });
    case 'enum':
      if (sum.enum.constructor === '') throw new Unreadable();
      return sum.enum.constructor;
    default:
      throw new Unreadable();
  }
}

/** Defined, not assigned: an own `__proto__` key must stay a field, never the object's prototype. */
function define(object: Record<string, LedgerJsonValue>, key: string, value: LedgerJsonValue): void {
  Object.defineProperty(object, key, { value, enumerable: true, writable: true, configurable: true });
}

function isoDate(days: number): string {
  if (!Number.isSafeInteger(days) || days < MIN_DATE_DAYS || days > MAX_DATE_DAYS) throw new Unreadable();
  return new Date(days * 86_400_000).toISOString().slice(0, 10);
}

/** ISO-8601 in UTC, with 0, 3 or 6 fractional digits as needed (as the Ledger JSON API writes an `Instant`). */
function isoTimestamp(micros: bigint): string {
  if (micros < MIN_TIMESTAMP_MICROS || micros > MAX_TIMESTAMP_MICROS) throw new Unreadable();
  // Floored, so a time before 1970 keeps a positive fraction.
  const fraction = ((micros % 1_000_000n) + 1_000_000n) % 1_000_000n;
  const seconds = (micros - fraction) / 1_000_000n;
  const whole = new Date(Number(seconds) * 1_000).toISOString().slice(0, 19);
  if (fraction === 0n) return `${whole}Z`;
  const digits = fraction.toString().padStart(6, '0');
  return `${whole}.${digits.endsWith('000') ? digits.slice(0, 3) : digits}Z`;
}
