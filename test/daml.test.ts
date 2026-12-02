/**
 * `./daml`: Daml-LF value formats. Real values come from DA's tx-hashing vectors (test/fixtures/da-tx-hashing,
 * Apache-2.0): what a Canton 3.5.10 / 3.6.4 participant wrote, read back with `@canton-network/core-tx-visualizer` (an
 * independent decoder). The edge cases follow Daml-LF's `IdString.scala` (Daml SDK) and Daml's `Numeric` (38 digits,
 * scale 0-37).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Value } from '@canton-network/core-ledger-proto';
import { decodePreparedTransaction as visualize } from '@canton-network/core-tx-visualizer';
import { describe, expect, it } from 'vitest';
import {
  formatNumeric,
  isCantonProtocolError,
  isContractId,
  isLedgerString,
  parseNumeric,
  parseTemplateId,
} from '../src/daml.js';

const ROOT = join(import.meta.dirname, 'fixtures', 'da-tx-hashing');
const TRANSACTIONS = ['v2', 'v3', 'v4', 'held-out'].flatMap((folder) =>
  readdirSync(join(ROOT, folder))
    .filter((name) => name.endsWith('.json'))
    .map((name) =>
      visualize(
        (JSON.parse(readFileSync(join(ROOT, folder, name), 'utf8')) as { preparedTransaction: string })
          .preparedTransaction
      )
    )
);

/** Every contract ID, numeric, command ID and template the participants wrote. */
const contractIds = new Set<string>();
const numerics = new Set<string>();
const commandIds = new Set<string>();
const templates = new Set<string>();
const walk = (value: Value | undefined): void => {
  if (value === undefined) return;
  const sum = value.sum;
  switch (sum.oneofKind) {
    case 'contractId':
      contractIds.add(sum.contractId);
      return;
    case 'numeric':
      numerics.add(sum.numeric);
      return;
    case 'record':
      for (const field of sum.record.fields) walk(field.value);
      return;
    case 'list':
      for (const element of sum.list.elements) walk(element);
      return;
    case 'optional':
      walk(sum.optional.value);
      return;
    case 'variant':
      walk(sum.variant.value);
      return;
    case 'textMap':
      for (const entry of sum.textMap.entries) walk(entry.value);
      return;
    case 'genMap':
      for (const entry of sum.genMap.entries) {
        walk(entry.key);
        walk(entry.value);
      }
      return;
    default:
  }
};
for (const transaction of TRANSACTIONS) {
  commandIds.add(transaction.metadata?.submitterInfo?.commandId ?? '');
  for (const node of transaction.transaction?.nodes ?? []) {
    if (node.versionedNode.oneofKind !== 'v1') continue;
    const type = node.versionedNode.v1.nodeType;
    if (type.oneofKind === 'create') {
      contractIds.add(type.create.contractId);
      walk(type.create.argument);
      const id = type.create.templateId;
      if (id !== undefined) {
        templates.add(`#${type.create.packageName}:${id.moduleName}:${id.entityName}`);
        templates.add(`${id.packageId}:${id.moduleName}:${id.entityName}`);
      }
    } else if (type.oneofKind === 'exercise') {
      contractIds.add(type.exercise.contractId);
      walk(type.exercise.chosenValue);
    }
  }
}

describe('./daml on what participants wrote', () => {
  it('found enough real values to mean something', () => {
    expect(contractIds.size).toBeGreaterThan(50);
    expect(numerics.size).toBeGreaterThan(3);
    expect(commandIds.size).toBeGreaterThan(50);
    expect(templates.size).toBeGreaterThan(5);
  });

  it('every contract ID is a V1 contract ID, both lengths (with and without a suffix)', () => {
    for (const id of contractIds) expect(isContractId(id), id).toBe(true);
    expect(new Set([...contractIds].map((id) => id.length))).toEqual(new Set([66, 138]));
  });

  it('every command ID is a ledger string', () => {
    for (const id of commandIds) expect(isLedgerString(id), id).toBe(true);
  });

  it('every numeric parses at the scale it is written with and formats back exactly (scale 0 too: `7.`)', () => {
    expect([...numerics].some((value) => value.endsWith('.'))).toBe(true);
    for (const value of numerics) {
      const parsed = parseNumeric(value, value.length - value.indexOf('.') - 1);
      if (parsed === null) throw new Error(`${value} did not parse`);
      expect(formatNumeric(parsed.units, parsed.scale)).toBe(value);
    }
  });

  it('every template ID parses, by package name and by package ID', () => {
    for (const id of templates) {
      const parsed = parseTemplateId(id);
      if (parsed === null) throw new Error(`${id} did not parse`);
      const reference = 'name' in parsed.packageRef ? `#${parsed.packageRef.name}` : parsed.packageRef.id;
      expect(`${reference}:${parsed.moduleName}:${parsed.entityName}`).toBe(id);
    }
  });
});

describe('isContractId', () => {
  const V1 = `00${'ab'.repeat(32)}`;
  it('takes the V1 shape: 00, 32 bytes, 0 to 94 bytes of suffix, lowercase hex', () => {
    expect(isContractId(V1)).toBe(true);
    expect(isContractId(V1 + 'cd'.repeat(94))).toBe(true);
    for (const value of [
      V1 + 'cd'.repeat(95),
      V1 + 'c',
      V1.toUpperCase(),
      `01${'ab'.repeat(32)}`,
      V1.slice(0, -2),
      ` ${V1}`,
      '',
      `#1:0`,
    ]) {
      expect(isContractId(value), value).toBe(false);
    }
    expect(isContractId(42 as unknown as string)).toBe(false);
  });
});

describe('isLedgerString', () => {
  it("takes 1-255 ASCII letters, digits and '._:-#/ '", () => {
    expect(isLedgerString('a')).toBe(true);
    expect(isLedgerString('A-z_0.9:#/ x')).toBe(true);
    expect(isLedgerString('x'.repeat(255))).toBe(true);
    for (const value of ['', 'x'.repeat(256), 'é', 'a\tb', 'a@b', 'a+b', 'a\nb']) {
      expect(isLedgerString(value), value).toBe(false);
    }
  });
});

describe('parseNumeric and formatNumeric', () => {
  it('reads what the JSON API writes, at any scale', () => {
    expect(parseNumeric('0')).toEqual({ units: 0n, scale: 10 });
    expect(parseNumeric('-12.5')).toEqual({ units: -125_000_000_000n, scale: 10 });
    expect(parseNumeric('100.0000000000')).toEqual({ units: 1_000_000_000_000n, scale: 10 });
    expect(parseNumeric('7', 0)).toEqual({ units: 7n, scale: 0 });
    expect(parseNumeric('7.', 0)).toEqual({ units: 7n, scale: 0 });
    expect(parseNumeric('-1.')).toEqual({ units: -10_000_000_000n, scale: 10 });
    expect(parseNumeric('0.' + '1'.repeat(37), 37)).toEqual({ units: BigInt('1'.repeat(37)), scale: 37 });
  });

  it('refuses what Daml does not write or cannot hold', () => {
    for (const value of ['', '01', '.5', '.', '+1', '1e3', ' 1', '1.12345678901', '1_0', '--1', '0x10', 'NaN', '1..']) {
      expect(parseNumeric(value), value).toBeNull();
    }
    expect(parseNumeric('9'.repeat(28))).not.toBeNull();
    expect(parseNumeric('9'.repeat(29))).toBeNull();
    expect(parseNumeric('1.5', 0)).toBeNull();
    expect(parseNumeric(15 as unknown as string)).toBeNull();
  });

  it('writes every digit of the scale', () => {
    expect(formatNumeric(15_000_000_000n)).toBe('1.5000000000');
    expect(formatNumeric(-5n)).toBe('-0.0000000005');
    expect(formatNumeric(0n)).toBe('0.0000000000');
    expect(formatNumeric(7n, 0)).toBe('7.');
    expect(formatNumeric(-1n, 0)).toBe('-1.');
    expect(formatNumeric(10n ** 38n - 1n, 0)).toBe(`${'9'.repeat(38)}.`);
  });

  it('refuses a bad scale or units out of range with INVALID_INPUT', () => {
    const refused = (run: () => unknown, field: string): void => {
      try {
        run();
      } catch (error) {
        expect(isCantonProtocolError(error, 'INVALID_INPUT') && error.field === field).toBe(true);
        return;
      }
      throw new Error('expected INVALID_INPUT');
    };
    refused(() => formatNumeric(10n ** 38n), 'units');
    refused(() => formatNumeric(-(10n ** 38n)), 'units');
    refused(() => formatNumeric(1 as unknown as bigint), 'units');
    for (const scale of [-1, 38, 1.5, Number.NaN]) {
      refused(() => formatNumeric(1n, scale), 'scale');
      refused(() => parseNumeric('1', scale), 'scale');
    }
  });
});

describe('parseTemplateId', () => {
  const ID = 'ab'.repeat(32);
  it('splits package-name and package-ID references', () => {
    expect(parseTemplateId('#splice-api-token-holding-v1:Splice.Api.Token.HoldingV1:Holding')).toEqual({
      packageRef: { name: 'splice-api-token-holding-v1' },
      moduleName: 'Splice.Api.Token.HoldingV1',
      entityName: 'Holding',
    });
    expect(parseTemplateId(`${ID}:Main:Outer.Inner`)).toEqual({
      packageRef: { id: ID },
      moduleName: 'Main',
      entityName: 'Outer.Inner',
    });
    expect(parseTemplateId('#p:$M._x:E1')).not.toBeNull();
  });

  it('holds a module or entity name to 1,000 characters, dots included', () => {
    const name = (length: number): string => `${'A'.repeat(499)}.${'B'.repeat(length - 500)}`;
    expect(name(1000)).toHaveLength(1000);
    expect(parseTemplateId(`#p:${name(1000)}:E`)).not.toBeNull();
    expect(parseTemplateId(`#p:M:${name(1000)}`)).not.toBeNull();
    expect(parseTemplateId(`#p:${name(1001)}:E`)).toBeNull();
    expect(parseTemplateId(`#p:M:${name(1001)}`)).toBeNull();
  });

  it('refuses anything else', () => {
    for (const value of [
      '',
      '#pkg:Mod',
      '#pkg:Mod:Ent:Extra',
      '#:Mod:Ent',
      '#pk g:Mod:Ent',
      '#pkg:1Mod:Ent',
      '#pkg:Mod.:Ent',
      '#pkg:Mod:Ent-x',
      'pkg:Mod:Ent',
      `${ID.toUpperCase()}:Mod:Ent`,
      `${ID}0:Mod:Ent`,
      '#pkg:Mod :Ent',
    ]) {
      expect(parseTemplateId(value), value).toBeNull();
    }
  });
});
