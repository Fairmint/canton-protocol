/**
 * The prepared-transaction types `./transaction` and the signer type in `./signature` share. Internal module: no
 * dependency, so `./signature` never loads `@canton-network/core-tx-hashing`.
 */

/**
 * The prepared-transaction hashing schemes this package hashes, as the JSON API names them: the ones
 * `@canton-network/core-tx-hashing` hashes. V4 (Canton 3.6) adds external calls.
 */
export const HASHING_SCHEMES = Object.freeze([
  'HASHING_SCHEME_VERSION_V2',
  'HASHING_SCHEME_VERSION_V3',
  'HASHING_SCHEME_VERSION_V4',
] as const);

/**
 * A prepared-transaction hashing scheme, as the JSON API names it. Pass the scheme you asked the participant to prepare
 * under, never the one its answer names: refuse an answer that names another scheme before calling, or a participant can
 * downgrade V3 or V4 to V2, which carries no `maxRecordTime` (no ledger-enforced expiry), or V4 to V3, which does not
 * cover external calls.
 */
export type HashingScheme = (typeof HASHING_SCHEMES)[number];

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
   * (hashing schemes V3 and V4 cover it).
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
