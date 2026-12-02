/**
 * A test-only builder of prepared transactions (one create node acting as `partyId`), as a participant's JSON API
 * returns them, with knobs for the variants the check must refuse. Ported from canton-privy-sdk@6e4e46d
 * `test/support.ts` (`buildPreparedTransaction`). The hash stands in for the participant's: it comes from
 * `@canton-network/core-tx-hashing` directly, the library this package wraps, never through the code under test. It
 * checks the wrapper, not the hash: the captured participant vectors are the independent witnesses of the hash.
 */
import { PreparedTransaction } from '@canton-network/core-ledger-proto';
import { computePreparedTransactionHash } from '@canton-network/core-tx-hashing';

export type TestHashingScheme = 'HASHING_SCHEME_VERSION_V2' | 'HASHING_SCHEME_VERSION_V3' | 'HASHING_SCHEME_VERSION_V4';

/** A logical synchronizer id of the test network (not a real one). */
export const SYNCHRONIZER = 'global-domain::1220abcd';
export const PARTY = `alice::1220${'ab'.repeat(32)}`;
export const OTHER_PARTY = `bob::1220${'ef'.repeat(32)}`;
/** 2026-11-20T12:00:00Z, in microseconds. */
export const PREPARATION_TIME_MICROS = 1_795_176_000_000_000n + 48n;

export interface BuildPreparedTransactionInput {
  readonly partyId?: string;
  readonly commandId?: string;
  /** Changes the create node's argument, so the transaction (and its hash) changes. */
  readonly note?: string;
  /** The metadata's synchronizer (defaults to the physical form of {@link SYNCHRONIZER}, as a participant writes it). */
  readonly synchronizerId?: string;
  readonly scheme?: TestHashingScheme;
  /** The metadata's `actAs` (defaults to `[partyId]`). */
  readonly actAs?: readonly string[];
  /** The metadata's `preparationTime`, microseconds as the `uint64` field holds them. */
  readonly preparationTimeMicros?: bigint;
  /** The metadata's `maxRecordTime`, microseconds. */
  readonly maxRecordTimeMicros?: bigint;
}

export interface BuiltPreparedTransaction {
  readonly preparedTransaction: string;
  /** The oracle's hash, lowercase hex. */
  readonly hash: string;
  readonly hashingScheme: TestHashingScheme;
}

/** The base64 bytes of a prepared transaction built from `input`, without its hash. */
export function encodePreparedTransaction(input: BuildPreparedTransactionInput = {}): string {
  const partyId = input.partyId ?? PARTY;
  const templateId = { packageId: 'ab'.repeat(32), moduleName: 'Test', entityName: 'Note' };
  const bytes = PreparedTransaction.toBinary(
    PreparedTransaction.create({
      transaction: {
        version: '2.1',
        roots: ['0'],
        nodes: [
          {
            nodeId: '0',
            versionedNode: {
              oneofKind: 'v1',
              v1: {
                nodeType: {
                  oneofKind: 'create',
                  create: {
                    lfVersion: '2.1',
                    contractId: `00${'cd'.repeat(33)}`,
                    packageName: 'test',
                    templateId,
                    argument: {
                      sum: {
                        oneofKind: 'record',
                        record: {
                          recordId: templateId,
                          fields: [
                            { label: 'owner', value: { sum: { oneofKind: 'party', party: partyId } } },
                            { label: 'note', value: { sum: { oneofKind: 'text', text: input.note ?? '' } } },
                          ],
                        },
                      },
                    },
                    signatories: [partyId],
                    stakeholders: [partyId],
                  },
                },
              },
            },
          },
        ],
        nodeSeeds: [{ nodeId: 0, seed: new Uint8Array(32).fill(1) }],
      },
      metadata: {
        submitterInfo: { actAs: [...(input.actAs ?? [partyId])], commandId: input.commandId ?? 'cmd-1' },
        synchronizerId: input.synchronizerId ?? `${SYNCHRONIZER}::35-0`,
        transactionUuid: '53a00b41-b390-4313-80eb-f3ae2f7112e1',
        preparationTime: input.preparationTimeMicros ?? PREPARATION_TIME_MICROS,
        inputContracts: [],
        ...(input.maxRecordTimeMicros !== undefined ? { maxRecordTime: input.maxRecordTimeMicros } : {}),
      },
    })
  );
  return Buffer.from(bytes).toString('base64');
}

/** A prepared transaction built from `input`, with the oracle's hash of it. */
export async function buildPreparedTransaction(
  input: BuildPreparedTransactionInput = {}
): Promise<BuiltPreparedTransaction> {
  const scheme = input.scheme ?? 'HASHING_SCHEME_VERSION_V2';
  const preparedTransaction = encodePreparedTransaction(input);
  return {
    preparedTransaction,
    hash: await oracleHash(preparedTransaction, scheme),
    hashingScheme: scheme,
  };
}

/** core-tx-hashing's hash of a base64 prepared transaction, lowercase hex. */
export async function oracleHash(preparedTransaction: string, scheme: TestHashingScheme): Promise<string> {
  return Buffer.from(await computePreparedTransactionHash(preparedTransaction, scheme)).toString('hex');
}
