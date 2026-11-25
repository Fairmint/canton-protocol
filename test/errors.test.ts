import { describe, expect, it } from 'vitest';
import { CantonProtocolError, isCantonProtocolError } from '../src/index.js';

describe('CantonProtocolError', () => {
  it('carries a code, an optional party ID and a non-enumerable cause', () => {
    const error = new CantonProtocolError('LOOKUP_FAILED', 'm', { cause: 1, partyId: 'p::1220' });
    expect(error).toBeInstanceOf(Error);
    expect([error.name, error.code, error.message, error.partyId, error.cause]).toEqual([
      'CantonProtocolError',
      'LOOKUP_FAILED',
      'm',
      'p::1220',
      1,
    ]);
    expect(Object.getOwnPropertyDescriptor(error, 'cause')?.enumerable).toBe(false);
    expect('cause' in new CantonProtocolError('ABORTED', 'm')).toBe(false);
  });

  it('is recognised by its brand, optionally by code', () => {
    const error = new CantonProtocolError('ABORTED', 'a');
    expect(isCantonProtocolError(error)).toBe(true);
    expect(isCantonProtocolError(error, 'ABORTED', 'LIST_FAILED')).toBe(true);
    expect(isCantonProtocolError(error, 'LIST_FAILED')).toBe(false);
    // Another copy of the package: the brand is a registered symbol, not the class.
    const foreign = Object.assign(new Error('x'), { code: 'ABORTED' });
    Object.defineProperty(foreign, Symbol.for('@fairmint/canton-protocol/CantonProtocolError'), { value: true });
    expect(isCantonProtocolError(foreign, 'ABORTED')).toBe(true);
    for (const value of [null, undefined, {}, new Error('x'), 'x', { code: 'ABORTED' }]) {
      expect(isCantonProtocolError(value)).toBe(false);
    }
  });
});
