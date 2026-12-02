/**
 * DA's full V2/V3/V4 prepared-transaction vector set (test/fixtures/da-tx-hashing, Apache-2.0): every participant-captured
 * transaction hashes to the hash its participant returned, its metadata reads as the visualizer's independent decoder
 * reads it, and each mutation changes the hash.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePreparedTransaction } from '@canton-network/core-tx-visualizer';
import { describe, expect, it } from 'vitest';
import {
  decodePreparedTransactionMetadata,
  hashPreparedTransaction,
  HASHING_SCHEMES,
  isCantonProtocolError,
  verifyPreparedTransaction,
  type HashingScheme,
} from '../src/transaction.js';

interface Vector {
  readonly id: string;
  readonly kind: 'accepted' | 'mutation';
  readonly scheme: HashingScheme;
  readonly preparedTransaction: string;
  readonly expected: { readonly hash: string };
  readonly source: { readonly from?: string; readonly scenario?: string };
}

const ROOT = join(import.meta.dirname, 'fixtures', 'da-tx-hashing');
const load = (folder: string): Vector[] =>
  readdirSync(join(ROOT, folder))
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => JSON.parse(readFileSync(join(ROOT, folder, name), 'utf8')) as Vector);

const CAPTURED = [...load('v2'), ...load('v3'), ...load('v4'), ...load('held-out')];
const MUTATIONS = load('mutation');
const BY_ID = new Map(CAPTURED.map((vector) => [vector.id, vector]));

/** The metadata as `@canton-network/core-tx-visualizer` (an independent decoder) reads it. */
function visualized(vector: Vector): {
  actAs: string[];
  commandId: string;
  synchronizerId: string;
  preparationTimeMicros: bigint;
  maxRecordTimeMicros?: bigint;
} {
  const metadata = decodePreparedTransaction(vector.preparedTransaction).metadata;
  const maxRecordTime = metadata?.maxRecordTime;
  return {
    actAs: [...(metadata?.submitterInfo?.actAs ?? [])],
    commandId: metadata?.submitterInfo?.commandId ?? '',
    synchronizerId: metadata?.synchronizerId ?? '',
    preparationTimeMicros: BigInt.asIntN(64, metadata?.preparationTime ?? 0n),
    ...(maxRecordTime === undefined ? {} : { maxRecordTimeMicros: BigInt.asIntN(64, maxRecordTime) }),
  };
}

describe("DA's V2/V3/V4 vector set", () => {
  it('holds every V2, V3 and V4 vector, and covers what deliverable 1 asks for', () => {
    expect([
      load('v2').length,
      load('v3').length,
      load('v4').length,
      load('held-out').length,
      MUTATIONS.length,
    ]).toEqual([24, 31, 36, 12, 22]);
    const ids = new Set(CAPTURED.map((vector) => vector.id));
    for (const id of [
      'v2-create-plain',
      'v3-fetch-in-choice',
      'v3-exercise-nonconsuming',
      'v3-rollback',
      'v3-create-and-exercise',
      'v3-input-contracts-disclosed',
      'v3-max-record-time',
      'held-out-v3-max-record-time-by-key',
      'v4-external-call',
      'v4-external-call-in-child',
      'v4-max-record-time',
    ]) {
      expect(ids.has(id)).toBe(true);
    }
    expect(CAPTURED.every((vector) => (HASHING_SCHEMES as readonly string[]).includes(vector.scheme))).toBe(true);
  });

  it.each(CAPTURED.map((vector) => [vector.id, vector] as const))(
    "%s: recomputes the participant's hash, from base64 and from bytes",
    async (_, vector) => {
      expect(await hashPreparedTransaction(vector.preparedTransaction, vector.scheme)).toBe(vector.expected.hash);
      expect(await hashPreparedTransaction(Buffer.from(vector.preparedTransaction, 'base64'), vector.scheme)).toBe(
        vector.expected.hash
      );
    }
  );

  it.each(CAPTURED.map((vector) => [vector.id, vector] as const))(
    '%s: reads the metadata as the visualizer does, and verifies against it with and without the hash',
    async (_, vector) => {
      const expectedMetadata = visualized(vector);
      expect(decodePreparedTransactionMetadata(vector.preparedTransaction)).toEqual(expectedMetadata);
      const expected = {
        actAs: expectedMetadata.actAs,
        commandId: expectedMetadata.commandId,
        // The logical synchronizer id: the transaction names its physical form (`::35-0`, `::36-0` for V4).
        synchronizerId: expectedMetadata.synchronizerId.replace(/::\d+-\d+$/, ''),
      };
      expect(expectedMetadata.synchronizerId).toMatch(
        vector.scheme === 'HASHING_SCHEME_VERSION_V4' ? /::36-0$/ : /::35-0$/
      );
      for (const hash of [
        vector.expected.hash,
        Buffer.from(vector.expected.hash, 'hex').toString('base64'),
        undefined,
      ]) {
        await expect(
          verifyPreparedTransaction({
            preparedTransaction: vector.preparedTransaction,
            hashingScheme: vector.scheme,
            ...(hash === undefined ? {} : { hash }),
            expected,
          })
        ).resolves.toEqual({ hash: vector.expected.hash, metadata: expectedMetadata });
      }
    }
  );

  it('reads max_record_time exactly where a V3 or V4 vector sets it', () => {
    const withMaxRecordTime = CAPTURED.filter(
      (vector) => decodePreparedTransactionMetadata(vector.preparedTransaction).maxRecordTimeMicros !== undefined
    ).map((vector) => vector.id);
    expect(withMaxRecordTime).toEqual([
      'v3-max-record-time',
      'v4-max-record-time',
      'held-out-v3-max-record-time-by-key',
    ]);
  });

  it.each(MUTATIONS.map((vector) => [vector.id, vector] as const))(
    '%s: one changed byte changes the hash, and the original hash is refused',
    async (_, vector) => {
      const original = BY_ID.get(vector.source.from ?? '');
      expect(original).toBeDefined();
      const hash = await hashPreparedTransaction(vector.preparedTransaction, vector.scheme);
      // V2 and V3 mutation hashes are Canton's Python example's (independent); V4's are core-tx-hashing's own, so
      // for V4 only the change of hash is evidence.
      if (vector.scheme !== 'HASHING_SCHEME_VERSION_V4') expect(hash).toBe(vector.expected.hash);
      expect(hash).not.toBe(original?.expected.hash);
      const metadata = decodePreparedTransactionMetadata(vector.preparedTransaction);
      const error: unknown = await verifyPreparedTransaction({
        preparedTransaction: vector.preparedTransaction,
        hashingScheme: vector.scheme,
        hash: original?.expected.hash ?? '',
        expected: {
          actAs: [...metadata.actAs],
          commandId: metadata.commandId,
          synchronizerId: metadata.synchronizerId,
        },
      }).catch((caught: unknown) => caught);
      expect(isCantonProtocolError(error, 'HASH_MISMATCH')).toBe(true);
    }
  );

  it('refuses a V4 vector with an external call hashed as V3, and gives another hash for one without', async () => {
    for (const id of CAPTURED.filter((vector) => vector.id.startsWith('v4-external-call')).map((vector) => vector.id)) {
      const error: unknown = await hashPreparedTransaction(
        BY_ID.get(id)?.preparedTransaction ?? '',
        'HASHING_SCHEME_VERSION_V3'
      ).catch((caught: unknown) => caught);
      expect(isCantonProtocolError(error, 'UNDECODABLE')).toBe(true);
    }
    const plain = BY_ID.get('v4-create-plain');
    expect(plain).toBeDefined();
    const asV3 = await hashPreparedTransaction(plain?.preparedTransaction ?? '', 'HASHING_SCHEME_VERSION_V3');
    expect(asV3).not.toBe(plain?.expected.hash);
  });

  it('a V3 vector hashed as V2 (a downgrade) does not give the V3 hash', async () => {
    const vector = BY_ID.get('v3-max-record-time');
    expect(vector).toBeDefined();
    const asV2 = await hashPreparedTransaction(vector?.preparedTransaction ?? '', 'HASHING_SCHEME_VERSION_V2').catch(
      (error: unknown) => error
    );
    expect(asV2).not.toBe(vector?.expected.hash);
  });
});
