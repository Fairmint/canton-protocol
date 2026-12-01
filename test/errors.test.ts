import { describe, expect, it } from 'vitest';
import {
  CantonProtocolError,
  ExternalPartyDiscoveryError,
  isCantonProtocolError,
  isExternalPartyDiscoveryError,
} from '../src/party.js';

describe('CantonProtocolError', () => {
  it('carries a code and a non-enumerable cause', () => {
    const error = new CantonProtocolError('UNSUPPORTED', 'm', { cause: 1 });
    expect(error).toBeInstanceOf(Error);
    expect([error.name, error.code, error.message, error.cause]).toEqual([
      'CantonProtocolError',
      'UNSUPPORTED',
      'm',
      1,
    ]);
    expect(Object.getOwnPropertyDescriptor(error, 'cause')?.enumerable).toBe(false);
    expect('cause' in new CantonProtocolError('UNSUPPORTED', 'm')).toBe(false);
    expect('partyId' in error).toBe(false);
  });

  it('carries the field a refusal is about, when there is one', () => {
    const error = new CantonProtocolError('UNEXPECTED', 'm', { field: 'participants[0].permission' });
    expect([error.code, error.field]).toEqual(['UNEXPECTED', 'participants[0].permission']);
    expect(new CantonProtocolError('HASH_MISMATCH', 'm').field).toBeUndefined();
  });

  it('is recognised by its brand, optionally by code', () => {
    const error = new CantonProtocolError('UNDECODABLE', 'a');
    expect(isCantonProtocolError(error)).toBe(true);
    expect(isCantonProtocolError(error, 'UNDECODABLE', 'UNEXPECTED')).toBe(true);
    expect(isCantonProtocolError(error, 'UNEXPECTED')).toBe(false);
    expect(isExternalPartyDiscoveryError(error)).toBe(false);
    // Another copy of the package: the brand is a registered symbol, not the class.
    const foreign = Object.assign(new Error('x'), { code: 'UNDECODABLE' });
    Object.defineProperty(foreign, Symbol.for('@fairmint/canton-protocol/CantonProtocolError'), { value: true });
    expect(isCantonProtocolError(foreign, 'UNDECODABLE')).toBe(true);
    for (const value of [null, undefined, {}, new Error('x'), 'x', { code: 'UNDECODABLE' }]) {
      expect(isCantonProtocolError(value)).toBe(false);
    }
  });
});

describe('ExternalPartyDiscoveryError', () => {
  it('carries a code, an optional party ID and a non-enumerable cause, and has its own brand', () => {
    const error = new ExternalPartyDiscoveryError('LOOKUP_FAILED', 'm', { cause: 1, partyId: 'p::1220' });
    expect(error).toBeInstanceOf(Error);
    expect([error.name, error.code, error.message, error.partyId, error.cause]).toEqual([
      'ExternalPartyDiscoveryError',
      'LOOKUP_FAILED',
      'm',
      'p::1220',
      1,
    ]);
    expect(Object.getOwnPropertyDescriptor(error, 'cause')?.enumerable).toBe(false);
    expect('cause' in new ExternalPartyDiscoveryError('ABORTED', 'm')).toBe(false);
    expect(isExternalPartyDiscoveryError(error)).toBe(true);
    expect(isExternalPartyDiscoveryError(error, 'ABORTED', 'LOOKUP_FAILED')).toBe(true);
    expect(isExternalPartyDiscoveryError(error, 'LIST_FAILED')).toBe(false);
    expect(isCantonProtocolError(error)).toBe(false);
    const foreign = Object.assign(new Error('x'), { code: 'ABORTED' });
    Object.defineProperty(foreign, Symbol.for('@fairmint/canton-protocol/ExternalPartyDiscoveryError'), {
      value: true,
    });
    expect(isExternalPartyDiscoveryError(foreign, 'ABORTED')).toBe(true);
  });
});
