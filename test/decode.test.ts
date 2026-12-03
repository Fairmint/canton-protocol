/**
 * `decodePreparedTransaction`: every DA vector (test/fixtures/da-tx-hashing, Apache-2.0) decodes, and its roots and input
 * contracts read as `@canton-network/core-tx-visualizer` (the independent decoder) reads them; values are written in the
 * Ledger JSON API's encoding; anything it cannot read is refused as UNDECODABLE.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PreparedTransaction, type DamlTransaction_Node, type Value } from '@canton-network/core-ledger-proto';
import { decodePreparedTransaction as visualize } from '@canton-network/core-tx-visualizer';
import { describe, expect, it } from 'vitest';
import {
  decodePreparedTransaction,
  decodePreparedTransactionMetadata,
  isCantonProtocolError,
} from '../src/transaction.js';

type Node = Extract<DamlTransaction_Node['versionedNode'], { oneofKind: 'v1' }>['v1'];

const ROOT = join(import.meta.dirname, 'fixtures', 'da-tx-hashing');
const VECTORS = ['v2', 'v3', 'v4', 'held-out', 'mutation'].flatMap((folder) =>
  readdirSync(join(ROOT, folder))
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map(
      (name) =>
        JSON.parse(readFileSync(join(ROOT, folder, name), 'utf8')) as { id: string; preparedTransaction: string }
    )
);
const byId = (id: string): string => {
  const vector = VECTORS.find((candidate) => candidate.id === id);
  if (vector === undefined) throw new Error(id);
  return vector.preparedTransaction;
};

interface Id {
  packageId: string;
  moduleName: string;
  entityName: string;
}
type ExternalCall = Extract<Node['nodeType'], { oneofKind: 'exercise' }>['exercise']['externalCallResults'][number];
/** An external call as the visualizer reads it, its bytes as hex through Node's Buffer. */
const visualizedCall = (call: ExternalCall): Record<string, string> => ({
  extensionId: call.extensionId,
  functionId: call.functionId,
  config: Buffer.from(call.config).toString('hex'),
  input: Buffer.from(call.input).toString('hex'),
  output: Buffer.from(call.output).toString('hex'),
});

const identifier = (id: Id | undefined): Id | undefined =>
  id === undefined ? undefined : { packageId: id.packageId, moduleName: id.moduleName, entityName: id.entityName };

/** A root node as the visualizer reads it, in the decoder's shape (arguments left out). */
function visualizedRoot(node: Node): Record<string, unknown> {
  const type = node.nodeType;
  switch (type.oneofKind) {
    case 'create':
      return {
        kind: 'create',
        contractId: type.create.contractId,
        packageName: type.create.packageName,
        templateId: identifier(type.create.templateId),
        signatories: type.create.signatories,
        stakeholders: type.create.stakeholders,
      };
    case 'exercise':
      return {
        kind: 'exercise',
        contractId: type.exercise.contractId,
        packageName: type.exercise.packageName,
        templateId: identifier(type.exercise.templateId),
        ...(type.exercise.interfaceId === undefined ? {} : { interfaceId: identifier(type.exercise.interfaceId) }),
        choice: type.exercise.choiceId,
        consuming: type.exercise.consuming,
        actingParties: type.exercise.actingParties,
        externalCalls: type.exercise.externalCallResults.map(visualizedCall),
      };
    case 'fetch':
      return {
        kind: 'fetch',
        contractId: type.fetch.contractId,
        packageName: type.fetch.packageName,
        templateId: identifier(type.fetch.templateId),
        ...(type.fetch.interfaceId === undefined ? {} : { interfaceId: identifier(type.fetch.interfaceId) }),
        actingParties: type.fetch.actingParties,
      };
    case 'rollback':
      return { kind: 'rollback' };
    default:
      throw new Error(`unexpected root ${type.oneofKind}`);
  }
}

const withoutArgument = (value: object): object =>
  Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'argument'));

/** Fails the test when a value the oracle read is missing. */
function present<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing in the oracle');
  return value;
}

describe("decodePreparedTransaction on DA's vectors", () => {
  it.each(VECTORS.map((vector) => [vector.id, vector.preparedTransaction] as const))(
    '%s: roots and input contracts read as the visualizer reads them',
    (_, preparedTransaction) => {
      const decoded = decodePreparedTransaction(preparedTransaction);
      const oracle = visualize(preparedTransaction);
      const transaction = present(oracle.transaction);
      const nodes = new Map(transaction.nodes.map((node) => [node.nodeId, node]));
      const roots = transaction.roots.map((id) => {
        const node = present(nodes.get(id)).versionedNode;
        if (node.oneofKind !== 'v1') throw new Error('not v1');
        return visualizedRoot(node.v1);
      });
      expect(decoded.roots.map(withoutArgument)).toEqual(roots);
      expect(decoded.inputContracts.map(withoutArgument)).toEqual(
        present(oracle.metadata).inputContracts.map((input) => {
          if (input.contract.oneofKind !== 'v1') throw new Error('not v1');
          const create = input.contract.v1;
          return {
            contractId: create.contractId,
            packageName: create.packageName,
            templateId: identifier(create.templateId),
          };
        })
      );
      // Every node's external calls, roots and descendants alike, in the order of the nodes.
      expect(decoded.externalCalls).toEqual(
        transaction.nodes.flatMap((node) => {
          if (node.versionedNode.oneofKind !== 'v1') throw new Error('not v1');
          const type = node.versionedNode.v1.nodeType;
          return type.oneofKind === 'exercise' ? type.exercise.externalCallResults.map(visualizedCall) : [];
        })
      );
      expect(decoded.metadata).toEqual(decodePreparedTransactionMetadata(preparedTransaction));
      expect(decodePreparedTransaction(Uint8Array.from(Buffer.from(preparedTransaction, 'base64')))).toEqual(decoded);
      expect(Object.isFrozen(decoded) && Object.isFrozen(decoded.roots) && Object.isFrozen(decoded.externalCalls)).toBe(
        true
      );
      expect(decoded.externalCalls.every((call) => Object.isFrozen(call))).toBe(true);
    }
  );

  it('covers create and exercise roots, and interface choices (fetch and rollback are only ever children here)', () => {
    const kinds = new Set(
      VECTORS.flatMap((vector) => decodePreparedTransaction(vector.preparedTransaction).roots.map((root) => root.kind))
    );
    expect([...kinds].sort()).toEqual(['create', 'exercise']);
    expect(
      VECTORS.some((vector) =>
        decodePreparedTransaction(vector.preparedTransaction).roots.some(
          (root) => root.kind === 'exercise' && root.interfaceId !== undefined
        )
      )
    ).toBe(true);
    expect(decodePreparedTransaction(byId('v3-input-contracts-disclosed')).inputContracts.length).toBeGreaterThan(0);
  });

  it('reads the external calls of the V4 vectors that make them (and of their mutations), and none elsewhere', () => {
    const withCalls = VECTORS.filter(
      (vector) => decodePreparedTransaction(vector.preparedTransaction).externalCalls.length > 0
    ).map((vector) => vector.id);
    expect(withCalls.sort()).toEqual([
      'mutation-v4-external-call-config',
      'mutation-v4-external-call-extension-id',
      'mutation-v4-external-call-function-id',
      'mutation-v4-external-call-input',
      'mutation-v4-external-call-output',
      'v4-external-call',
      'v4-external-call-empty-config-and-input',
      'v4-external-call-in-child',
      'v4-external-call-long-output',
      'v4-external-call-twice',
    ]);
    const [root] = decodePreparedTransaction(byId('v4-external-call')).roots;
    expect(root?.kind === 'exercise' && root.externalCalls).toEqual([
      {
        extensionId: 'test-extension',
        functionId: 'echo',
        config: '00ff',
        input: 'deadbeef',
        output: '594614b441f946abf428c0a0d1c2dbb5b648f65af9a5b9bdad3a38d22a3fc2d7',
      },
    ]);
    // Empty bytes are read as given, although the proto calls them required: the participant leaves them empty.
    expect(decodePreparedTransaction(byId('v4-external-call-empty-config-and-input')).externalCalls).toEqual([
      expect.objectContaining({ config: '', input: '' }),
    ]);
    expect(decodePreparedTransaction(byId('v4-external-call-twice')).externalCalls.map((call) => call.config)).toEqual([
      '',
      '01',
    ]);
    expect(decodePreparedTransaction(byId('v4-external-call-long-output')).externalCalls[0]?.output).toHaveLength(600);
    // A call made below the roots: no root shows it, the transaction's list does.
    const inChild = decodePreparedTransaction(byId('v4-external-call-in-child'));
    expect(inChild.roots.flatMap((node) => (node.kind === 'exercise' ? node.externalCalls : []))).toEqual([]);
    expect(inChild.externalCalls).toEqual([expect.objectContaining({ functionId: 'echo', input: 'beef' })]);
  });

  it('writes every kind of value in the Ledger JSON API encoding (v2-create-all-values)', () => {
    const [root] = decodePreparedTransaction(byId('v2-create-all-values')).roots;
    expect(root?.kind).toBe('create');
    const values: unknown = (root as { argument: { values: unknown } }).argument.values;
    expect(values).toEqual({
      unitValue: {},
      boolValue: true,
      int64Value: '-42',
      numericValue: '3.1415926535',
      textValue: 'héllo, мир',
      timestampValue: '2026-10-24T12:34:56.789012Z',
      dateValue: '2026-10-24',
      partyValue: expect.stringMatching(/^hash-vectors-other::1220/) as unknown,
      contractIdValue: expect.stringMatching(/^00[0-9a-f]+$/) as unknown,
      optionalValue: '7',
      listValue: ['first', 'second'],
      textMapValue: { alpha: '2', zeta: '1' },
      genMapValue: [
        ['1', 'one'],
        ['3', 'three'],
      ],
      recordValue: { name: 'pair', count: '2' },
      // Numerics stay exactly as the transaction writes them.
      variantValue: { tag: 'Circle', value: '1.5000000000' },
      enumValue: 'Green',
    });
  });
});

const TEMPLATE = { packageId: 'ab'.repeat(32), moduleName: 'Test', entityName: 'Note' };

/** A prepared transaction of one create root (or the given nodes and roots), base64. */
function build(options: {
  argument?: Value;
  roots?: string[];
  nodes?: DamlTransaction_Node[];
  noTransaction?: boolean;
}): string {
  const create = (argument: Value | undefined): Node => ({
    nodeType: {
      oneofKind: 'create',
      create: {
        lfVersion: '2.1',
        contractId: '00' + 'cd'.repeat(32),
        packageName: 'test',
        templateId: TEMPLATE,
        ...(argument === undefined ? {} : { argument }),
        signatories: ['alice::1220ab'],
        stakeholders: ['alice::1220ab'],
      },
    },
  });
  const message = PreparedTransaction.create({
    ...(options.noTransaction
      ? {}
      : {
          transaction: {
            version: '2.1',
            roots: options.roots ?? ['0'],
            nodes: options.nodes ?? [{ nodeId: '0', versionedNode: { oneofKind: 'v1', v1: create(options.argument) } }],
            nodeSeeds: [],
          },
        }),
    metadata: {
      submitterInfo: { actAs: ['alice::1220ab'], commandId: 'c' },
      synchronizerId: 's',
      preparationTime: 1n,
    },
  });
  return Buffer.from(PreparedTransaction.toBinary(message)).toString('base64');
}

const record = (...fields: [string, Value][]): Value => ({
  sum: { oneofKind: 'record', record: { fields: fields.map(([label, value]) => ({ label, value })) } },
});
const text = (value: string): Value => ({ sum: { oneofKind: 'text', text: value } });
const optional = (value?: Value): Value => ({
  sum: { oneofKind: 'optional', optional: value === undefined ? {} : { value } },
});
const argumentOf = (value: Value): unknown =>
  (decodePreparedTransaction(build({ argument: value })).roots[0] as { argument: unknown }).argument;

function expectUndecodable(run: () => unknown): void {
  try {
    run();
  } catch (error) {
    expect(isCantonProtocolError(error) && error.code === 'UNDECODABLE' && error.field === 'preparedTransaction').toBe(
      true
    );
    return;
  }
  throw new Error('expected UNDECODABLE');
}

describe('decodePreparedTransaction values', () => {
  it('nests optionals as the JSON API does: null or the value, wrapped in an array inside another optional', () => {
    expect(
      argumentOf(
        record(
          ['none', optional()],
          ['some', optional(text('x'))],
          ['someNone', optional(optional())],
          ['someSome', optional(optional(text('y')))],
          ['someSomeNone', optional(optional(optional()))],
          ['someSomeSome', optional(optional(optional(text('z'))))],
          ['someSomeSomeNone', optional(optional(optional(optional())))]
        )
      )
    ).toEqual({
      none: null,
      some: 'x',
      someNone: [],
      someSome: ['y'],
      someSomeNone: [[]],
      someSomeSome: [['z']],
      someSomeSomeNone: [[[]]],
    });
  });

  it('keeps a __proto__ label a field, never the prototype', () => {
    const value = argumentOf(record(['__proto__', text('x')])) as Record<string, unknown>;
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect(Object.keys(value)).toEqual(['__proto__']);
    expect(JSON.stringify(value)).toBe('{"__proto__":"x"}');
  });

  it('writes timestamps with 0, 3 or 6 fractional digits, before 1970 too', () => {
    const timestamp = (micros: bigint): Value => ({ sum: { oneofKind: 'timestamp', timestamp: String(micros) } });
    expect(
      argumentOf(
        record(
          ['whole', timestamp(0n)],
          ['millis', timestamp(1_500_000n)],
          ['micros', timestamp(1_000_001n)],
          ['before', timestamp(-1n)],
          ['first', timestamp(-62_135_596_800_000_000n)],
          ['last', timestamp(253_402_300_799_999_999n)]
        )
      )
    ).toEqual({
      whole: '1970-01-01T00:00:00Z',
      millis: '1970-01-01T00:00:01.500Z',
      micros: '1970-01-01T00:00:01.000001Z',
      before: '1969-12-31T23:59:59.999999Z',
      first: '0001-01-01T00:00:00Z',
      last: '9999-12-31T23:59:59.999999Z',
    });
  });

  it('refuses what it cannot write', () => {
    const timestamp = (micros: bigint): Value => ({ sum: { oneofKind: 'timestamp', timestamp: String(micros) } });
    const date = (days: number): Value => ({ sum: { oneofKind: 'date', date: days } });
    const optionals = (levels: number): Value => {
      let value = optional();
      for (let level = 1; level < levels; level += 1) value = optional(value);
      return value;
    };
    expect(() => argumentOf(optionals(101))).not.toThrow();
    expectUndecodable(() => argumentOf(optionals(102)));
    expectUndecodable(() => argumentOf({ sum: { oneofKind: 'contractId', contractId: '' } }));
    let deep: Value = text('x');
    for (let level = 1; level < 101; level += 1) deep = record(['f', deep]);
    expect(() => argumentOf(deep)).not.toThrow();
    for (const value of [
      record(['', text('x')]),
      record(['a', text('x')], ['a', text('y')]),
      {
        sum: {
          oneofKind: 'textMap',
          textMap: {
            entries: [
              { key: 'k', value: text('x') },
              { key: 'k', value: text('y') },
            ],
          },
        },
      } as Value,
      timestamp(253_402_300_800_000_000n),
      timestamp(-62_135_596_800_000_001n),
      date(2_932_897),
      date(-719_163),
      record(['f', deep]),
      { sum: { oneofKind: undefined } } as Value,
    ]) {
      expectUndecodable(() => argumentOf(value));
    }
  });
});

describe('decodePreparedTransaction roots', () => {
  it('reads fetch and rollback roots', () => {
    const fetch: Node = {
      nodeType: {
        oneofKind: 'fetch',
        fetch: {
          lfVersion: '2.1',
          contractId: '00' + 'cd'.repeat(32),
          packageName: 'test',
          templateId: TEMPLATE,
          signatories: ['alice::1220ab'],
          stakeholders: ['alice::1220ab'],
          actingParties: ['alice::1220ab'],
          interfaceId: { ...TEMPLATE, entityName: 'Viewable' },
          byKey: false,
        },
      },
    };
    const rollback: Node = { nodeType: { oneofKind: 'rollback', rollback: { children: [] } } };
    const decoded = decodePreparedTransaction(
      build({
        roots: ['1', '0'],
        nodes: [
          { nodeId: '0', versionedNode: { oneofKind: 'v1', v1: rollback } },
          { nodeId: '1', versionedNode: { oneofKind: 'v1', v1: fetch } },
        ],
      })
    );
    expect(decoded.roots).toEqual([
      {
        kind: 'fetch',
        contractId: '00' + 'cd'.repeat(32),
        packageName: 'test',
        templateId: TEMPLATE,
        interfaceId: { ...TEMPLATE, entityName: 'Viewable' },
        actingParties: ['alice::1220ab'],
      },
      { kind: 'rollback' },
    ]);
  });
});

/** An exercise node with the given external calls (and children). */
function exercise(externalCallResults: ExternalCall[], children: string[] = []): Node {
  return {
    nodeType: {
      oneofKind: 'exercise',
      exercise: {
        lfVersion: 'dev',
        contractId: '00' + 'cd'.repeat(32),
        packageName: 'test',
        templateId: TEMPLATE,
        signatories: ['alice::1220ab'],
        stakeholders: ['alice::1220ab'],
        actingParties: ['alice::1220ab'],
        choiceId: 'Call',
        chosenValue: record(),
        consuming: false,
        children,
        choiceObservers: [],
        byKey: false,
        externalCallResults,
      },
    },
  };
}

const CALL: ExternalCall = {
  extensionId: 'ext',
  functionId: 'fn',
  config: Uint8Array.of(0xab),
  input: Uint8Array.of(0x01, 0x02),
  output: Uint8Array.of(0xff),
};

describe('decodePreparedTransaction external calls', () => {
  it('reads them on exercise roots and on any node below', () => {
    const decoded = decodePreparedTransaction(
      build({
        roots: ['0'],
        nodes: [
          { nodeId: '0', versionedNode: { oneofKind: 'v1', v1: exercise([CALL], ['1']) } },
          {
            nodeId: '1',
            versionedNode: { oneofKind: 'v1', v1: exercise([{ ...CALL, functionId: 'below' }]) },
          },
        ],
      })
    );
    const call = { extensionId: 'ext', functionId: 'fn', config: 'ab', input: '0102', output: 'ff' };
    expect(decoded.roots[0]).toEqual(expect.objectContaining({ kind: 'exercise', externalCalls: [call] }));
    expect(decoded.externalCalls).toEqual([call, { ...call, functionId: 'below' }]);
  });

  it('refuses a call without its extension or function, and a node below the roots it cannot read', () => {
    for (const call of [
      { ...CALL, extensionId: '' },
      { ...CALL, functionId: '' },
    ]) {
      expectUndecodable(() =>
        decodePreparedTransaction(
          build({ nodes: [{ nodeId: '0', versionedNode: { oneofKind: 'v1', v1: exercise([call]) } }] })
        )
      );
      expectUndecodable(() =>
        decodePreparedTransaction(
          build({
            nodes: [
              { nodeId: '0', versionedNode: { oneofKind: 'v1', v1: exercise([], ['1']) } },
              { nodeId: '1', versionedNode: { oneofKind: 'v1', v1: exercise([call]) } },
            ],
          })
        )
      );
    }
    expectUndecodable(() =>
      decodePreparedTransaction(
        build({
          nodes: [
            { nodeId: '0', versionedNode: { oneofKind: 'v1', v1: exercise([], ['1']) } },
            { nodeId: '1', versionedNode: { oneofKind: undefined } },
          ],
        })
      )
    );
  });
});

describe('decodePreparedTransaction scale', () => {
  it('reads 10,000 roots in one pass over the nodes, not one per root', () => {
    const node = present(
      PreparedTransaction.fromBinary(Buffer.from(build({ argument: text('x') }), 'base64')).transaction?.nodes[0]
    );
    const ids = Array.from({ length: 10_000 }, (_, index) => String(index));
    const started = performance.now();
    const decoded = decodePreparedTransaction(build({ roots: ids, nodes: ids.map((nodeId) => ({ ...node, nodeId })) }));
    expect(decoded.roots).toHaveLength(10_000);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe('decodePreparedTransaction refusals', () => {
  it('refuses input that is not a prepared transaction', () => {
    expect(() => decodePreparedTransaction(42 as unknown as string)).toThrow(
      expect.objectContaining({ code: 'INVALID_INPUT' })
    );
    for (const input of ['', 'not base64!', '////', build({ argument: text('x') }).replace(/=*$/, '')]) {
      expectUndecodable(() => decodePreparedTransaction(input));
    }
  });

  it('refuses a transaction it cannot read whole', () => {
    expectUndecodable(() => decodePreparedTransaction(build({ noTransaction: true })));
    expectUndecodable(() => decodePreparedTransaction(build({ argument: text('x'), roots: ['1'] })));
    expectUndecodable(() => decodePreparedTransaction(build({ argument: text('x'), roots: ['0', '0'] })));
    const node = present(
      PreparedTransaction.fromBinary(Buffer.from(build({ argument: text('x') }), 'base64')).transaction?.nodes[0]
    );
    expectUndecodable(() => decodePreparedTransaction(build({ nodes: [node, node] })));
    expectUndecodable(() =>
      decodePreparedTransaction(build({ nodes: [{ nodeId: '0', versionedNode: { oneofKind: undefined } }] }))
    );
  });
});
