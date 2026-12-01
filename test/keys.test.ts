import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decodeEd25519PublicKey,
  encodeCantonPublicKey,
  fingerprintEd25519PublicKey,
  isCantonHash,
  isCantonProtocolError,
  rawEd25519PublicKey,
} from '../src/party.js';
import {
  createKey,
  decodesToCurvePoint,
  encodeY,
  foreignBytes,
  fromHex,
  PRIVY_VECTOR,
  thrown,
  toBase64,
  toBase64Url,
} from './support.js';

const DER_PREFIX = fromHex('302a300506032b6570032100');
const FIELD_PRIME = 'edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f';

const withDer = (raw: Uint8Array): Uint8Array => {
  const der = new Uint8Array(44);
  der.set(DER_PREFIX);
  der.set(raw, 12);
  return der;
};

const withSign = (hex: string, sign: 0 | 1): Uint8Array => {
  const bytes = fromHex(hex);
  bytes[31] = ((bytes[31] ?? 0) & 0x7f) | (sign << 7);
  return bytes;
};

/** p + k, little-endian, for p = 2^255 - 19 (so y >= p: not canonical). */
const primePlus = (k: number): Uint8Array => {
  const bytes = fromHex(FIELD_PRIME);
  bytes[0] = (bytes[0] ?? 0) + k;
  return bytes;
};

describe('Ed25519 public keys', () => {
  it('fingerprints the real Privy vector, raw or DER, base64 or bytes', () => {
    for (const key of [
      PRIVY_VECTOR.rawBase64,
      PRIVY_VECTOR.derBase64,
      fromHex(Buffer.from(PRIVY_VECTOR.rawBase64, 'base64').toString('hex')),
      fromHex(Buffer.from(PRIVY_VECTOR.derBase64, 'base64').toString('hex')),
    ]) {
      expect(fingerprintEd25519PublicKey(key)).toBe(PRIVY_VECTOR.fingerprint);
      expect(encodeCantonPublicKey(key)).toBe(PRIVY_VECTOR.derBase64);
    }
    expect(toBase64(decodeEd25519PublicKey(PRIVY_VECTOR.derBase64))).toBe(PRIVY_VECTOR.rawBase64);
  });

  it('derives 1220 + hex(sha256(int32be(12) || rawKey)) for random keys in every encoding, as node:crypto does', () => {
    for (let index = 0; index < 64; index += 1) {
      const key = createKey();
      for (const encoded of [
        key.rawBase64,
        key.derBase64,
        toBase64Url(key.raw),
        toBase64Url(key.der),
        key.rawBase64.replace(/=+$/, ''),
        ` ${key.derBase64} `,
        key.raw,
        key.der,
        Buffer.from(key.raw).toString('hex'),
        Buffer.from(key.der).toString('hex').toUpperCase(),
        `0x${Buffer.from(key.raw).toString('hex')}`,
      ]) {
        expect(fingerprintEd25519PublicKey(encoded)).toBe(key.fingerprint);
        expect(encodeCantonPublicKey(encoded)).toBe(key.derBase64);
        expect(decodeEd25519PublicKey(encoded)).toEqual(key.raw);
      }
      expect(isCantonHash(key.fingerprint)).toBe(true);
    }
  });

  it('reads the raw key of a DER key only, in every encoding (rawEd25519PublicKey)', () => {
    const key = createKey();
    for (const der of [key.der, key.derBase64, toBase64Url(key.der), Buffer.from(key.der).toString('hex')]) {
      expect(rawEd25519PublicKey(der)).toEqual(key.raw);
    }
    for (const raw of [key.raw, key.rawBase64, Buffer.from(key.raw).toString('hex')]) {
      const error = thrown(() => rawEd25519PublicKey(raw));
      expect(isCantonProtocolError(error, 'INVALID_INPUT')).toBe(true);
      expect((error as Error).message).toMatch(/expected 44 bytes/);
    }
    // The DER key is checked like any key: a small-order point is refused.
    expect(() => rawEd25519PublicKey(withDer(new Uint8Array(32)))).toThrow(/small-order point/);
  });

  it('returns a copy, never the caller’s bytes', () => {
    const { raw } = createKey();
    const decoded = decodeEd25519PublicKey(raw);
    expect(decoded).toEqual(raw);
    expect(decoded).not.toBe(raw);
  });

  it('accepts a key as a Uint8Array from another realm (iframe, node:vm, jsdom), in every key function', () => {
    const key = createKey();
    for (const bytes of [key.raw, key.der]) {
      const foreign = foreignBytes(bytes);
      const decoded = decodeEd25519PublicKey(foreign);
      expect(decoded).toBeInstanceOf(Uint8Array);
      expect(decoded).toEqual(key.raw);
      expect(fingerprintEd25519PublicKey(foreign)).toBe(key.fingerprint);
      expect(encodeCantonPublicKey(foreign)).toBe(key.derBase64);
    }
    // Other typed arrays are not bytes, from any realm.
    for (const other of [new Uint16Array(16), new DataView(new ArrayBuffer(32)), Array.from(key.raw)]) {
      expect(() => decodeEd25519PublicKey(other as unknown as Uint8Array)).toThrow(
        /publicKey must be bytes, hex or base64/
      );
    }
  });

  it('refuses every small-order point, with either sign bit, raw or DER', () => {
    for (const y of [
      '0100000000000000000000000000000000000000000000000000000000000000',
      'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
      '0000000000000000000000000000000000000000000000000000000000000000',
      'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
      '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
    ]) {
      for (const sign of [0, 1] as const) {
        const raw = withSign(y, sign);
        for (const encoded of [toBase64(raw), toBase64(withDer(raw)), raw]) {
          expect(() => decodeEd25519PublicKey(encoded)).toThrow(/small-order point is not safe/);
        }
      }
    }
  });

  it('refuses the eight multiples of an order-8 point as @noble/curves encodes them', () => {
    for (const hex of [
      '0100000000000000000000000000000000000000000000000000000000000000',
      'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
      '0000000000000000000000000000000000000000000000000000000000000080',
      '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
      'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
      '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85',
      '0000000000000000000000000000000000000000000000000000000000000000',
      'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa',
    ]) {
      expect(() => decodeEd25519PublicKey(fromHex(hex))).toThrow(/small-order point/);
    }
  });

  it('refuses a non-canonical y (y >= p), and decides each y just below p by whether it is on the curve', () => {
    for (let k = 0; k <= 18; k += 1) {
      for (const sign of [0, 1] as const) {
        const raw = primePlus(k);
        raw[31] = ((raw[31] ?? 0) & 0x7f) | (sign << 7);
        // The small-order set holds canonical encodings only, so even p + 1 (y = 1 reduced) is refused as non-canonical.
        expect(() => decodeEd25519PublicKey(raw)).toThrow(/not canonically encoded/);
      }
    }
    // p - 1 is y = -1 (small-order), so start at p - 2. Canonical, so each is accepted exactly when it is on the curve.
    let accepted = 0;
    for (let k = 2; k <= 40; k += 1) {
      for (const sign of [0, 1] as const) {
        const raw = primePlus(0);
        raw[0] = (raw[0] ?? 0) - k;
        raw[31] = ((raw[31] ?? 0) & 0x7f) | (sign << 7);
        if (decodesToCurvePoint(raw)) {
          expect(decodeEd25519PublicKey(raw)).toEqual(raw);
          accepted += 1;
        } else {
          expect(() => decodeEd25519PublicKey(raw)).toThrow(/not a point on the curve/);
        }
      }
    }
    expect(accepted).toBeGreaterThan(0);
    expect(accepted).toBeLessThan(78);
  });

  it('refuses a y that is not on the curve, in every encoding and from every key function', () => {
    for (const y of [2n, 7n, 8n, 11n]) {
      for (const sign of [0, 1] as const) {
        const raw = encodeY(y, sign);
        expect(decodesToCurvePoint(raw)).toBe(false);
        for (const encoded of [raw, withDer(raw), toBase64(raw), toBase64Url(withDer(raw))]) {
          for (const call of [decodeEd25519PublicKey, fingerprintEd25519PublicKey, encodeCantonPublicKey]) {
            const error = thrown(() => call(encoded));
            expect(isCantonProtocolError(error, 'INVALID_INPUT')).toBe(true);
            expect((error as Error).message).toMatch(/not a point on the curve/);
          }
        }
      }
    }
  });

  it('accepts exactly the y values RFC 8032 decoding accepts', () => {
    let onCurve = 0;
    for (let y = 2n; y < 258n; y += 1n) {
      for (const sign of [0, 1] as const) {
        const raw = encodeY(y, sign);
        if (decodesToCurvePoint(raw)) {
          onCurve += 1;
          expect(decodeEd25519PublicKey(raw)).toEqual(raw);
        } else {
          expect(() => decodeEd25519PublicKey(raw)).toThrow(/not a point on the curve/);
        }
      }
    }
    // About half of all y are on the curve.
    expect(onCurve).toBeGreaterThan(150);
    expect(onCurve).toBeLessThan(362);
  });

  it('refuses bad base64, bad lengths and the wrong DER header as INVALID_INPUT, saying why', () => {
    const good = createKey().rawBase64;
    for (const [input, message] of [
      ['', /must be base64-encoded/],
      ['   ', /must be base64-encoded/],
      ['!!!!', /must be base64-encoded/],
      ['not base64!', /must be base64-encoded/],
      ['a', /must be base64-encoded/],
      ['abcde', /must be base64-encoded/],
      ['ab=c', /must be base64-encoded/],
      ['ab\ncd', /must be base64-encoded/],
      // Excess padding, and trailing bits that do not round-trip.
      [`${good}=`, /must be base64-encoded/],
      [`${good}==`, /must be base64-encoded/],
      [good.replace(/=$/, '=='), /must be base64-encoded/],
      [`${good.slice(0, -2)}B=`, /must be base64-encoded/],
      [good.slice(0, -4), /length: 30/],
      ['QUJD', /length: 3;/],
      [toBase64(randomBytes(31)), /length: 31/],
      [toBase64(randomBytes(33)), /length: 33/],
      [toBase64(randomBytes(64)), /length: 64/],
      // A 44-byte key whose header is not Ed25519's (0x71: Ed448's OID).
      [toBase64(Uint8Array.from([...fromHex('302a300506032b6571032100'), ...createKey().raw])), /length: 44/],
      [undefined, /must be bytes, hex or base64/],
      [42, /must be bytes, hex or base64/],
      [new Uint8Array(31), /length: 31/],
    ] as const) {
      const error = thrown(() => decodeEd25519PublicKey(input as never));
      expect(isCantonProtocolError(error, 'INVALID_INPUT')).toBe(true);
      expect((error as Error).message).toMatch(message);
    }
  });

  it('stays fast on a long run of padding', () => {
    const started = Date.now();
    expect(() => decodeEd25519PublicKey(`A${'='.repeat(100_000)}x`)).toThrow(/must be base64-encoded/);
    expect(() => decodeEd25519PublicKey('='.repeat(100_000))).toThrow(/must be base64-encoded/);
    expect(Date.now() - started).toBeLessThan(500);
  });
});
