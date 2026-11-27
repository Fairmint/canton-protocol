import { describe, expect, it } from 'vitest';
import { CantonProtocolError, isCantonProtocolError } from '../src/party.js';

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

  it('carries the field a refusal is about, when there is one', () => {
    const error = new CantonProtocolError('UNEXPECTED', 'm', { field: 'participants[0].permission' });
    expect([error.code, error.field, error.partyId]).toEqual(['UNEXPECTED', 'participants[0].permission', undefined]);
    expect(new CantonProtocolError('HASH_MISMATCH', 'm').field).toBeUndefined();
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
