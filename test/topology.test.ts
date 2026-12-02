/**
 * Topology: Canton's multi-hash, the strict PartyToParticipant decoder and the onboarding check. Ported from
 * canton-privy-sdk's `test/party-topology.test.ts`, with privy's onboarding policy (one participant with
 * CONFIRMATION, threshold 1, three key usages) passed in as the expectation.
 */
import { createHash, randomBytes } from 'node:crypto';
import { decodeTopologyTransaction } from '@canton-network/core-tx-visualizer';
import { describe, expect, it } from 'vitest';
import {
  computeTopologyMultiHash,
  computeTopologyMultiHashFromHashes,
  decodePartyToParticipantTransaction,
  isCantonProtocolError,
  isParticipantUid,
  verifyPartyOnboardingTopology,
  type CantonProtocolError,
  type CantonProtocolErrorCode,
  type PartyOnboardingTopologyExpectation,
} from '../src/topology.js';
import { computeCantonHash } from '../src/party.js';
import {
  GENERATED_TOPOLOGY,
  GENERATED_TOPOLOGY_PARTICIPANT_UID,
  GENERATED_TOPOLOGY_PARTY_ID,
  GENERATED_TOPOLOGY_PUBLIC_KEY,
  LEGACY_THREE_TRANSACTION_TOPOLOGY,
} from './fixtures/topology-vectors.js';
import { createKey, thrown } from './support.js';
import {
  base64ToHex,
  encodePartyTopology,
  encodePartyTopologyTransaction,
  fromBase64,
  message,
  nodeMultiHashHex,
  oracleMultiHashHex,
  toBase64,
  utf8,
  wrapTopologyTransaction,
  type PartyTopologyInput,
  type ProtoField,
} from './topology-encoder.js';

const EXPECTED: PartyOnboardingTopologyExpectation = {
  partyId: GENERATED_TOPOLOGY_PARTY_ID,
  publicKey: GENERATED_TOPOLOGY_PUBLIC_KEY,
  threshold: 1,
  participants: [{ participantUid: GENERATED_TOPOLOGY_PARTICIPANT_UID, permission: 'CONFIRMATION' }],
  keyUsages: ['NAMESPACE', 'PROTOCOL', 'PROOF_OF_OWNERSHIP'],
};
const BASE: PartyTopologyInput = {
  partyId: GENERATED_TOPOLOGY_PARTY_ID,
  participants: [{ participantUid: GENERATED_TOPOLOGY_PARTICIPANT_UID }],
  keys: [{ publicKeyBase64: GENERATED_TOPOLOGY_PUBLIC_KEY }],
};
const OTHER_PARTICIPANT = `participant2::1220${'cd'.repeat(32)}`;
const OBSERVER = `observer::1220${'ef'.repeat(32)}`;

/** The error `verifyPartyOnboardingTopology` throws for `transactions`, given the oracle's own hash of them. */
async function refusal(
  transactions: readonly string[],
  expected: PartyOnboardingTopologyExpectation = EXPECTED
): Promise<CantonProtocolError> {
  const distinct = [...new Set(transactions)];
  const multiHash =
    distinct.length > 0 &&
    distinct.every((transaction) => typeof transaction === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(transaction))
      ? // core-tx-hashing refuses non-canonical base64 as this package does: no oracle hash for it.
        await oracleMultiHashHex(distinct).catch(() => `1220${'00'.repeat(32)}`)
      : `1220${'00'.repeat(32)}`;
  const error = thrown(() => verifyPartyOnboardingTopology({ transactions, multiHash, expected }));
  if (!isCantonProtocolError(error)) throw new Error(`expected a CantonProtocolError, got ${String(error)}`);
  return error;
}

/** `array[index]`, which the test knows is there. */
function at<T>(array: ArrayLike<T>, index: number): T {
  const value = array[index];
  if (value === undefined) throw new Error(`no element ${index}`);
  return value;
}

function expectRefusal(error: unknown, code: CantonProtocolErrorCode, field?: string): void {
  expect(isCantonProtocolError(error, code), String(error)).toBe(true);
  if (field !== undefined) expect((error as CantonProtocolError).field).toBe(field);
}

/** A v31 transaction around hand-written `PartyToParticipant` fields. */
function v31WithPartyToParticipant(fields: readonly ProtoField[]): string {
  const transaction = message([
    [1, 0, 1],
    [2, 0, 1],
    [3, 2, message([[9, 2, message(fields)]])],
  ]);
  return toBase64(wrapTopologyTransaction(transaction, 31));
}

const keysField = (keyFields: readonly ProtoField[]): ProtoField => [
  4,
  2,
  message([
    [1, 2, message(keyFields)],
    [2, 0, 1],
  ]),
];
const KEY_FIELDS: readonly ProtoField[] = [
  [2, 0, 4],
  [3, 2, fromBase64(GENERATED_TOPOLOGY_PUBLIC_KEY)],
  [5, 2, Uint8Array.of(1, 5, 4)],
  [6, 0, 1],
];
const participantField = (participantUid: Uint8Array): ProtoField => [
  3,
  2,
  message([
    [1, 2, participantUid],
    [2, 0, 2],
    [3, 0, 4],
  ]),
];
const P2P_FIELDS: readonly ProtoField[] = [
  [1, 2, utf8(GENERATED_TOPOLOGY_PARTY_ID)],
  [2, 0, 1],
  participantField(utf8(GENERATED_TOPOLOGY_PARTICIPANT_UID)),
  keysField(KEY_FIELDS),
];

describe('computeTopologyMultiHash', () => {
  it("reproduces the participant's multi-hash of real generate-topology answers (v31 and v30)", () => {
    for (const vector of [GENERATED_TOPOLOGY.v31, GENERATED_TOPOLOGY.v30]) {
      expect(computeTopologyMultiHash(vector.topologyTransactions)).toBe(base64ToHex(vector.multiHash));
    }
  });

  it('reproduces the three-transaction vector in any order', () => {
    const transactions = LEGACY_THREE_TRANSACTION_TOPOLOGY.topologyTransactions;
    const expected = base64ToHex(LEGACY_THREE_TRANSACTION_TOPOLOGY.multiHash);
    expect(computeTopologyMultiHash(transactions)).toBe(expected);
    expect(computeTopologyMultiHash([...transactions].reverse())).toBe(expected);
    expect(computeTopologyMultiHash([at(transactions, 1), at(transactions, 2), at(transactions, 0)])).toBe(expected);
  });

  it("counts a repeated transaction once, as Canton's set of hashes does", () => {
    const transaction = at(GENERATED_TOPOLOGY.v30.topologyTransactions, 0);
    expect(computeTopologyMultiHash([transaction, transaction])).toBe(base64ToHex(GENERATED_TOPOLOGY.v30.multiHash));
  });

  it("agrees with node:crypto and core-tx-hashing's computeTopologyMultiHash on the vectors and on 200 random sets", async () => {
    const sets: string[][] = [
      [...GENERATED_TOPOLOGY.v31.topologyTransactions],
      [...GENERATED_TOPOLOGY.v30.topologyTransactions],
      [...LEGACY_THREE_TRANSACTION_TOPOLOGY.topologyTransactions],
    ];
    for (let index = 0; index < 200; index += 1) {
      const count = 1 + (index % 5);
      const set = new Set<string>();
      while (set.size < count) set.add(randomBytes(1 + Math.floor(Math.random() * 300)).toString('base64'));
      sets.push([...set]);
    }
    for (const set of sets) {
      const hash = computeTopologyMultiHash(set);
      expect(hash).toBe(nodeMultiHashHex(set));
      expect(hash).toBe(await oracleMultiHashHex(set));
    }
    // With repeats too: node:crypto and core-tx-hashing each deduplicate independently.
    const repeated = [...at(sets, 3), ...at(sets, 3)];
    expect(computeTopologyMultiHash(repeated)).toBe(nodeMultiHashHex(repeated));
    expect(computeTopologyMultiHash(repeated)).toBe(await oracleMultiHashHex(repeated));
  });

  it('hashes transactions given as bytes as it hashes their base64, mixed in one list too', () => {
    for (const set of [
      [...GENERATED_TOPOLOGY.v31.topologyTransactions],
      [...LEGACY_THREE_TRANSACTION_TOPOLOGY.topologyTransactions],
    ]) {
      const hash = computeTopologyMultiHash(set);
      expect(computeTopologyMultiHash(set.map(fromBase64))).toBe(hash);
      expect(
        computeTopologyMultiHash(set.map((transaction, index) => (index === 0 ? fromBase64(transaction) : transaction)))
      ).toBe(hash);
    }
  });

  it('hashes any number of transactions, counting a repeat once, as core-tx-hashing does', async () => {
    const many = Array.from({ length: 300 }, (_, index) => toBase64(Uint8Array.of(index % 256, index >> 8)));
    expect(computeTopologyMultiHash(many)).toBe(await oracleMultiHashHex(many));
    expect(computeTopologyMultiHash([...many, ...many])).toBe(computeTopologyMultiHash(many));
  });

  it('decodes large base64 in one linear pass (a 64 MB transaction hashes like its bytes)', () => {
    const bytes = randomBytes(64 * 1024 * 1024);
    expect(computeTopologyMultiHash([bytes.toString('base64')])).toBe(computeTopologyMultiHash([bytes]));
  });

  it('refuses an empty list and anything but non-empty bytes or canonical padded standard base64', () => {
    for (const transactions of [[], 'AA==', null]) {
      expectRefusal(
        thrown(() => computeTopologyMultiHash(transactions as string[])),
        'INVALID_INPUT',
        'transactions'
      );
    }
    for (const bad of [
      '',
      'AA',
      'A-==',
      '_w==',
      ' AA==',
      'AA==\n',
      'AB==',
      '@@@@',
      'AA=A',
      42,
      new Uint8Array(0),
      [0],
    ]) {
      expectRefusal(
        thrown(() => computeTopologyMultiHash(['AA==', bad as string])),
        'INVALID_INPUT',
        'transactions[1]'
      );
    }
  });
});

describe('computeTopologyMultiHashFromHashes and computeCantonHash', () => {
  const sets = [
    [...GENERATED_TOPOLOGY.v31.topologyTransactions],
    [...LEGACY_THREE_TRANSACTION_TOPOLOGY.topologyTransactions],
  ];

  it('gives the multi-hash of the transactions from their hashes, given as hex, base64 or bytes, in any order', () => {
    for (const set of sets) {
      const hashes = set.map((transaction) => computeCantonHash(11, fromBase64(transaction)));
      const expected = computeTopologyMultiHash(set);
      expect(computeTopologyMultiHashFromHashes(hashes)).toBe(expected);
      expect(computeTopologyMultiHashFromHashes([...hashes].reverse())).toBe(expected);
      expect(computeTopologyMultiHashFromHashes([...hashes, ...hashes])).toBe(expected);
      expect(
        computeTopologyMultiHashFromHashes(hashes.map((hash) => Buffer.from(hash, 'hex').toString('base64')))
      ).toBe(expected);
      expect(computeTopologyMultiHashFromHashes(hashes.map((hash) => Buffer.from(hash, 'hex')))).toBe(expected);
    }
  });

  it('computeCantonHash agrees with node:crypto for any int32 purpose', () => {
    const content = randomBytes(100);
    for (const purpose of [11, 12, 55, 0, -1, 2 ** 31 - 1, -(2 ** 31)]) {
      const prefix = Buffer.alloc(4);
      prefix.writeInt32BE(purpose);
      const digest = createHash('sha256').update(prefix).update(content).digest('hex');
      expect(computeCantonHash(purpose, content)).toBe(`1220${digest}`);
    }
  });

  it('refuses what is not a hash, a purpose or bytes', () => {
    for (const hashes of [[], 'x', null]) {
      expectRefusal(
        thrown(() => computeTopologyMultiHashFromHashes(hashes as string[])),
        'INVALID_INPUT',
        'hashes'
      );
    }
    for (const bad of ['', `1221${'00'.repeat(32)}`, `1220${'00'.repeat(31)}`, 42, new Uint8Array(34)]) {
      expectRefusal(
        thrown(() => computeTopologyMultiHashFromHashes([`1220${'00'.repeat(32)}`, bad as string])),
        'INVALID_INPUT',
        'hashes[1]'
      );
    }
    for (const purpose of [1.5, 2 ** 31, -(2 ** 31) - 1, Number.NaN, '11']) {
      expectRefusal(
        thrown(() => computeCantonHash(purpose as number, new Uint8Array(1))),
        'INVALID_INPUT',
        'purpose'
      );
    }
    expectRefusal(
      thrown(() => computeCantonHash(11, 'AA==' as unknown as Uint8Array)),
      'INVALID_INPUT',
      'content'
    );
  });
});

describe('decodePartyToParticipantTransaction', () => {
  const visualized = (transaction: string): unknown => {
    const { version, transaction: decoded } = decodeTopologyTransaction(transaction, { readUnknownField: 'throw' });
    const mapping = decoded.mapping?.mapping;
    if (mapping?.oneofKind !== 'partyToParticipant') throw new Error('not a PartyToParticipant');
    const p2p = mapping.partyToParticipant;
    return {
      protoVersion: version,
      operation: decoded.operation,
      serial: decoded.serial,
      party: p2p.party,
      threshold: p2p.threshold,
      participants: p2p.participants.map((participant) => ({
        participantUid: participant.participantUid,
        permission: participant.permission,
        ...('state' in participant ? { state: participant.state } : {}),
      })),
      partySigningKeys: {
        keys: (p2p.partySigningKeys?.keys ?? []).map((key) => {
          // The decoder refuses the deprecated scheme, so it is always unset here.
          // eslint-disable-next-line @typescript-eslint/no-deprecated
          expect(key.scheme).toBe(0);
          return {
            format: key.format,
            publicKey: Buffer.from(key.publicKey).toString('hex'),
            usage: key.usage,
            keySpec: key.keySpec,
          };
        }),
        threshold: p2p.partySigningKeys?.threshold ?? 0,
      },
    };
  };
  const ours = (transaction: string): unknown => {
    const decoded = decodePartyToParticipantTransaction(transaction);
    expect(decodePartyToParticipantTransaction(fromBase64(transaction))).toEqual(decoded);
    return {
      ...decoded,
      partySigningKeys: {
        keys: (decoded.partySigningKeys?.keys ?? []).map((key) => ({
          ...key,
          publicKey: Buffer.from(key.publicKey).toString('hex'),
        })),
        threshold: decoded.partySigningKeys?.threshold ?? 0,
      },
    };
  };

  it('reads what the visualizer reads, on the real vectors and generated variants', () => {
    const variants: PartyTopologyInput[] = [
      { ...BASE, protoVersion: 31 },
      { ...BASE, protoVersion: 30 },
      {
        ...BASE,
        protoVersion: 31,
        threshold: 2,
        participants: [
          { participantUid: GENERATED_TOPOLOGY_PARTICIPANT_UID, permission: 3, state: 3 },
          { participantUid: OTHER_PARTICIPANT, permission: 1 },
        ],
        keys: [
          { publicKeyBase64: GENERATED_TOPOLOGY_PUBLIC_KEY, usage: [4] },
          { publicKeyBase64: GENERATED_TOPOLOGY_PUBLIC_KEY, format: 1, keySpec: 2 },
        ],
        keysThreshold: 2,
        operation: 2,
        serial: 7,
      },
      { ...BASE, protoVersion: 30, serial: 300, threshold: 129 },
    ];
    for (const transaction of [
      ...GENERATED_TOPOLOGY.v31.topologyTransactions,
      ...GENERATED_TOPOLOGY.v30.topologyTransactions,
      // The legacy PartyToParticipant names no keys.
      at(LEGACY_THREE_TRANSACTION_TOPOLOGY.topologyTransactions, 2),
      ...variants.map(encodePartyTopology),
    ]) {
      expect(ours(transaction)).toEqual(visualized(transaction));
    }
  });

  it("reads the real v31 and v30 answers' party, hosting and key", () => {
    const derKey = fromBase64(GENERATED_TOPOLOGY_PUBLIC_KEY);
    for (const [version, vector] of [
      [31, GENERATED_TOPOLOGY.v31],
      [30, GENERATED_TOPOLOGY.v30],
    ] as const) {
      expect(decodePartyToParticipantTransaction(at(vector.topologyTransactions, 0))).toEqual({
        protoVersion: version,
        operation: 1,
        serial: 1,
        party: GENERATED_TOPOLOGY_PARTY_ID,
        threshold: 1,
        participants: [
          {
            participantUid: GENERATED_TOPOLOGY_PARTICIPANT_UID,
            permission: 2,
            ...(version === 31 ? { state: 4 } : {}),
          },
        ],
        partySigningKeys: { keys: [{ format: 4, publicKey: derKey, usage: [1, 5, 4], keySpec: 1 }], threshold: 1 },
      });
    }
  });

  it("never shares the caller's buffer", () => {
    const bytes = fromBase64(at(GENERATED_TOPOLOGY.v31.topologyTransactions, 0));
    const decoded = decodePartyToParticipantTransaction(bytes);
    const key = at(decoded.partySigningKeys?.keys ?? [], 0).publicKey;
    const before = Uint8Array.from(key);
    bytes.fill(0);
    expect(key).toEqual(before);
  });

  it("never shares a Node Buffer's memory", () => {
    const buffer = Buffer.from(at(GENERATED_TOPOLOGY.v31.topologyTransactions, 0), 'base64');
    const decoded = decodePartyToParticipantTransaction(buffer);
    const key = at(decoded.partySigningKeys?.keys ?? [], 0).publicKey;
    const before = Uint8Array.from(key);
    buffer.fill(0);
    expect(key).toEqual(before);
  });

  it('refuses anything but strict base64 or bytes of a PartyToParticipant, naming the field transaction', () => {
    const v31 = at(GENERATED_TOPOLOGY.v31.topologyTransactions, 0);
    for (const value of [undefined, null, 42, [v31], { transaction: v31 }]) {
      expectRefusal(
        thrown(() => decodePartyToParticipantTransaction(value as unknown as string)),
        'INVALID_INPUT',
        'transaction'
      );
    }
    for (const value of ['', v31.replace(/=+$/, ''), ` ${v31}`, v31.replaceAll('/', '_')]) {
      expectRefusal(
        thrown(() => decodePartyToParticipantTransaction(value)),
        'UNDECODABLE',
        'transaction'
      );
    }
    for (const value of [
      at(LEGACY_THREE_TRANSACTION_TOPOLOGY.topologyTransactions, 0),
      toBase64(Uint8Array.of(...fromBase64(v31), 0)),
    ]) {
      expectRefusal(
        thrown(() => decodePartyToParticipantTransaction(value)),
        'UNDECODABLE',
        'transaction'
      );
      expectRefusal(
        thrown(() => decodePartyToParticipantTransaction(fromBase64(value))),
        'UNDECODABLE',
        'transaction'
      );
    }
  });

  it('encodes exactly as Canton does: the test encoder reproduces the real vectors', () => {
    expect(encodePartyTopology({ ...BASE, protoVersion: 31 })).toBe(GENERATED_TOPOLOGY.v31.topologyTransactions[0]);
    expect(encodePartyTopology({ ...BASE, protoVersion: 30 })).toBe(GENERATED_TOPOLOGY.v30.topologyTransactions[0]);
    expect(v31WithPartyToParticipant(P2P_FIELDS)).toBe(GENERATED_TOPOLOGY.v31.topologyTransactions[0]);
  });
});

describe('verifyPartyOnboardingTopology', () => {
  it('accepts the real v31 and v30 answers, the multi-hash given as base64, hex or uppercase hex', () => {
    for (const vector of [GENERATED_TOPOLOGY.v31, GENERATED_TOPOLOGY.v30]) {
      const hash = base64ToHex(vector.multiHash);
      for (const multiHash of [vector.multiHash, hash, hash.toUpperCase()]) {
        const verified = verifyPartyOnboardingTopology({
          transactions: vector.topologyTransactions,
          multiHash,
          expected: EXPECTED,
        });
        expect(verified).toEqual({ multiHash: hash });
        expect(Object.isFrozen(verified)).toBe(true);
      }
    }
  });

  it('without a multi-hash, compares nothing and returns the recomputed one; the multi-hash may be bytes', () => {
    for (const vector of [GENERATED_TOPOLOGY.v31, GENERATED_TOPOLOGY.v30]) {
      const hash = base64ToHex(vector.multiHash);
      expect(verifyPartyOnboardingTopology({ transactions: vector.topologyTransactions, expected: EXPECTED })).toEqual({
        multiHash: hash,
      });
      expect(
        verifyPartyOnboardingTopology({
          transactions: vector.topologyTransactions,
          multiHash: fromBase64(vector.multiHash),
          expected: EXPECTED,
        })
      ).toEqual({ multiHash: hash });
    }
    // The content checks still run without a multi-hash.
    expectRefusal(
      thrown(() =>
        verifyPartyOnboardingTopology({
          transactions: GENERATED_TOPOLOGY.v31.topologyTransactions,
          expected: { ...EXPECTED, threshold: 2 },
        })
      ),
      'UNEXPECTED',
      'threshold'
    );
  });

  it('accepts the expected key raw or DER, as base64 or bytes', () => {
    const der = fromBase64(GENERATED_TOPOLOGY_PUBLIC_KEY);
    const vector = GENERATED_TOPOLOGY.v31;
    for (const publicKey of [der, der.subarray(12), toBase64(der.subarray(12))]) {
      expect(
        verifyPartyOnboardingTopology({
          transactions: vector.topologyTransactions,
          multiHash: vector.multiHash,
          expected: { ...EXPECTED, publicKey },
        }).multiHash
      ).toBe(base64ToHex(vector.multiHash));
    }
  });

  it('refuses a participant multi-hash that is not the hash of its transactions, and a malformed one', () => {
    const vector = GENERATED_TOPOLOGY.v31;
    for (const multiHash of [GENERATED_TOPOLOGY.v30.multiHash, `1220${'00'.repeat(32)}`]) {
      const error = thrown(() =>
        verifyPartyOnboardingTopology({ transactions: vector.topologyTransactions, multiHash, expected: EXPECTED })
      );
      expectRefusal(error, 'HASH_MISMATCH', 'multiHash');
      // The message names neither hash.
      expect((error as Error).message).not.toMatch(/1220|EiB/);
    }
    for (const multiHash of [base64ToHex(vector.multiHash).slice(4), '', `1221${'00'.repeat(32)}`, 42]) {
      expectRefusal(
        thrown(() =>
          verifyPartyOnboardingTopology({
            transactions: vector.topologyTransactions,
            multiHash: multiHash as string,
            expected: EXPECTED,
          })
        ),
        'INVALID_INPUT',
        'multiHash'
      );
    }
  });

  it('refuses any number of transactions but one, a repeat and the three-transaction shape', async () => {
    const transaction = at(GENERATED_TOPOLOGY.v31.topologyTransactions, 0);
    for (const transactions of [
      [],
      [transaction, transaction],
      [transaction, at(GENERATED_TOPOLOGY.v30.topologyTransactions, 0)],
      [...LEGACY_THREE_TRANSACTION_TOPOLOGY.topologyTransactions],
    ]) {
      expectRefusal(await refusal(transactions), 'UNEXPECTED', 'transactions');
    }
    for (const transactions of [undefined, transaction, { 0: transaction, length: 1 }]) {
      expectRefusal(
        thrown(() =>
          verifyPartyOnboardingTopology({
            transactions: transactions as unknown as string[],
            multiHash: GENERATED_TOPOLOGY.v31.multiHash,
            expected: EXPECTED,
          })
        ),
        'INVALID_INPUT',
        'transactions'
      );
    }
    // The three-transaction shape's PartyToParticipant alone names no key.
    expectRefusal(
      await refusal([at(LEGACY_THREE_TRANSACTION_TOPOLOGY.topologyTransactions, 2)], {
        ...EXPECTED,
        participants: [
          {
            participantUid: 'participant::12202e95d2f61efe7b232b6d163fe006188af3b6b05885bd59d47e52e176501b56cd',
            permission: 'CONFIRMATION',
          },
        ],
      }),
      'UNEXPECTED',
      'partySigningKeys'
    );
    // Its other mappings are not a PartyToParticipant at all.
    for (const other of LEGACY_THREE_TRANSACTION_TOPOLOGY.topologyTransactions.slice(0, 2)) {
      expectRefusal(await refusal([other]), 'UNDECODABLE');
    }
  });

  it('refuses a topology for another party, key or participant', async () => {
    const otherKey = createKey().derBase64;
    const fingerprint = at(GENERATED_TOPOLOGY_PARTY_ID.split('::'), 1);
    const cases: [PartyTopologyInput, string][] = [
      [{ ...BASE, partyId: `bob::${fingerprint}` }, 'party'],
      [{ ...BASE, partyId: `alice::1220${'ef'.repeat(32)}` }, 'party'],
      [{ ...BASE, keys: [{ publicKeyBase64: otherKey }] }, 'partySigningKeys.keys[0].publicKey'],
      [{ ...BASE, participants: [{ participantUid: OTHER_PARTICIPANT }] }, 'participants[0].participantUid'],
    ];
    for (const [input, field] of cases) {
      for (const protoVersion of [30, 31] as const) {
        const error = await refusal([encodePartyTopology({ ...input, protoVersion })]);
        expectRefusal(error, 'UNEXPECTED', field);
        expect(error.message).toContain(field);
        // The message names the field, never a party, key or participant.
        expect(error.message).not.toMatch(/alice|bob|participant\d|1220|MCow/);
      }
    }
  });

  it('refuses anything more or other than the expectation: keys, thresholds, hosting, operation and serial', async () => {
    const extraParticipant = { participantUid: `evil::1220${'cd'.repeat(32)}` };
    const key = at(BASE.keys, 0);
    const rawKey = toBase64(fromBase64(key.publicKeyBase64).subarray(12));
    const participant = at(BASE.participants, 0);
    const cases: [PartyTopologyInput, string][] = [
      [{ ...BASE, keys: [{ ...key, format: 3, publicKeyBase64: rawKey }] }, 'partySigningKeys.keys[0].format'],
      [{ ...BASE, keys: [key, { publicKeyBase64: createKey().derBase64 }] }, 'partySigningKeys.keys'],
      [{ ...BASE, keys: [key, key] }, 'partySigningKeys.keys'],
      [{ ...BASE, keys: [] }, 'partySigningKeys.keys'],
      [{ ...BASE, keysThreshold: 2 }, 'partySigningKeys.threshold'],
      [{ ...BASE, keys: [{ ...key, usage: [1, 4] }] }, 'partySigningKeys.keys[0].usage'],
      [{ ...BASE, keys: [{ ...key, usage: [1, 5, 4, 2] }] }, 'partySigningKeys.keys[0].usage'],
      [{ ...BASE, keys: [{ ...key, usage: [1, 5, 4, 4] }] }, 'partySigningKeys.keys[0].usage'],
      [{ ...BASE, keys: [{ ...key, usage: [1, 5, 0] }] }, 'partySigningKeys.keys[0].usage'],
      [{ ...BASE, keys: [{ ...key, keySpec: 2 }] }, 'partySigningKeys.keys[0].keySpec'],
      [{ ...BASE, threshold: 2 }, 'threshold'],
      [{ ...BASE, participants: [participant, extraParticipant] }, 'participants'],
      [{ ...BASE, participants: [extraParticipant, participant] }, 'participants'],
      [{ ...BASE, participants: [] }, 'participants'],
      [{ ...BASE, participants: [{ ...participant, permission: 3 }] }, 'participants[0].permission'],
      [{ ...BASE, participants: [{ ...participant, permission: 1 }] }, 'participants[0].permission'],
      [{ ...BASE, operation: 2 }, 'operation'],
      [{ ...BASE, serial: 2 }, 'serial'],
    ];
    for (const [input, field] of cases) {
      for (const protoVersion of [30, 31] as const) {
        expectRefusal(await refusal([encodePartyTopology({ ...input, protoVersion })]), 'UNEXPECTED', field);
      }
    }
    // A v31 participant not ACTIVE: UNSPECIFIED (0), and the other states.
    for (const state of [0, 1, 2, 3]) {
      const transaction = encodePartyTopology({ ...BASE, protoVersion: 31, participants: [{ ...participant, state }] });
      expectRefusal(await refusal([transaction]), 'UNEXPECTED', 'participants[0].state');
    }
    // v30's onboarding flag is not a field the decoder reads.
    expectRefusal(
      await refusal([
        encodePartyTopology({ ...BASE, protoVersion: 30, participants: [{ ...participant, onboarding: true }] }),
      ]),
      'UNDECODABLE'
    );
  });

  it('checks a multi-hosted party against the exact set of participants and permissions, in any order', async () => {
    const expected: PartyOnboardingTopologyExpectation = {
      ...EXPECTED,
      threshold: 2,
      participants: [
        { participantUid: GENERATED_TOPOLOGY_PARTICIPANT_UID, permission: 'CONFIRMATION' },
        { participantUid: OTHER_PARTICIPANT, permission: 'CONFIRMATION' },
        { participantUid: OBSERVER, permission: 'OBSERVATION' },
      ],
    };
    const hosting = [
      { participantUid: GENERATED_TOPOLOGY_PARTICIPANT_UID, permission: 2 },
      { participantUid: OTHER_PARTICIPANT, permission: 2 },
      { participantUid: OBSERVER, permission: 3 },
    ];
    for (const protoVersion of [30, 31] as const) {
      for (const participants of [hosting, [...hosting].reverse(), [at(hosting, 1), at(hosting, 2), at(hosting, 0)]]) {
        const transaction = encodePartyTopology({ ...BASE, protoVersion, threshold: 2, participants });
        const multiHash = await oracleMultiHashHex([transaction]);
        for (const order of [expected.participants, [...expected.participants].reverse()]) {
          expect(
            verifyPartyOnboardingTopology({
              transactions: [transaction],
              multiHash,
              expected: { ...expected, participants: order },
            })
          ).toEqual({ multiHash });
        }
      }
      const refused: [PartyTopologyInput['participants'], string][] = [
        [hosting.slice(0, 2), 'participants'],
        [[...hosting, { participantUid: `extra::1220${'01'.repeat(32)}`, permission: 3 }], 'participants'],
        [[at(hosting, 0), at(hosting, 1), { ...at(hosting, 2), permission: 2 }], 'participants[2].permission'],
        [[at(hosting, 0), { ...at(hosting, 1), permission: 3 }, at(hosting, 2)], 'participants[1].permission'],
        [[at(hosting, 0), at(hosting, 0), at(hosting, 2)], 'participants[1].participantUid'],
      ];
      for (const [participants, field] of refused) {
        const transaction = encodePartyTopology({ ...BASE, protoVersion, threshold: 2, participants });
        expectRefusal(await refusal([transaction], expected), 'UNEXPECTED', field);
      }
      // The threshold is the caller's: the same hosting with threshold 1 is refused.
      const transaction = encodePartyTopology({ ...BASE, protoVersion, threshold: 1, participants: hosting });
      expectRefusal(await refusal([transaction], expected), 'UNEXPECTED', 'threshold');
    }
  });

  it('takes the permission and key usages as the caller expects them', async () => {
    const transaction = encodePartyTopology({
      ...BASE,
      participants: [{ participantUid: GENERATED_TOPOLOGY_PARTICIPANT_UID, permission: 1 }],
      keys: [{ ...at(BASE.keys, 0), usage: [4, 3] }],
    });
    const multiHash = await oracleMultiHashHex([transaction]);
    expect(
      verifyPartyOnboardingTopology({
        transactions: [transaction],
        multiHash,
        expected: {
          ...EXPECTED,
          participants: [{ participantUid: GENERATED_TOPOLOGY_PARTICIPANT_UID, permission: 'SUBMISSION' }],
          keyUsages: ['SEQUENCER_AUTHENTICATION', 'PROTOCOL'],
        },
      }).multiHash
    ).toBe(multiHash);
    expectRefusal(await refusal([transaction]), 'UNEXPECTED', 'participants[0].permission');
  });

  it('refuses another mapping and an unsupported or mislabeled protocol version', async () => {
    // A NamespaceDelegation (mapping field 2) in an otherwise valid v31 transaction.
    const delegation = toBase64(
      wrapTopologyTransaction(
        message([
          [1, 0, 1],
          [2, 0, 1],
          [3, 2, message([[2, 2, message([[1, 2, utf8('1220ab')]])]])],
        ]),
        31
      )
    );
    expectRefusal(await refusal([delegation]), 'UNDECODABLE', 'transactions');
    for (const wrapperVersion of [29, 32, 0]) {
      expectRefusal(await refusal([encodePartyTopology({ ...BASE, protoVersion: 31, wrapperVersion })]), 'UNDECODABLE');
    }
    // v30 bytes labeled v31 (party_signing_keys in field 6) and v31 bytes labeled v30.
    for (const [protoVersion, label] of [
      [30, 31],
      [31, 30],
    ] as const) {
      const transaction = toBase64(
        wrapTopologyTransaction(encodePartyTopologyTransaction({ ...BASE, protoVersion }), label)
      );
      expectRefusal(await refusal([transaction]), 'UNDECODABLE');
    }
  });

  it('refuses non-canonical encodings', async () => {
    const [party, threshold, participant, keys] = P2P_FIELDS as [ProtoField, ProtoField, ProtoField, ProtoField];
    const undecodable: [string, string][] = [
      ['unknown field', v31WithPartyToParticipant([...P2P_FIELDS, [5, 0, 1]])],
      ['field 0', v31WithPartyToParticipant([[0, 0, 1], ...P2P_FIELDS])],
      ['duplicate singular', v31WithPartyToParticipant([party, threshold, threshold, participant, keys])],
      ['duplicate keys', v31WithPartyToParticipant([party, threshold, participant, keys, keys])],
      ['out of order', v31WithPartyToParticipant([threshold, party, participant, keys])],
      ['repeat not consecutive', v31WithPartyToParticipant([party, threshold, participant, keys, participant])],
      ['encoded default', v31WithPartyToParticipant([party, [2, 0, 0], participant, keys])],
      ['empty string', v31WithPartyToParticipant([[1, 2, new Uint8Array()], threshold, participant, keys])],
      ['wrong wire type', v31WithPartyToParticipant([party, [2, 2, Uint8Array.of(1)], participant, keys])],
      ['varint over int32', v31WithPartyToParticipant([party, [2, 0, 2 ** 31], participant, keys])],
      [
        'unpacked usage',
        v31WithPartyToParticipant([
          party,
          threshold,
          participant,
          keysField([at(KEY_FIELDS, 0), at(KEY_FIELDS, 1), [5, 0, 1], [5, 0, 5], [5, 0, 4], at(KEY_FIELDS, 3)]),
        ]),
      ],
      [
        'deprecated scheme',
        v31WithPartyToParticipant([
          party,
          threshold,
          participant,
          keysField([at(KEY_FIELDS, 0), at(KEY_FIELDS, 1), [4, 0, 2], at(KEY_FIELDS, 2), at(KEY_FIELDS, 3)]),
        ]),
      ],
      ['invalid UTF-8', v31WithPartyToParticipant([[1, 2, Uint8Array.of(0xc3, 0x28)], threshold, participant, keys])],
    ];
    const vector = fromBase64(at(GENERATED_TOPOLOGY.v31.topologyTransactions, 0));
    // The wrapper's data length is 0xf0 0x01 (240): rewrite it as the three-byte 0xf0 0x81 0x00.
    const nonMinimalLength = Uint8Array.from([...vector.subarray(0, 1), 0xf0, 0x81, 0x00, ...vector.subarray(3)]);
    // Bytes edited by hand from the real vector: the operation `08 01` as the non-minimal `08 81 00`.
    const operation = vector.indexOf(0x08, 3);
    const nonMinimalOperation = Uint8Array.from([
      ...vector.subarray(0, operation + 1),
      0x81,
      0x00,
      ...vector.subarray(operation + 2),
    ]);
    undecodable.push(
      ['non-minimal length', toBase64(nonMinimalLength)],
      ['non-minimal varint', toBase64(nonMinimalOperation)],
      ['truncated', toBase64(vector.subarray(0, vector.length - 5))],
      ['trailing bytes', toBase64(Uint8Array.from([...vector, 0x00]))],
      ['trailing field', toBase64(Uint8Array.from([...vector, 0x18, 0x01]))],
      ['varint too long', toBase64(Uint8Array.of(0x10, 0xff, 0xff, 0xff, 0xff, 0x0f))],
      ['empty', ''],
      ['not base64', '%%%%'],
      ['unpadded', at(GENERATED_TOPOLOGY.v31.topologyTransactions, 0).replace(/=+$/, '')],
      ['url-safe base64', at(GENERATED_TOPOLOGY.v31.topologyTransactions, 0).replace(/\//g, '_')],
      ['whitespace', ` ${at(GENERATED_TOPOLOGY.v31.topologyTransactions, 0)}`]
    );
    expect(undecodable.at(-2)?.[1]).not.toBe(GENERATED_TOPOLOGY.v31.topologyTransactions[0]);
    for (const [why, transaction] of undecodable) {
      const error = await refusal([transaction]);
      expect(isCantonProtocolError(error, 'UNDECODABLE'), `${why}: ${error.message}`).toBe(true);
      expect(error.field).toBe('transactions');
    }
    expectRefusal(await refusal([42 as unknown as string]), 'UNDECODABLE', 'transactions');
  });

  it('reads strings byte for byte, in printable ASCII only: a byte order mark or non-ASCII byte is refused', async () => {
    const [party, threshold, participant, keys] = P2P_FIELDS as [ProtoField, ProtoField, ProtoField, ProtoField];
    const bom = '﻿';
    expect(utf8(bom)).toEqual(Uint8Array.of(0xef, 0xbb, 0xbf));
    const bomParty = v31WithPartyToParticipant([
      [1, 2, utf8(`${bom}${GENERATED_TOPOLOGY_PARTY_ID}`)],
      threshold,
      participant,
      keys,
    ]);
    // The visualizer oracle reads the mark as part of the party: a decoder that dropped it would accept this.
    expect(decodeTopologyTransaction(bomParty)).toMatchObject({
      transaction: {
        mapping: {
          mapping: {
            oneofKind: 'partyToParticipant',
            partyToParticipant: { party: `${bom}${GENERATED_TOPOLOGY_PARTY_ID}` },
          },
        },
      },
    });
    const transactions = [
      bomParty,
      v31WithPartyToParticipant([
        party,
        threshold,
        participantField(utf8(`${bom}${GENERATED_TOPOLOGY_PARTICIPANT_UID}`)),
        keys,
      ]),
      v31WithPartyToParticipant([[1, 2, utf8(`alicé::${'0'.repeat(10)}`)], threshold, participant, keys]),
      v31WithPartyToParticipant([[1, 2, utf8(`${GENERATED_TOPOLOGY_PARTY_ID}\n`)], threshold, participant, keys]),
      v31WithPartyToParticipant([[1, 2, Uint8Array.of(0x61, 0x00, 0x62)], threshold, participant, keys]),
      v31WithPartyToParticipant([[1, 2, Uint8Array.of(0x61, 0x7f)], threshold, participant, keys]),
    ];
    for (const transaction of transactions) {
      expectRefusal(await refusal([transaction]), 'UNDECODABLE', 'transactions');
    }
  });

  it('checks the expectation before the transactions, naming the field', () => {
    const vector = GENERATED_TOPOLOGY.v31;
    const otherKey = createKey();
    const participant = at(EXPECTED.participants, 0);
    const cases: [unknown, string][] = [
      [null, 'expected'],
      [{ ...EXPECTED, publicKey: 'not a key' }, 'expected.publicKey'],
      [{ ...EXPECTED, publicKey: 42 }, 'expected.publicKey'],
      [{ ...EXPECTED, publicKey: new Uint8Array(32) }, 'expected.publicKey'],
      [{ ...EXPECTED, partyId: 'alice' }, 'expected.partyId'],
      [{ ...EXPECTED, partyId: undefined }, 'expected.partyId'],
      [{ ...EXPECTED, publicKey: otherKey.derBase64 }, 'expected.partyId'],
      [{ ...EXPECTED, threshold: 0 }, 'expected.threshold'],
      [{ ...EXPECTED, threshold: 1.5 }, 'expected.threshold'],
      [{ ...EXPECTED, threshold: '1' }, 'expected.threshold'],
      [{ ...EXPECTED, participants: [] }, 'expected.participants'],
      [{ ...EXPECTED, participants: 'p' }, 'expected.participants'],
      [{ ...EXPECTED, participants: [null] }, 'expected.participants[0]'],
      // eslint-disable-next-line no-sparse-arrays
      [{ ...EXPECTED, participants: [, participant] }, 'expected.participants[0]'],
      [{ ...EXPECTED, participants: [participant, participant] }, 'expected.participants[1].participantUid'],
      [
        { ...EXPECTED, participants: [{ ...participant, participantUid: `PAR::${participant.participantUid}` }] },
        'expected.participants[0].participantUid',
      ],
      [
        { ...EXPECTED, participants: [{ ...participant, permission: 'confirmation' }] },
        'expected.participants[0].permission',
      ],
      [
        { ...EXPECTED, participants: [{ ...participant, permission: 'toString' }] },
        'expected.participants[0].permission',
      ],
      [{ ...EXPECTED, keyUsages: [] }, 'expected.keyUsages'],
      [{ ...EXPECTED, keyUsages: ['NAMESPACE', 'NAMESPACE'] }, 'expected.keyUsages'],
      [{ ...EXPECTED, keyUsages: ['NAMESPACE', 'IDENTITY_DELEGATION'] }, 'expected.keyUsages[1]'],
      [{ ...EXPECTED, keyUsages: ['constructor'] }, 'expected.keyUsages[0]'],
    ];
    for (const [expected, field] of cases) {
      const error = thrown(() =>
        verifyPartyOnboardingTopology({
          // Not even read: the expectation is checked first.
          transactions: [],
          multiHash: vector.multiHash,
          expected: expected as PartyOnboardingTopologyExpectation,
        })
      );
      expectRefusal(error, 'INVALID_INPUT', field);
      expect((error as Error).message).not.toMatch(/alice|participant1|1220|MCow/);
    }
    for (const input of [null, undefined, 'x']) {
      expectRefusal(
        thrown(() => verifyPartyOnboardingTopology(input as never)),
        'INVALID_INPUT'
      );
    }
  });

  it('throws only CantonProtocolError on hostile bytes (fuzz)', () => {
    const vector = fromBase64(at(GENERATED_TOPOLOGY.v31.topologyTransactions, 0));
    const codes = new Set<string>();
    for (let index = 0; index < 2000; index += 1) {
      let bytes: Uint8Array;
      if (index % 4 === 0) {
        bytes = randomBytes(Math.floor(Math.random() * 400));
      } else {
        bytes = Uint8Array.from(vector);
        for (let flips = 1 + (index % 3); flips > 0; flips -= 1) {
          bytes[Math.floor(Math.random() * bytes.length)] = Math.floor(Math.random() * 256);
        }
        if (index % 7 === 0) bytes = bytes.subarray(0, Math.floor(Math.random() * bytes.length));
      }
      const transaction = toBase64(bytes);
      for (const multiHash of [nodeMultiHashHex([transaction]), GENERATED_TOPOLOGY.v31.multiHash]) {
        try {
          verifyPartyOnboardingTopology({ transactions: [transaction], multiHash, expected: EXPECTED });
          codes.add('ok');
        } catch (error) {
          expect(isCantonProtocolError(error, 'UNDECODABLE', 'UNEXPECTED', 'HASH_MISMATCH'), String(error)).toBe(true);
          codes.add((error as CantonProtocolError).code);
        }
      }
    }
    expect(codes.has('UNDECODABLE')).toBe(true);
    expect(codes.size).toBeGreaterThan(1);
  });
});

describe('isParticipantUid', () => {
  it('accepts name(:name)*::1220<64 lowercase hex>, at most 255 characters', () => {
    for (const value of [
      GENERATED_TOPOLOGY_PARTICIPANT_UID,
      `a::1220${'0'.repeat(64)}`,
      `ns:sub-name_1::1220${'ab'.repeat(32)}`,
      `${'p'.repeat(185)}::1220${'ab'.repeat(32)}`,
    ]) {
      expect(isParticipantUid(value), value).toBe(true);
    }
  });

  it('refuses a prefix, another namespace form, other characters and anything over 255 characters', () => {
    const hash = `1220${'ab'.repeat(32)}`;
    for (const value of [
      `PAR::participant1::${hash}`,
      `participant1::${hash.toUpperCase()}`,
      `participant1::${hash.slice(0, -2)}`,
      `participant1::1221${'ab'.repeat(32)}`,
      `::${hash}`,
      `a:::${hash}`,
      `a:b::c::${hash}`,
      `a b::${hash}`,
      `participant1::${hash}\n`,
      ` participant1::${hash}`,
      `${'p'.repeat(186)}::${hash}`,
      `${'p'.repeat(100)}:${'q'.repeat(100)}::${hash}`,
      hash,
      '',
      42,
      null,
    ]) {
      expect(isParticipantUid(value), String(value)).toBe(false);
    }
  });
});
