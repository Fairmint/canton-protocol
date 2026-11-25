import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decodeCantonHash, isCantonHash, isCantonProtocolError, normalizeCantonHash } from '../src/index.js';
import { PRIVY_VECTOR, thrown } from './support.js';

const SAMPLE = `1220${'ab'.repeat(32)}`;
const bytesOf = (hex: string): Buffer => Buffer.from(hex, 'hex');

describe('Canton hashes', () => {
  it('reads hex (either case), base64 and base64url, padded or not, trimmed', () => {
    for (const hash of [SAMPLE, PRIVY_VECTOR.fingerprint, `1220${createHash('sha256').update('x').digest('hex')}`]) {
      const bytes = bytesOf(hash);
      for (const input of [
        hash,
        hash.toUpperCase(),
        ` ${hash}\n`,
        bytes.toString('base64'),
        bytes.toString('base64url'),
        bytes.toString('base64').replace(/=+$/, ''),
      ]) {
        expect(normalizeCantonHash(input)).toBe(hash);
        expect(decodeCantonHash(input)).toEqual(Uint8Array.from(bytes));
      }
    }
  });

  it('refuses anything but a 34-byte SHA-256 multihash', () => {
    for (const input of [
      '',
      'abc',
      SAMPLE.slice(0, -2),
      `${SAMPLE}ab`,
      `1221${'ab'.repeat(32)}`,
      `1120${'ab'.repeat(32)}`,
      Buffer.from('bad').toString('base64'),
      bytesOf(`1221${'ab'.repeat(32)}`).toString('base64'),
      bytesOf('ab'.repeat(32)).toString('base64'),
      bytesOf(`${SAMPLE}00`).toString('base64'),
      `${bytesOf(SAMPLE).toString('base64')}=`,
      42,
    ]) {
      const error = thrown(() => decodeCantonHash(input as string));
      expect(isCantonProtocolError(error, 'INVALID_INPUT')).toBe(true);
      expect((error as Error).message).toMatch(/Expected a Canton hash/);
    }
  });

  it('isCantonHash accepts only the canonical form', () => {
    expect(isCantonHash(SAMPLE)).toBe(true);
    expect(isCantonHash(PRIVY_VECTOR.fingerprint)).toBe(true);
    for (const value of [SAMPLE.toUpperCase(), ` ${SAMPLE}`, SAMPLE.slice(0, -1), `1221${'ab'.repeat(32)}`, 42, null]) {
      expect(isCantonHash(value)).toBe(false);
    }
  });
});
