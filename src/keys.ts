/**
 * Ed25519 public keys as Canton reads them: the raw 32-byte key, or its DER X.509 SubjectPublicKeyInfo (44 bytes),
 * which is what Canton stores. A key's fingerprint is the Canton hash of the raw key under hash purpose 12
 * (`PublicKeyFingerprint`); for an external party it is the party's namespace.
 */
import { bytesToBase64, bytesToHex, decodeBase64, hexToBytes } from './encoding.js';
import { invalidInput } from './errors.js';
import { cantonHash } from './hash.js';

/** An Ed25519 public key: raw (32 bytes) or DER X.509 SubjectPublicKeyInfo (44 bytes), as bytes or base64 / base64url. */
export type Ed25519PublicKey = string | Uint8Array;

const DER_PREFIX = hexToBytes('302a300506032b6570032100');
const RAW_LENGTH = 32;
const DER_LENGTH = DER_PREFIX.length + RAW_LENGTH;
const PUBLIC_KEY_FINGERPRINT_HASH_PURPOSE = 12;
const FIELD_PRIME_LE = hexToBytes('edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f');
// The eight small-order points (the torsion subgroup), compared with the sign bit cleared: the identity (order 1),
// y = -1 (order 2), y = 0 (order 4) and the two order-8 y coordinates. Their sign-bit twins match the same entries.
const SMALL_ORDER_Y: ReadonlySet<string> = new Set([
  '0100000000000000000000000000000000000000000000000000000000000000',
  'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  '0000000000000000000000000000000000000000000000000000000000000000',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
]);

/**
 * The raw 32-byte key of a raw or DER Ed25519 public key. Refuses any other length or DER header, a non-canonical
 * encoding (y at or above the field prime) and the small-order points, which are not safe for Canton signing.
 */
export function decodeEd25519PublicKey(publicKey: Ed25519PublicKey): Uint8Array {
  let key: Uint8Array;
  if (typeof publicKey === 'string') key = decodeBase64(publicKey, 'publicKey');
  else if (publicKey instanceof Uint8Array) key = publicKey;
  else throw invalidInput('publicKey must be base64 or bytes');
  let raw: Uint8Array;
  if (key.length === RAW_LENGTH) {
    raw = Uint8Array.from(key);
  } else if (key.length === DER_LENGTH && DER_PREFIX.every((byte, index) => key[index] === byte)) {
    raw = key.slice(DER_PREFIX.length);
  } else {
    throw invalidInput(
      `Invalid Ed25519 public key length: ${key.length}; expected raw 32 bytes or DER-wrapped 44 bytes`
    );
  }
  assertCanonical(raw);
  return raw;
}

/** Canton's encoding of an Ed25519 public key: DER X.509 SubjectPublicKeyInfo, standard base64. */
export function normalizeEd25519PublicKeyForCanton(publicKey: Ed25519PublicKey): string {
  const der = new Uint8Array(DER_LENGTH);
  der.set(DER_PREFIX);
  der.set(decodeEd25519PublicKey(publicKey), DER_PREFIX.length);
  return bytesToBase64(der);
}

/** The Canton fingerprint of an Ed25519 public key: `1220` + hex(sha256(int32be(12) || rawKey)). */
export function fingerprintEd25519PublicKey(publicKey: Ed25519PublicKey): string {
  return cantonHash(PUBLIC_KEY_FINGERPRINT_HASH_PURPOSE, decodeEd25519PublicKey(publicKey));
}

function assertCanonical(raw: Uint8Array): void {
  // Compared with the sign bit cleared, so both x signs of a small-order y (00..80 is the order-4 point) are refused.
  const y = Uint8Array.from(raw);
  y[RAW_LENGTH - 1] = (y[RAW_LENGTH - 1] ?? 0) & 0x7f;
  if (SMALL_ORDER_Y.has(bytesToHex(y))) {
    throw invalidInput('Invalid Ed25519 public key: a small-order point is not safe for Canton signing');
  }
  // y (sign bit cleared) must be below the field prime, compared from the most significant byte.
  for (let index = RAW_LENGTH - 1; index >= 0; index -= 1) {
    const byte = y[index] ?? 0;
    const prime = FIELD_PRIME_LE[index] ?? 0;
    if (byte < prime) return;
    if (byte > prime) break;
  }
  throw invalidInput('Invalid Ed25519 public key: not canonically encoded');
}
