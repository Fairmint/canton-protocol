/** Test keys, with their fingerprints computed independently through node:crypto (tests run in Node only). */
import { createHash, generateKeyPairSync } from 'node:crypto';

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
