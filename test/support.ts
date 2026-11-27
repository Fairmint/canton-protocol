/** Test keys, with their fingerprints computed independently through node:crypto (tests run in Node only). */
import { createHash, generateKeyPairSync } from 'node:crypto';
import { runInNewContext } from 'node:vm';

export interface TestKey {
  readonly raw: Uint8Array;
  readonly der: Uint8Array;
  /** Raw 32-byte key, base64. */
  readonly rawBase64: string;
  /** DER X.509 SubjectPublicKeyInfo, base64. */
  readonly derBase64: string;
  readonly fingerprint: string;
}

/** A fresh Ed25519 key. */
export function createKey(): TestKey {
  const der = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' });
  const raw = der.subarray(12);
  const purpose = Buffer.alloc(4);
  purpose.writeInt32BE(12);
  return {
    raw: Uint8Array.from(raw),
    der: Uint8Array.from(der),
    rawBase64: raw.toString('base64'),
    derBase64: der.toString('base64'),
    fingerprint: `1220${createHash('sha256').update(purpose).update(raw).digest('hex')}`,
  };
}

/**
 * A real Privy wallet key and its Canton fingerprint (the vector node-sdk's canton-protocol test uses; the fingerprint
 * is Privy's `canton` address for the key).
 */
export const PRIVY_VECTOR = {
  rawBase64: 'vQ2OhTLJuhrZHGfWq+kSeMxAuHXLeryGhpe5bZ8eFd4=',
  derBase64: 'MCowBQYDK2VwAyEAvQ2OhTLJuhrZHGfWq+kSeMxAuHXLeryGhpe5bZ8eFd4=',
  fingerprint: '12206f95ba6241f1719995e10f6b41f45be472e379ec1b2b9bf74fdee3bfa8204cb5',
} as const;

export const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64');
export const toBase64Url = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');
export const fromHex = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, 'hex'));

/** A copy of `bytes` made in another realm (a `node:vm` context), where `instanceof Uint8Array` is false. */
export function foreignBytes(bytes: Uint8Array): Uint8Array {
  const copy = (runInNewContext('(source) => Uint8Array.from(source)') as (source: Uint8Array) => Uint8Array)(bytes);
  if (copy instanceof Uint8Array) throw new Error('expected a Uint8Array from another realm');
  return copy;
}

/** The error `call` throws (fails the test when it returns). */
export function thrown(call: () => unknown): unknown {
  try {
    call();
  } catch (error) {
    return error;
  }
  throw new Error('expected a throw');
}

/** The error `promise` rejects with (fails the test when it resolves). */
export async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected a rejection');
}

const P = 2n ** 255n - 19n;
const powMod = (base: bigint, exponent: bigint): bigint => {
  let result = 1n;
  let square = ((base % P) + P) % P;
  for (let rest = exponent; rest > 0n; rest >>= 1n) {
    if (rest & 1n) result = (result * square) % P;
    square = (square * square) % P;
  }
  return result;
};

/**
 * Whether a canonical 32-byte Ed25519 encoding decodes to a curve point, by RFC 8032 section 5.1.3's square-root
 * recovery of x (an independent route from the source's Euler criterion). d is computed here from -121665 / 121666.
 */
export function decodesToCurvePoint(raw: Uint8Array): boolean {
  const sign = (raw[31] ?? 0) >> 7;
  let y = 0n;
  for (let index = 31; index >= 0; index -= 1)
    y = (y << 8n) | BigInt(index === 31 ? (raw[31] ?? 0) & 0x7f : (raw[index] ?? 0));
  if (y >= P) return false;
  const d = (((-121665n * powMod(121666n, P - 2n)) % P) + P) % P;
  const u = (((y * y - 1n) % P) + P) % P;
  const v = (d * y * y + 1n) % P;
  let x = (u * powMod(v, 3n) * powMod(u * powMod(v, 7n), (P - 5n) / 8n)) % P;
  const vx2 = (v * x * x) % P;
  if (vx2 !== u) {
    if (vx2 !== (P - u) % P) return false;
    x = (x * powMod(2n, (P - 1n) / 4n)) % P;
  }
  return !(x === 0n && sign === 1);
}

/** y, little-endian with the sign bit given, as a 32-byte encoding. */
export function encodeY(y: bigint, sign: 0 | 1 = 0): Uint8Array {
  const bytes = new Uint8Array(32);
  for (let index = 0, rest = y; index < 32; index += 1, rest >>= 8n) bytes[index] = Number(rest & 0xffn);
  bytes[31] = ((bytes[31] ?? 0) & 0x7f) | (sign << 7);
  return bytes;
}
