import { describe, expect, it } from 'vitest';
import * as root from '../src/index.js';
import * as party from '../src/party.js';
import * as signature from '../src/signature.js';
import * as topology from '../src/topology.js';

describe('entry points', () => {
  it('the root re-exports ./party, ./signature and ./topology unchanged, and nothing else', () => {
    const entries: readonly Record<string, unknown>[] = [party, signature, topology];
    const names = new Set(entries.flatMap((entry) => Object.keys(entry)));
    expect(Object.keys(root).sort()).toEqual([...names].sort());
    for (const entry of entries) {
      for (const [key, value] of Object.entries(entry)) expect((root as Record<string, unknown>)[key]).toBe(value);
    }
  });

  it('every entry hands out the one CantonProtocolError class', () => {
    expect(root.CantonProtocolError).toBe(party.CantonProtocolError);
    expect(signature.CantonProtocolError).toBe(party.CantonProtocolError);
    expect(signature.isCantonProtocolError).toBe(party.isCantonProtocolError);
    expect(topology.CantonProtocolError).toBe(party.CantonProtocolError);
    expect(topology.isCantonProtocolError).toBe(party.isCantonProtocolError);
    expect(() => root.decodeCantonHash('nope')).toThrow(party.CantonProtocolError);
  });
});
