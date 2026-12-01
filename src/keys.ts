/**
 * Ed25519 public keys as Canton reads them: the raw 32-byte key, or its DER X.509 SubjectPublicKeyInfo (44 bytes),
 * which is what Canton stores. A key's fingerprint is the Canton hash of the raw key under hash purpose 12
 * (`PublicKeyFingerprint`); for an external party it is the party's namespace.
 */
import { bytesToBase64, bytesToHex, decodeBase64, hexToBytes, isBytes } from './encoding.js';
import { invalidInput } from './errors.js';
import { cantonHash } from './hash.js';

/**
 * An Ed25519 public key: raw (32 bytes) or DER X.509 SubjectPublicKeyInfo (44 bytes), as bytes, hex (either case,
 * optional `0x`) or base64 / base64url.
 */
export type Ed25519PublicKey = string | Uint8Array;

/** A key as Canton and its signers state it: each form, so no consumer re-derives one. */
export interface CantonPublicKey {
  /** DER X.509 SubjectPublicKeyInfo, standard base64 ({@link encodeCantonPublicKey}): what Canton stores. */
  readonly der: string;
  /** The raw 32-byte key, standard base64. */
  readonly raw: string;
  /** The key's Canton fingerprint, `1220` and 64 lowercase hex ({@link fingerprintEd25519PublicKey}). */
  readonly fingerprint: string;
}

const DER_PREFIX = hexToBytes('302a300506032b6570032100');
// 32 or 44 bytes as hex. Never ambiguous with base64: 64 or 88 base64 characters decode to 48 or 66 bytes.
const KEY_HEX_PATTERN = /^(?:0x)?(?:[0-9a-fA-F]{64}|[0-9a-fA-F]{88})$/;
const RAW_LENGTH = 32;
const DER_LENGTH = DER_PREFIX.length + RAW_LENGTH;
const PUBLIC_KEY_FINGERPRINT_HASH_PURPOSE = 12;
const FIELD_PRIME_LE = hexToBytes('edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f');
const FIELD_PRIME = 2n ** 255n - 19n;
// The Edwards curve constant d = -121665 / 121666 mod p (RFC 8032, section 5.1).
const CURVE_D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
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
 * encoding (y at or above the field prime), a y that is not on the curve (no private key can sign for it) and the
 * small-order points, which are not safe for Canton signing.
 */
export function decodeEd25519PublicKey(publicKey: Ed25519PublicKey): Uint8Array {
  return rawKey(keyBytes(publicKey));
}

/**
 * The raw 32-byte key of a DER X.509 SubjectPublicKeyInfo Ed25519 key (44 bytes, as bytes, hex or base64), checked as
 * {@link decodeEd25519PublicKey} checks it. Refuses a raw key: for input that must be DER, as Canton states keys.
 */
export function rawEd25519PublicKey(der: Ed25519PublicKey): Uint8Array {
  const bytes = keyBytes(der);
  if (bytes.length !== DER_LENGTH) {
    throw invalidInput(`Invalid DER Ed25519 public key length: ${bytes.length}; expected 44 bytes`);
  }
  return rawKey(bytes);
}

/** The bytes of a key given as bytes, hex or base64. */
function keyBytes(publicKey: Ed25519PublicKey): Uint8Array {
  if (typeof publicKey === 'string') {
    const trimmed = publicKey.trim();
    return KEY_HEX_PATTERN.test(trimmed) ? hexToBytes(trimmed.replace(/^0x/, '')) : decodeBase64(trimmed, 'publicKey');
  }
  // Copied into this realm, so a key from another realm (iframe, node:vm) comes back as a local Uint8Array.
  if (isBytes(publicKey)) return Uint8Array.from(publicKey);
  throw invalidInput('publicKey must be bytes, hex or base64');
}

/** The checked raw key of raw (32) or DER (44) key bytes. */
function rawKey(key: Uint8Array): Uint8Array {
  let raw: Uint8Array;
  if (key.length === RAW_LENGTH) {
    raw = key;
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

/** Canton's encoding of an Ed25519 public key (raw or DER, any accepted form): DER X.509 SubjectPublicKeyInfo, standard base64. */
export function encodeCantonPublicKey(publicKey: Ed25519PublicKey): string {
  return bytesToBase64(derEncodeEd25519PublicKey(decodeEd25519PublicKey(publicKey)));
}

/** The DER X.509 SubjectPublicKeyInfo (44 bytes) of a raw key `decodeEd25519PublicKey` returned. Internal. */
export function derEncodeEd25519PublicKey(raw: Uint8Array): Uint8Array {
  const der = new Uint8Array(DER_LENGTH);
  der.set(DER_PREFIX);
  der.set(raw, DER_PREFIX.length);
  return der;
}

/** The Canton fingerprint of an Ed25519 public key: `1220` + hex(sha256(int32be(12) || rawKey)). */
export function fingerprintEd25519PublicKey(publicKey: Ed25519PublicKey): string {
  return bytesToHex(cantonHash(PUBLIC_KEY_FINGERPRINT_HASH_PURPOSE, decodeEd25519PublicKey(publicKey)));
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
    if (byte < prime) {
      assertOnCurve(y);
      return;
    }
    if (byte > prime) break;
  }
  throw invalidInput('Invalid Ed25519 public key: not canonically encoded');
}

/**
 * A canonical y (sign bit cleared) decodes to a curve point exactly when x^2 = (y^2 - 1) / (d y^2 + 1) has a root mod p,
 * that is when u v is a square, u = y^2 - 1 and v = d y^2 + 1 (v is never 0: d is not a square). Euler's criterion
 * decides it. x = 0 (u = 0) means y = 1 or -1, both small-order and refused before this.
 */
function assertOnCurve(y: Uint8Array): void {
  let value = 0n;
  for (let index = RAW_LENGTH - 1; index >= 0; index -= 1) value = (value << 8n) | BigInt(y[index] ?? 0);
  const y2 = (value * value) % FIELD_PRIME;
  const u = (y2 - 1n + FIELD_PRIME) % FIELD_PRIME;
  const v = (CURVE_D * y2 + 1n) % FIELD_PRIME;
  if (powModPrime((u * v) % FIELD_PRIME, (FIELD_PRIME - 1n) / 2n) !== 1n) {
    throw invalidInput('Invalid Ed25519 public key: not a point on the curve');
  }
}

function powModPrime(base: bigint, exponent: bigint): bigint {
  let result = 1n;
  let square = base;
  for (let rest = exponent; rest > 0n; rest >>= 1n) {
    if ((rest & 1n) === 1n) result = (result * square) % FIELD_PRIME;
    square = (square * square) % FIELD_PRIME;
  }
  return result;
}
