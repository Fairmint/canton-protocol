import { describe, expect, it } from 'vitest';
import * as daml from '../src/daml.js';
import * as root from '../src/index.js';
import * as party from '../src/party.js';
import * as signature from '../src/signature.js';
import * as tokenStandard from '../src/token-standard.js';
import * as topology from '../src/topology.js';
import * as transaction from '../src/transaction.js';

describe('entry points', () => {
  it('the root re-exports ./daml, ./party, ./signature and ./topology unchanged, and nothing else', () => {
    const entries: readonly Record<string, unknown>[] = [daml, party, signature, topology];
    const names = new Set(entries.flatMap((entry) => Object.keys(entry)));
    expect(Object.keys(root).sort()).toEqual([...names].sort());
    for (const entry of entries) {
      for (const [key, value] of Object.entries(entry)) expect((root as Record<string, unknown>)[key]).toBe(value);
    }
  });

  it('the root does not re-export ./transaction (it would pull core-tx-hashing into every root import)', () => {
    expect('verifyPreparedTransaction' in root).toBe(false);
    expect(Object.keys(transaction).sort()).toEqual([
      'CantonProtocolError',
      'HASHING_SCHEMES',
      'decodePreparedTransaction',
      'decodePreparedTransactionMetadata',
      'hashPreparedTransaction',
      'isCantonProtocolError',
      'verifyPreparedTransaction',
    ]);
    for (const name of [
      'hashPreparedTransaction',
      'decodePreparedTransaction',
      'decodePreparedTransactionMetadata',
      'HASHING_SCHEMES',
    ]) {
      expect(name in root).toBe(false);
    }
  });

  it('the root does not re-export ./token-standard (it would add about 5.8 KB gzipped to every root import)', () => {
    for (const name of Object.keys(tokenStandard)) {
      if (name !== 'CantonProtocolError' && name !== 'isCantonProtocolError') expect(name in root).toBe(false);
    }
    expect(typeof tokenStandard.parseCantonTokenCommand).toBe('function');
  });

  it('every entry hands out the one CantonProtocolError class', () => {
    expect(root.CantonProtocolError).toBe(party.CantonProtocolError);
    expect(daml.CantonProtocolError).toBe(party.CantonProtocolError);
    expect(daml.isCantonProtocolError).toBe(party.isCantonProtocolError);
    expect(signature.CantonProtocolError).toBe(party.CantonProtocolError);
    expect(signature.isCantonProtocolError).toBe(party.isCantonProtocolError);
    expect(topology.CantonProtocolError).toBe(party.CantonProtocolError);
    expect(topology.isCantonProtocolError).toBe(party.isCantonProtocolError);
    expect(tokenStandard.CantonProtocolError).toBe(party.CantonProtocolError);
    expect(tokenStandard.isCantonProtocolError).toBe(party.isCantonProtocolError);
    expect(transaction.CantonProtocolError).toBe(party.CantonProtocolError);
    expect(transaction.isCantonProtocolError).toBe(party.isCantonProtocolError);
    expect(() => root.decodeCantonHash('nope')).toThrow(party.CantonProtocolError);
  });
});
