/**
 * Prepared transactions: the hash recomputed from the bytes, and the metadata checked against the request. Ported from
 * canton-privy-sdk@6e4e46d `test/prepared-hash.test.ts` (the `checkPreparedTransactionHash`, `isSameSynchronizer`
 * and `preparedSubjectMismatch` cases); privy's time checks, binding-token cap and end-to-end cases stay in privy.
 */
import { randomBytes } from 'node:crypto';
import { TxHashingError } from '@canton-network/core-tx-hashing';
import { sha256 } from '@noble/hashes/sha2.js';
import { decodePreparedTransaction } from '@canton-network/core-tx-visualizer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  hashPreparedTransaction,
  isCantonProtocolError,
  verifyPreparedTransaction,
  type CantonProtocolError,
  type CantonProtocolErrorCode,
  type VerifyPreparedTransactionInput,
} from '../src/transaction.js';
import {
  CAPTURED_PARTY,
  CAPTURED_PREPARED_TRANSACTIONS,
  CAPTURED_SYNCHRONIZER,
} from './fixtures/prepared-transactions.js';
import {
  OTHER_PARTY,
  PARTY,
  PREPARATION_TIME_MICROS,
  SYNCHRONIZER,
  buildPreparedTransaction,
  encodePreparedTransaction,
  oracleHash,
  type BuildPreparedTransactionInput,
} from './prepared-transaction-builder.js';

const SUBJECT = { actAs: [PARTY], commandId: 'cmd-1', synchronizerId: SYNCHRONIZER };

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The input for a transaction built from `build`, checked against `expected`. */
async function built(
  build: BuildPreparedTransactionInput = {},
  expected: VerifyPreparedTransactionInput['expected'] = SUBJECT
): Promise<Omit<VerifyPreparedTransactionInput, 'hash'> & { readonly hash: string }> {
  const { preparedTransaction, hash, hashingScheme } = await buildPreparedTransaction(build);
  return { preparedTransaction, hashingScheme, hash, expected };
}

/** The `CantonProtocolError` `verifyPreparedTransaction(input)` rejects with (fails the test when it resolves). */
async function refusal(input: unknown): Promise<CantonProtocolError> {
  try {
    await verifyPreparedTransaction(input as VerifyPreparedTransactionInput);
  } catch (error) {
    if (!isCantonProtocolError(error)) throw error;
    return error;
  }
  throw new Error('expected a refusal');
}

async function expectRefused(
  input: unknown,
  code: CantonProtocolErrorCode,
  field?: string
): Promise<CantonProtocolError> {
  const error = await refusal(input);
  expect({ code: error.code, field: error.field }).toEqual({ code, field });
  return error;
}

const flipLast = (hex: string): string => `${hex.slice(0, -1)}${hex.endsWith('0') ? '1' : '0'}`;

describe('verifyPreparedTransaction on real participant vectors', () => {
  it.each(CAPTURED_PREPARED_TRANSACTIONS)(
    "recomputes a real participant's $scheme hash and reads the transaction's metadata",
    async (fixture) => {
      // The participant's own hash is the independent witness; the oracle (core-tx-hashing 1.3.0 inside
      // core-tx-visualizer) is a regression cross-check between library versions.
      expect(await oracleHash(fixture.preparedTransaction, fixture.scheme)).toBe(fixture.expected.hash);
      const verified = await verifyPreparedTransaction({
        preparedTransaction: fixture.preparedTransaction,
        hashingScheme: fixture.scheme,
        hash: fixture.expected.hash,
        expected: {
          actAs: [CAPTURED_PARTY],
          commandId: fixture.expected.commandId,
          synchronizerId: CAPTURED_SYNCHRONIZER,
        },
      });
      expect(verified).toEqual({
        hash: fixture.expected.hash,
        metadata: {
          actAs: [CAPTURED_PARTY],
          commandId: fixture.expected.commandId,
          // The participant names the physical synchronizer.
          synchronizerId: `${CAPTURED_SYNCHRONIZER}::35-0`,
          preparationTimeMicros: fixture.expected.preparationTimeMicros,
          // Prepared without a maxRecordTime: the key is absent.
        },
      });
      expect('maxRecordTimeMicros' in verified.metadata).toBe(false);
      expect(Object.isFrozen(verified)).toBe(true);
      expect(Object.isFrozen(verified.metadata)).toBe(true);
      expect(Object.isFrozen(verified.metadata.actAs)).toBe(true);
      // The metadata is the transaction's as the visualizer's decoder reads it.
      const decoded = decodePreparedTransaction(fixture.preparedTransaction).metadata;
      expect(verified.metadata).toEqual({
        actAs: decoded?.submitterInfo?.actAs,
        commandId: decoded?.submitterInfo?.commandId,
        synchronizerId: decoded?.synchronizerId,
        preparationTimeMicros: decoded?.preparationTime,
      });
    }
  );

  it.each(CAPTURED_PREPARED_TRANSACTIONS)(
    'accepts the $scheme hash as upper-case hex and as base64',
    async (fixture) => {
      const bytes = Buffer.from(fixture.expected.hash, 'hex');
      const expected = {
        actAs: [CAPTURED_PARTY],
        commandId: fixture.expected.commandId,
        synchronizerId: CAPTURED_SYNCHRONIZER,
      };
      for (const hash of [
        fixture.expected.hash.toUpperCase(),
        bytes.toString('base64'),
        bytes.toString('base64url'),
        ` ${fixture.expected.hash}\n`,
      ]) {
        const verified = await verifyPreparedTransaction({
          preparedTransaction: fixture.preparedTransaction,
          hashingScheme: fixture.scheme,
          hash,
          expected,
        });
        expect(verified.hash).toBe(fixture.expected.hash);
      }
    }
  );

  it.each(CAPTURED_PREPARED_TRANSACTIONS)(
    'refuses a real $scheme transaction with a hash one digit off, without echoing either hash',
    async (fixture) => {
      const error = await expectRefused(
        {
          preparedTransaction: fixture.preparedTransaction,
          hashingScheme: fixture.scheme,
          hash: flipLast(fixture.expected.hash),
          expected: { actAs: [CAPTURED_PARTY], commandId: 'any', synchronizerId: CAPTURED_SYNCHRONIZER },
        },
        'HASH_MISMATCH',
        'hash'
      );
      expect(error.message).not.toContain(fixture.expected.hash.slice(0, 16));
    }
  );

  it.each(CAPTURED_PREPARED_TRANSACTIONS)(
    'refuses the right $scheme hash under the other scheme label',
    async (fixture) => {
      await expectRefused(
        {
          preparedTransaction: fixture.preparedTransaction,
          hashingScheme:
            fixture.scheme === 'HASHING_SCHEME_VERSION_V2' ? 'HASHING_SCHEME_VERSION_V3' : 'HASHING_SCHEME_VERSION_V2',
          hash: fixture.expected.hash,
          expected: {
            actAs: [CAPTURED_PARTY],
            commandId: fixture.expected.commandId,
            synchronizerId: CAPTURED_SYNCHRONIZER,
          },
        },
        'HASH_MISMATCH',
        'hash'
      );
    }
  );

  it.each(CAPTURED_PREPARED_TRANSACTIONS)(
    'refuses a real $scheme transaction prepared for another party, after its hash matched',
    async (fixture) => {
      const error = await expectRefused(
        {
          preparedTransaction: fixture.preparedTransaction,
          hashingScheme: fixture.scheme,
          hash: fixture.expected.hash,
          expected: { actAs: [PARTY], commandId: fixture.expected.commandId, synchronizerId: CAPTURED_SYNCHRONIZER },
        },
        'UNEXPECTED',
        'actAs'
      );
      expect(error.message).not.toContain('hash-vectors-owner');
    }
  );
});

describe('verifyPreparedTransaction on built transactions', () => {
  it('verifies a transaction on the physical synchronizer under V2 and V3', async () => {
    for (const scheme of ['HASHING_SCHEME_VERSION_V2', 'HASHING_SCHEME_VERSION_V3'] as const) {
      const input = await built({ scheme });
      await expect(verifyPreparedTransaction(input)).resolves.toEqual({
        hash: input.hash,
        metadata: {
          actAs: [PARTY],
          commandId: 'cmd-1',
          synchronizerId: `${SYNCHRONIZER}::35-0`,
          preparationTimeMicros: PREPARATION_TIME_MICROS,
        },
      });
    }
  });

  it('reads maxRecordTime under V3, which covers it', async () => {
    const maxRecordTimeMicros = PREPARATION_TIME_MICROS + 300_000_000n;
    const input = await built({ scheme: 'HASHING_SCHEME_VERSION_V3', maxRecordTimeMicros });
    const verified = await verifyPreparedTransaction(input);
    expect(verified.metadata.maxRecordTimeMicros).toBe(maxRecordTimeMicros);
  });

  it('reads the times as signed int64, as the hash does, so a high-bit uint64 is before 1970', async () => {
    const UINT64 = 1n << 64n;
    for (const [stored, micros] of [
      [UINT64 - 1n, -1n],
      [UINT64 - 1000n, -1000n],
      // The Daml timestamp range's ends, 0001-01-01T00:00:00Z and 9999-12-31T23:59:59.999999Z.
      [UINT64 - 62_135_596_800_000_000n, -62_135_596_800_000_000n],
      [253_402_300_799_999_999n, 253_402_300_799_999_999n],
    ] as const) {
      const input = await built({
        scheme: 'HASHING_SCHEME_VERSION_V3',
        preparationTimeMicros: stored,
        maxRecordTimeMicros: stored,
      });
      const verified = await verifyPreparedTransaction(input);
      expect(verified.hash).toBe(input.hash);
      expect(verified.metadata.preparationTimeMicros).toBe(micros);
      expect(verified.metadata.maxRecordTimeMicros).toBe(micros);
    }
    // Read as int64, 2^63 is before year 1, which the hash refuses.
    const error = await expectRefused(
      {
        preparedTransaction: encodePreparedTransaction({ preparationTimeMicros: 1n << 63n }),
        hashingScheme: 'HASHING_SCHEME_VERSION_V2',
        hash: 'ab'.repeat(32),
        expected: SUBJECT,
      },
      'UNDECODABLE',
      'preparedTransaction'
    );
    expect((error.cause as TxHashingError).path).toBe('metadata.preparationTime');
    // A maxRecordTime the hash (and Canton) read as already past is reported as past, not as a far-future expiry.
    const stated = await buildPreparedTransaction({
      scheme: 'HASHING_SCHEME_VERSION_V3',
      maxRecordTimeMicros: UINT64 - 1000n,
    });
    const verified = await verifyPreparedTransaction({ ...stated, expected: SUBJECT });
    expect(verified.metadata.maxRecordTimeMicros).toBeLessThan(PREPARATION_TIME_MICROS);
  });

  it('refuses a V2 transaction that sets maxRecordTime, which V2 does not cover', async () => {
    const error = await expectRefused(
      {
        preparedTransaction: encodePreparedTransaction({ maxRecordTimeMicros: PREPARATION_TIME_MICROS + 1n }),
        hashingScheme: 'HASHING_SCHEME_VERSION_V2',
        hash: 'ab'.repeat(32),
        expected: SUBJECT,
      },
      'UNDECODABLE',
      'preparedTransaction'
    );
    expect(error.cause).toBeInstanceOf(TxHashingError);
    expect((error.cause as TxHashingError).code).toBe('FIELD_NOT_COVERED_BY_SCHEME');
    expect((error.cause as TxHashingError).path).toBe('metadata.maxRecordTime');
  });

  it("refuses a participant's hash of another transaction (a substituted transaction)", async () => {
    const shown = await buildPreparedTransaction({ note: 'shown' });
    const executed = await buildPreparedTransaction({ note: 'executed' });
    expect(executed.hash).not.toBe(shown.hash);
    await expectRefused(
      {
        preparedTransaction: executed.preparedTransaction,
        hashingScheme: executed.hashingScheme,
        hash: shown.hash,
        expected: SUBJECT,
      },
      'HASH_MISMATCH',
      'hash'
    );
  });

  it("refuses a transaction it cannot decode, with the hashing library's refusal as the cause", async () => {
    const valid = encodePreparedTransaction();
    for (const [preparedTransaction, code] of [
      ['dHg=', 'DECODE_FAILED'],
      ['', 'DECODE_FAILED'],
      // The JSON API writes canonical padded standard base64: base64url, unpadded or wrapped forms are refused.
      [Buffer.from(valid, 'base64').toString('base64url'), 'DECODE_FAILED'],
      [valid.replace(/=+$/, ''), 'DECODE_FAILED'],
      [` ${valid}`, 'DECODE_FAILED'],
      // A field the hash would not cover.
      [
        Buffer.concat([Buffer.from(valid, 'base64'), Buffer.from([0xf8, 0x06, 0x01])]).toString('base64'),
        'UNKNOWN_FIELD',
      ],
    ] as const) {
      const error = await expectRefused(
        { preparedTransaction, hashingScheme: 'HASHING_SCHEME_VERSION_V2', hash: 'ab'.repeat(32), expected: SUBJECT },
        'UNDECODABLE',
        'preparedTransaction'
      );
      expect(error.cause).toBeInstanceOf(TxHashingError);
      expect((error.cause as TxHashingError).code).toBe(code);
      expect(error.message).toContain(code);
    }
  });

  // A hostile participant (or a buggy port) answers with another transaction, hashed correctly: the hash check passes
  // and the metadata check refuses it. Checked in the order actAs, commandId, synchronizerId.
  for (const [name, field, change] of [
    ['acting as another party', 'actAs', { actAs: [OTHER_PARTY] }],
    ['acting as the party and another', 'actAs', { actAs: [PARTY, OTHER_PARTY] }],
    ['acting as the party twice', 'actAs', { actAs: [PARTY, PARTY] }],
    ['acting as no one', 'actAs', { actAs: [] }],
    ['acting as another party under another command ID', 'actAs', { actAs: [OTHER_PARTY], commandId: 'cmd-other' }],
    ['under another command ID', 'commandId', { commandId: 'cmd-other' }],
    ['under another command ID on another synchronizer', 'commandId', { commandId: 'x', synchronizerId: 'x' }],
    ['on another synchronizer', 'synchronizerId', { synchronizerId: 'other-domain::1220abcd' }],
    ['on another physical synchronizer', 'synchronizerId', { synchronizerId: 'other-domain::1220abcd::35-0' }],
    [
      'on a synchronizer whose id only starts with the requested one',
      'synchronizerId',
      { synchronizerId: `${SYNCHRONIZER}::evil` },
    ],
    ['on a longer namespace', 'synchronizerId', { synchronizerId: `${SYNCHRONIZER}1::35-0` }],
    ['on a protocol version without a serial', 'synchronizerId', { synchronizerId: `${SYNCHRONIZER}::35` }],
    ['on a doubled physical suffix', 'synchronizerId', { synchronizerId: `${SYNCHRONIZER}::35-0::1-1` }],
    ['on a non-numeric protocol version', 'synchronizerId', { synchronizerId: `${SYNCHRONIZER}::x-0` }],
    ['on no synchronizer', 'synchronizerId', { synchronizerId: '' }],
  ] as const) {
    it(`refuses a correctly hashed transaction ${name}`, async () => {
      const error = await expectRefused(await built(change), 'UNEXPECTED', field);
      expect(error.message).toBe(`The prepared transaction's ${field} differs from the expected one`);
    });
  }

  it('accepts the requested synchronizer itself and its physical form, under any protocol version and serial', async () => {
    for (const synchronizerId of [SYNCHRONIZER, `${SYNCHRONIZER}::35-0`, `${SYNCHRONIZER}::34-12`]) {
      await expect(verifyPreparedTransaction(await built({ synchronizerId }))).resolves.toMatchObject({
        metadata: { synchronizerId },
      });
    }
  });

  it('compares actAs as an exact set, in any order', async () => {
    const both = { actAs: [PARTY, OTHER_PARTY] };
    await expect(
      verifyPreparedTransaction(await built(both, { ...SUBJECT, actAs: [OTHER_PARTY, PARTY] }))
    ).resolves.toMatchObject({
      metadata: { actAs: [PARTY, OTHER_PARTY] },
    });
    await expectRefused(await built(both, { ...SUBJECT, actAs: [PARTY] }), 'UNEXPECTED', 'actAs');
    await expectRefused(await built({}, { ...SUBJECT, actAs: [PARTY, OTHER_PARTY] }), 'UNEXPECTED', 'actAs');
  });
});

describe('verifyPreparedTransaction input checks', () => {
  it('refuses a hash that is not 32 bytes of hex or base64', async () => {
    const input = await built();
    for (const hash of [
      input.hash.slice(2),
      `${input.hash}00`,
      `0x${input.hash.slice(2)}`,
      // A Canton hash (34 bytes) is a topology hash, not a prepared transaction's.
      `1220${input.hash}`,
      Buffer.from(`1220${input.hash}`, 'hex').toString('base64'),
      '',
      'not a hash',
      32,
      null,
      new Uint8Array(31),
    ]) {
      await expectRefused({ ...input, hash }, 'INVALID_INPUT', 'hash');
    }
  });

  it('names the malformed input', async () => {
    const input = await built();
    const cases: readonly [unknown, string | undefined][] = [
      [null, undefined],
      ['tx', undefined],
      [{ ...input, preparedTransaction: undefined }, 'preparedTransaction'],
      [{ ...input, preparedTransaction: 42 }, 'preparedTransaction'],
      [{ ...input, hashingScheme: 'HASHING_SCHEME_VERSION_V1' }, 'hashingScheme'],
      [{ ...input, hashingScheme: 2 }, 'hashingScheme'],
      [{ ...input, hashingScheme: undefined }, 'hashingScheme'],
      [{ ...input, expected: undefined }, 'expected'],
      [{ ...input, expected: { ...SUBJECT, actAs: [] } }, 'expected.actAs'],
      [{ ...input, expected: { ...SUBJECT, actAs: PARTY } }, 'expected.actAs'],
      [{ ...input, expected: { ...SUBJECT, actAs: [PARTY, PARTY] } }, 'expected.actAs[1]'],
      [{ ...input, expected: { ...SUBJECT, actAs: ['alice'] } }, 'expected.actAs[0]'],
      [{ ...input, expected: { ...SUBJECT, actAs: [7] } }, 'expected.actAs[0]'],
      [{ ...input, expected: { ...SUBJECT, commandId: '' } }, 'expected.commandId'],
      [{ ...input, expected: { ...SUBJECT, commandId: 1 } }, 'expected.commandId'],
      [{ ...input, expected: { ...SUBJECT, synchronizerId: '' } }, 'expected.synchronizerId'],
      [{ ...input, expected: { actAs: [PARTY], commandId: 'cmd-1' } }, 'expected.synchronizerId'],
    ];
    for (const [value, field] of cases) await expectRefused(value, 'INVALID_INPUT', field);
  });

  it('checks the inputs before hashing, so a malformed hash is refused before a bad transaction', async () => {
    await expectRefused(
      { preparedTransaction: 'dHg=', hashingScheme: 'HASHING_SCHEME_VERSION_V2', hash: 'nope', expected: SUBJECT },
      'INVALID_INPUT',
      'hash'
    );
  });
});

describe('verifyPreparedTransaction on platforms without WebCrypto', () => {
  it('refuses with UNSUPPORTED when crypto.subtle.digest is missing', async () => {
    const input = await built();
    for (const crypto of [undefined, {}, { subtle: {} }, { subtle: { digest: 'no' } }]) {
      vi.stubGlobal('crypto', crypto);
      await expectRefused(input, 'UNSUPPORTED');
    }
  });

  it('names the fix in the UNSUPPORTED message: a crypto.subtle.digest polyfill', async () => {
    const input = await built();
    vi.stubGlobal('crypto', undefined);
    const error = await expectRefused(input, 'UNSUPPORTED');
    expect(error.message).toMatch(/crypto\.subtle\.digest polyfill/);
    expect(error.message).toMatch(/installCantonPrivyExpoCrypto/);
  });

  it('hashes a real vector with crypto.subtle removed and a SHA-256-only digest shim (@noble/hashes) installed', async () => {
    const fixture = CAPTURED_PREPARED_TRANSACTIONS[1];
    if (fixture === undefined) throw new Error('missing fixture');
    // React Native / Expo without WebCrypto: an app installs only `crypto.subtle.digest`, from a pure-JS SHA-256.
    vi.stubGlobal('crypto', {
      subtle: {
        digest: (algorithm: unknown, data: Uint8Array): Promise<ArrayBuffer> => {
          if (algorithm !== 'SHA-256') return Promise.reject(new Error('only SHA-256'));
          return Promise.resolve(Uint8Array.from(sha256(Uint8Array.from(data))).buffer);
        },
      },
    });
    await expect(hashPreparedTransaction(fixture.preparedTransaction, fixture.scheme)).resolves.toBe(
      fixture.expected.hash
    );
  });

  it("refuses with UNSUPPORTED, keeping the platform's error, when digest fails", async () => {
    const input = await built();
    const failure = new Error('digest failed');
    vi.stubGlobal('crypto', { subtle: { digest: () => Promise.reject(failure) } });
    const error = await expectRefused(input, 'UNSUPPORTED');
    expect(error.cause).toBe(failure);
  });
});

describe('verifyPreparedTransaction on hostile bytes', () => {
  it('only ever rejects with CantonProtocolError', async () => {
    const valid = Buffer.from(encodePreparedTransaction(), 'base64');
    const inputs: string[] = [];
    for (let round = 0; round < 150; round += 1) {
      inputs.push(randomBytes(1 + (round % 64)).toString('base64'));
      const mutated = Buffer.from(valid);
      for (let flips = 0; flips < 1 + (round % 4); flips += 1) {
        const at = randomBytes(4).readUInt32BE() % mutated.length;
        mutated[at] = (mutated[at] ?? 0) ^ (1 + ((randomBytes(1)[0] ?? 0) % 255));
      }
      inputs.push(mutated.toString('base64'));
      inputs.push(valid.subarray(0, randomBytes(4).readUInt32BE() % valid.length).toString('base64'));
    }
    for (const preparedTransaction of inputs) {
      for (const hashingScheme of ['HASHING_SCHEME_VERSION_V2', 'HASHING_SCHEME_VERSION_V3'] as const) {
        try {
          await verifyPreparedTransaction({
            preparedTransaction,
            hashingScheme,
            hash: 'ab'.repeat(32),
            expected: SUBJECT,
          });
        } catch (error) {
          expect(isCantonProtocolError(error, 'UNDECODABLE', 'HASH_MISMATCH', 'UNEXPECTED')).toBe(true);
          continue;
        }
        throw new Error('a hostile transaction verified');
      }
    }
  });
});
