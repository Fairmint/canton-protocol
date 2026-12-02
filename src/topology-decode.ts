/**
 * Topology transactions: Canton's multi-hash over them, and a strict decoder of the one shape an external party's
 * onboarding holds, a `PartyToParticipant` mapping. Internal: `./topology` exports what consumers call
 * (`decodePartyToParticipantTransaction` wraps {@link readPartyToParticipantTransaction}).
 *
 * Canton's algorithm (`TopologyTransaction.hash` and `MultiTransactionSignature.computeCombinedHash`):
 *
 * - each transaction's hash is `cantonHash(11, bytes)` over the serialized `UntypedVersionedMessage` the JSON API returns
 *   (base64), unchanged;
 * - the multi-hash is `cantonHash(55, int32be(n) || for each hash, deduplicated and sorted by its hex: int32be(34) ||
 *   hash)`.
 *
 * The decoder reads the protobuf messages by hand, strictly: fields in ascending order, each known to the message's
 * version and of its wire type, singular fields once, defaults omitted, minimal varints, packed `usage`, no trailing
 * bytes, strings in printable ASCII. Any other encoding is refused (`UNDECODABLE`), so the bytes a participant applies
 * are the bytes this decoder read.
 */
import { bytesToHex, isBytes, strictBase64 } from './encoding.js';
import { CantonProtocolError, invalidInput } from './errors.js';
import { cantonHash, decodeCantonHash } from './hash.js';

/** Canton's `HashPurpose.TopologyTransactionSignature`. */
const TOPOLOGY_TRANSACTION_PURPOSE = 11;
/** Canton's `HashPurpose.MultiTopologyTransaction`. */
const MULTI_TOPOLOGY_TRANSACTION_PURPOSE = 55;

/**
 * Canton's multi-hash of topology transactions, each given as its bytes or as base64 (what the JSON API returns),
 * canonical hex. Duplicates count once, as in Canton. Throws `INVALID_INPUT` (field `transactions`) on an empty list or
 * a transaction that is neither non-empty bytes nor strict standard base64.
 */
export function computeTopologyMultiHash(transactions: readonly (string | Uint8Array)[]): string {
  if (!Array.isArray(transactions) || transactions.length === 0) {
    throw invalidInput('transactions must be a non-empty list of topology transactions', 'transactions');
  }
  const decoded = transactions.map((transaction: unknown, index) => {
    const bytes = isBytes(transaction) && transaction.length > 0 ? transaction : strictBase64(transaction);
    if (bytes === null) {
      throw invalidInput(
        'A topology transaction is neither non-empty bytes nor canonical, padded standard base64',
        `transactions[${index}]`
      );
    }
    return bytes;
  });
  return bytesToHex(topologyMultiHash(decoded));
}

/**
 * Canton's multi-hash from the transactions' own hashes (each `cantonHash(11, transaction)`, a Canton hash as bytes, hex
 * or base64), canonical hex: for a caller that holds the hashes and not the transactions. Duplicates count once. Throws
 * `INVALID_INPUT` (field `hashes`, or `hashes[i]`) on an empty list or a value that is not a Canton hash.
 */
export function computeTopologyMultiHashFromHashes(hashes: readonly (string | Uint8Array)[]): string {
  if (!Array.isArray(hashes) || hashes.length === 0) {
    throw invalidInput('hashes must be a non-empty list of topology transaction hashes', 'hashes');
  }
  const decoded = hashes.map((hash: unknown, index) => {
    try {
      return decodeCantonHash(hash as string | Uint8Array);
    } catch {
      throw invalidInput(
        'Expected a Canton hash (1220 and a 32-byte digest) as bytes, hex or base64',
        `hashes[${index}]`
      );
    }
  });
  return bytesToHex(combineTopologyHashes(decoded));
}

/** The multi-hash of the transactions' bytes (34 bytes). */
export function topologyMultiHash(transactions: readonly Uint8Array[]): Uint8Array {
  return combineTopologyHashes(
    transactions.map((transaction) => cantonHash(TOPOLOGY_TRANSACTION_PURPOSE, transaction))
  );
}

/** `cantonHash(55, int32be(n) || for each hash, deduplicated and sorted by its hex: int32be(34) || hash)`. */
function combineTopologyHashes(hashes: readonly Uint8Array[]): Uint8Array {
  const unique = new Map<string, Uint8Array>();
  for (const hash of hashes) unique.set(bytesToHex(hash), hash);
  const sorted = [...unique].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, hash]) => hash);
  const content = new Uint8Array(4 + sorted.reduce((total, hash) => total + 4 + hash.length, 0));
  const view = new DataView(content.buffer);
  view.setInt32(0, sorted.length, false);
  let offset = 4;
  for (const hash of sorted) {
    view.setInt32(offset, hash.length, false);
    content.set(hash, offset + 4);
    offset += 4 + hash.length;
  }
  return cantonHash(MULTI_TOPOLOGY_TRANSACTION_PURPOSE, content);
}

// ---------------------------------------------------------------------------------------------------------------------
// Minimal strict protobuf reading.

type WireType = 0 | 2;

interface FieldSpec {
  readonly wire: WireType;
  /** A repeated field may repeat consecutively; a packed one is a single length-delimited record. */
  readonly repeated?: true;
  /** A sub-message: may be empty (it is present). Scalars (varints, strings, bytes) never encode their default. */
  readonly message?: true;
}

type Schema = Readonly<Record<number, FieldSpec>>;
type FieldValue = number | Uint8Array;
type Fields = Map<number, FieldValue[]>;

function undecodable(reason: string): CantonProtocolError {
  return new CantonProtocolError('UNDECODABLE', `The topology transaction is not a canonical encoding: ${reason}`, {
    field: 'transactions',
  });
}

/** A varint of at most 5 bytes, minimal, at most 2^31 - 1 (every field read here is a non-negative int32 or enum). */
function readVarint(bytes: Uint8Array, start: number): [number, number] {
  let value = 0;
  let offset = start;
  for (let index = 0; index < 5; index += 1) {
    const byte = bytes[offset];
    if (byte === undefined) throw undecodable('truncated varint');
    offset += 1;
    value += (byte & 0x7f) * 2 ** (7 * index);
    if ((byte & 0x80) === 0) {
      // Minimal: a continued varint never ends in a zero byte.
      if (index > 0 && byte === 0) throw undecodable('non-minimal varint');
      if (value > 0x7fffffff) throw undecodable('varint out of range');
      return [value, offset];
    }
  }
  throw undecodable('varint too long');
}

/** Reads one message's fields against `schema`, refusing anything a canonical encoder would not write. */
function readFields(bytes: Uint8Array, schema: Schema, name: string): Fields {
  const fields: Fields = new Map();
  let offset = 0;
  let previous = 0;
  while (offset < bytes.length) {
    let tag: number;
    [tag, offset] = readVarint(bytes, offset);
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    const spec = Object.hasOwn(schema, field) ? schema[field] : undefined;
    if (spec === undefined) throw undecodable(`${name} has an unexpected field ${field}`);
    if (wire !== spec.wire) throw undecodable(`${name} field ${field} has wire type ${wire}`);
    if (field < previous || (field === previous && spec.repeated !== true)) {
      throw undecodable(`${name} field ${field} is out of order or repeated`);
    }
    previous = field;
    let value: FieldValue;
    if (wire === 0) {
      [value, offset] = readVarint(bytes, offset);
      if (value === 0) throw undecodable(`${name} field ${field} encodes its default`);
    } else {
      let length: number;
      [length, offset] = readVarint(bytes, offset);
      if (length > bytes.length - offset) throw undecodable(`${name} field ${field} is truncated`);
      value = bytes.subarray(offset, offset + length);
      offset += length;
      if (length === 0 && spec.message !== true) throw undecodable(`${name} field ${field} encodes its default`);
    }
    const values = fields.get(field);
    if (values === undefined) fields.set(field, [value]);
    else values.push(value);
  }
  return fields;
}

// Singular fields are checked once by readFields (a repeat of a non-repeated field is refused there), so these read
// the first value.
function scalar(fields: Fields, field: number): number {
  const value = fields.get(field)?.[0];
  // An omitted scalar is its default, 0.
  return typeof value === 'number' ? value : 0;
}

function bytesField(fields: Fields, field: number): Uint8Array | undefined {
  const value = fields.get(field)?.[0];
  return typeof value === 'number' ? undefined : value;
}

/**
 * A string field in printable ASCII (0x20 to 0x7e), read byte for byte. Canton identifiers are ASCII; anything else
 * (UTF-8 beyond ASCII, a byte order mark, control characters) is refused rather than normalized, so two byte strings
 * never read as one party or participant. Also needs no `TextDecoder`.
 */
function asciiText(fields: Fields, field: number, name: string): string {
  const value = bytesField(fields, field);
  if (value === undefined) return '';
  let text = '';
  for (const byte of value) {
    if (byte < 0x20 || byte > 0x7e) throw undecodable(`${name} field ${field} is not printable ASCII`);
    text += String.fromCharCode(byte);
  }
  return text;
}

function repeatedMessages(fields: Fields, field: number): Uint8Array[] {
  return (fields.get(field) ?? []).filter((value): value is Uint8Array => typeof value !== 'number');
}

function packedVarints(bytes: Uint8Array | undefined): number[] {
  if (bytes === undefined) return [];
  const values: number[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    let value: number;
    [value, offset] = readVarint(bytes, offset);
    values.push(value);
  }
  return values;
}

/**
 * A signing key of the party, as the topology states it (the enum values as numbers): `format` a `CryptoKeyFormat` (4,
 * DER SubjectPublicKeyInfo), `publicKey` the key in that format, `usage` `SigningKeyUsage` values in encoded order,
 * `keySpec` a `SigningKeySpec` (1, `EC_CURVE25519`).
 */
export interface DecodedTopologySigningKey {
  readonly format: number;
  readonly publicKey: Uint8Array;
  readonly usage: readonly number[];
  readonly keySpec: number;
}

/**
 * A participant hosting the party. `permission` is a `ParticipantPermission` (1 `SUBMISSION`, 2 `CONFIRMATION`, 3
 * `OBSERVATION`); `state` is v31's hosting state (4 `ACTIVE`; v30 has none, and its `onboarding` flag is refused).
 */
export interface DecodedHostingParticipant {
  readonly participantUid: string;
  readonly permission: number;
  readonly state?: number;
}

/**
 * One topology transaction holding a `PartyToParticipant` mapping, as read from its bytes: `operation` a
 * `TopologyChangeOp` (1 `ADD_REPLACE`, 2 `REMOVE`), `party` the party ID, `threshold` the confirmation threshold, and
 * `partySigningKeys` (absent when the mapping names none) the party's keys and their signing threshold.
 */
export interface DecodedPartyToParticipantTransaction {
  readonly protoVersion: 30 | 31;
  readonly operation: number;
  readonly serial: number;
  readonly party: string;
  readonly threshold: number;
  readonly participants: readonly DecodedHostingParticipant[];
  readonly partySigningKeys?: {
    readonly keys: readonly DecodedTopologySigningKey[];
    readonly threshold: number;
  };
}

const WRAPPER: Schema = Object.freeze({ 1: { wire: 2 }, 2: { wire: 0 } });
const TRANSACTION: Schema = Object.freeze({ 1: { wire: 0 }, 2: { wire: 0 }, 3: { wire: 2, message: true } });
/** Only `party_to_participant` (9): every other mapping is refused. */
const MAPPING: Schema = Object.freeze({ 9: { wire: 2, message: true } });
const PARTY_TO_PARTICIPANT_V30: Schema = Object.freeze({
  1: { wire: 2 },
  2: { wire: 0 },
  3: { wire: 2, repeated: true, message: true },
  6: { wire: 2, message: true },
});
const PARTY_TO_PARTICIPANT_V31: Schema = Object.freeze({
  1: { wire: 2 },
  2: { wire: 0 },
  3: { wire: 2, repeated: true, message: true },
  4: { wire: 2, message: true },
});
/** v30's `onboarding` (3) is not listed: a participant still onboarding is refused. */
const HOSTING_PARTICIPANT_V30: Schema = Object.freeze({ 1: { wire: 2 }, 2: { wire: 0 } });
const HOSTING_PARTICIPANT_V31: Schema = Object.freeze({ 1: { wire: 2 }, 2: { wire: 0 }, 3: { wire: 0 } });
const SIGNING_KEYS: Schema = Object.freeze({ 1: { wire: 2, repeated: true, message: true }, 2: { wire: 0 } });
/** The deprecated `scheme` (4) is not listed: generate-topology leaves it unset. */
const SIGNING_PUBLIC_KEY: Schema = Object.freeze({ 2: { wire: 0 }, 3: { wire: 2 }, 5: { wire: 2 }, 6: { wire: 0 } });

function decodeSigningKey(bytes: Uint8Array): DecodedTopologySigningKey {
  const fields = readFields(bytes, SIGNING_PUBLIC_KEY, 'SigningPublicKey');
  return {
    format: scalar(fields, 2),
    publicKey: bytesField(fields, 3) ?? new Uint8Array(),
    usage: packedVarints(bytesField(fields, 5)),
    keySpec: scalar(fields, 6),
  };
}

/**
 * Reads one topology transaction (an `UntypedVersionedMessage` of version 30 or 31) that must hold a
 * `PartyToParticipant` mapping. Throws `UNDECODABLE` on anything else or on a non-canonical encoding.
 */
export function readPartyToParticipantTransaction(bytes: Uint8Array): DecodedPartyToParticipantTransaction {
  const wrapper = readFields(bytes, WRAPPER, 'UntypedVersionedMessage');
  const version = scalar(wrapper, 2);
  if (version !== 30 && version !== 31) throw undecodable(`topology protocol version ${version} is not supported`);
  const data = bytesField(wrapper, 1);
  if (data === undefined) throw undecodable('the topology transaction is empty');
  const transaction = readFields(data, TRANSACTION, 'TopologyTransaction');
  const mappingBytes = bytesField(transaction, 3);
  if (mappingBytes === undefined) throw undecodable('the transaction has no mapping');
  const p2pBytes = bytesField(readFields(mappingBytes, MAPPING, 'TopologyMapping'), 9);
  if (p2pBytes === undefined) throw undecodable('the mapping is not a PartyToParticipant');
  const p2p = readFields(
    p2pBytes,
    version === 31 ? PARTY_TO_PARTICIPANT_V31 : PARTY_TO_PARTICIPANT_V30,
    'PartyToParticipant'
  );
  const participants = repeatedMessages(p2p, 3).map((participantBytes) => {
    const fields = readFields(
      participantBytes,
      version === 31 ? HOSTING_PARTICIPANT_V31 : HOSTING_PARTICIPANT_V30,
      'HostingParticipant'
    );
    return {
      participantUid: asciiText(fields, 1, 'HostingParticipant'),
      permission: scalar(fields, 2),
      ...(version === 31 ? { state: scalar(fields, 3) } : {}),
    };
  });
  const keysBytes = bytesField(p2p, version === 31 ? 4 : 6);
  let partySigningKeys: DecodedPartyToParticipantTransaction['partySigningKeys'];
  if (keysBytes !== undefined) {
    const keys = readFields(keysBytes, SIGNING_KEYS, 'SigningKeysWithThreshold');
    partySigningKeys = { keys: repeatedMessages(keys, 1).map(decodeSigningKey), threshold: scalar(keys, 2) };
  }
  return {
    protoVersion: version,
    operation: scalar(transaction, 1),
    serial: scalar(transaction, 2),
    party: asciiText(p2p, 1, 'PartyToParticipant'),
    threshold: scalar(p2p, 2),
    participants,
    ...(partySigningKeys === undefined ? {} : { partySigningKeys }),
  };
}
