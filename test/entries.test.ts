import { describe, expect, it } from 'vitest';
import * as root from '../src/index.js';
import * as party from '../src/party.js';

describe('entry points', () => {
  it('the root re-exports ./party unchanged', () => {
    expect(Object.keys(root).sort()).toEqual(Object.keys(party).sort());
    for (const key of Object.keys(party) as (keyof typeof party)[]) expect(root[key]).toBe(party[key]);
  });

  it('every entry hands out the one CantonProtocolError class', () => {
    expect(root.CantonProtocolError).toBe(party.CantonProtocolError);
    expect(() => root.decodeCantonHash('nope')).toThrow(party.CantonProtocolError);
  });
});
