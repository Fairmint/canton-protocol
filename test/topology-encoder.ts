/**
 * A test-only encoder of external-party onboarding topology, byte for byte what a Canton 3.7 participant's
 * generate-topology returns (canonical proto3: fields ascending, defaults omitted, `usage` packed), with knobs to build
 * the variants the check must refuse. Ported from canton-privy-sdk's `test/topology.ts`. The multi-hashes come from
 * `@canton-network/core-tx-visualizer` (the oracle) and from `node:crypto`, never from the code under test.
 */
import { createHash } from 'node:crypto';
import { computeMultiHashForTopology, computeSha256CantonHash } from '@canton-network/core-tx-visualizer';

/** One encoded field: a varint, or a length-delimited value. */
export type ProtoField =
  readonly [field: number, wire: 0, value: number] | readonly [field: number, wire: 2, value: Uint8Array];

export function varint(value: number): number[] {
  const bytes: number[] = [];
  let rest = value;
  while (rest >= 0x80) {
    bytes.push((rest % 0x80) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  bytes.push(rest);
  return bytes;
}

/** Writes `fields` in the order given, exactly (no sorting, no default omission). */
export function message(fields: readonly ProtoField[]): Uint8Array {
  const out: number[] = [];
  for (const [field, wire, value] of fields) {
    out.push(...varint(field * 8 + wire));
    if (wire === 0) out.push(...varint(value));
    else out.push(...varint(value.length), ...value);
  }
  return Uint8Array.from(out);
}

/** A proto3 scalar: omitted at its default. */
const num = (field: number, value: number): ProtoField[] => (value === 0 ? [] : [[field, 0, value]]);
const str = (field: number, value: string): ProtoField[] =>
  value === '' ? [] : [[field, 2, new TextEncoder().encode(value)]];
const sub = (field: number, value: Uint8Array): ProtoField => [field, 2, value];

export const fromBase64 = (base64: string): Uint8Array => Uint8Array.from(Buffer.from(base64, 'base64'));
export const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64');
export const base64ToHex = (base64: string): string => Buffer.from(base64, 'base64').toString('hex');
export const utf8 = (value: string): Uint8Array => new TextEncoder().encode(value);

export interface TopologyKey {
  readonly format?: number;
  /** DER SPKI (or raw) key bytes, base64. */
  readonly publicKeyBase64: string;
  readonly usage?: readonly number[];
  readonly keySpec?: number;
}

export interface TopologyParticipant {
  readonly participantUid: string;
  /** Defaults to CONFIRMATION (2). */
  readonly permission?: number;
  /** v31 hosting state; defaults to ACTIVE (4). */
  readonly state?: number;
  /** v30 only: the empty `onboarding` message. */
  readonly onboarding?: boolean;
}

export interface PartyTopologyInput {
  readonly protoVersion?: 30 | 31;
  readonly wrapperVersion?: number;
  readonly operation?: number;
  readonly serial?: number;
  readonly partyId: string;
  readonly threshold?: number;
  readonly participants: readonly TopologyParticipant[];
  readonly keys: readonly TopologyKey[];
  readonly keysThreshold?: number;
}

function encodeKey(key: TopologyKey): Uint8Array {
  return message([
    ...num(2, key.format ?? 4),
    [3, 2, fromBase64(key.publicKeyBase64)],
    [5, 2, Uint8Array.from((key.usage ?? [1, 5, 4]).flatMap(varint))],
    ...num(6, key.keySpec ?? 1),
  ]);
}

function encodeParticipant(version: 30 | 31, participant: TopologyParticipant): Uint8Array {
  return message([
    ...str(1, participant.participantUid),
    ...num(2, participant.permission ?? 2),
    ...(version === 31
      ? num(3, participant.state ?? 4)
      : participant.onboarding === true
        ? [sub(3, new Uint8Array())]
        : []),
  ]);
}

/** The inner `TopologyTransaction` bytes. */
export function encodePartyTopologyTransaction(input: PartyTopologyInput): Uint8Array {
  const version = input.protoVersion ?? 31;
  const keys = message([...input.keys.map((key) => sub(1, encodeKey(key))), ...num(2, input.keysThreshold ?? 1)]);
  const p2p = message([
    ...str(1, input.partyId),
    ...num(2, input.threshold ?? 1),
    ...input.participants.map((participant) => sub(3, encodeParticipant(version, participant))),
    sub(version === 31 ? 4 : 6, keys),
  ]);
  return message([...num(1, input.operation ?? 1), ...num(2, input.serial ?? 1), sub(3, message([sub(9, p2p)]))]);
}

/** The `UntypedVersionedMessage` around `data`. */
export function wrapTopologyTransaction(data: Uint8Array, version: number): Uint8Array {
  return message([sub(1, data), ...num(2, version)]);
}

/** One generated topology transaction, base64, as the JSON API returns it. */
export function encodePartyTopology(input: PartyTopologyInput): string {
  return toBase64(
    wrapTopologyTransaction(encodePartyTopologyTransaction(input), input.wrapperVersion ?? input.protoVersion ?? 31)
  );
}

/** The oracle's multi-hash (`@canton-network/core-tx-visualizer`), lowercase hex. Distinct transactions only. */
export async function oracleMultiHashHex(transactionsBase64: readonly string[]): Promise<string> {
  const hashes = await Promise.all(
    transactionsBase64.map((transaction) => computeSha256CantonHash(11, fromBase64(transaction)))
  );
  const combined = await computeSha256CantonHash(55, await computeMultiHashForTopology(hashes));
  return Buffer.from(combined).toString('hex');
}

/** Canton's multi-hash computed independently through `node:crypto`, deduplicating and sorting as Canton does. */
export function nodeMultiHashHex(transactionsBase64: readonly string[]): string {
  const cantonHash = (purpose: number, bytes: Buffer): Buffer => {
    const prefix = Buffer.alloc(4);
    prefix.writeInt32BE(purpose);
    return Buffer.concat([Buffer.from([0x12, 0x20]), createHash('sha256').update(prefix).update(bytes).digest()]);
  };
  const hashes = [
    ...new Set(
      transactionsBase64.map((transaction) => cantonHash(11, Buffer.from(transaction, 'base64')).toString('hex'))
    ),
  ].sort();
  const count = Buffer.alloc(4);
  count.writeInt32BE(hashes.length);
  const parts = hashes.flatMap((hash) => {
    const length = Buffer.alloc(4);
    length.writeInt32BE(34);
    return [length, Buffer.from(hash, 'hex')];
  });
  return cantonHash(55, Buffer.concat([count, ...parts])).toString('hex');
}
