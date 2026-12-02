/**
 * Canton hashes: a SHA-256 multihash, `0x12 0x20` and the 32-byte digest (34 bytes). Key fingerprints and topology
 * transaction hashes (`multiHash`) are Canton hashes; their canonical text form is 68 lowercase hex characters
 * starting `1220`.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, decodeBase64, hexToBytes, isBytes } from './encoding.js';
import { invalidInput } from './errors.js';

const CANTON_HASH_BYTE_LENGTH = 34;
const CANONICAL_PATTERN = /^1220[0-9a-f]{64}$/;
const HEX_PATTERN = /^1220[0-9a-fA-F]{64}$/;
const INVALID_HASH = 'Expected a Canton hash: a SHA-256 multihash (1220 and a 32-byte digest), as bytes, hex or base64';

/** Whether `value` is a Canton hash in canonical form: `1220` and 64 lowercase hex characters. */
export function isCantonHash(value: unknown): value is string {
  return typeof value === 'string' && CANONICAL_PATTERN.test(value);
}

/**
 * The 34 bytes of a Canton hash given as bytes, hex (either case) or base64 / base64url, trimmed. These are the bytes an
 * external party signs for a topology transaction (a prepared transaction's hash is 32 bytes; see
 * `verifyCantonHashSignature`).
 */
export function decodeCantonHash(value: string | Uint8Array): Uint8Array {
  let bytes: Uint8Array;
  if (isBytes(value)) {
    bytes = Uint8Array.from(value);
  } else {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (HEX_PATTERN.test(trimmed)) return hexToBytes(trimmed);
    try {
      bytes = decodeBase64(trimmed, 'hash');
    } catch {
      throw invalidInput(INVALID_HASH);
    }
  }
  if (bytes.length !== CANTON_HASH_BYTE_LENGTH || bytes[0] !== 0x12 || bytes[1] !== 0x20) {
    throw invalidInput(INVALID_HASH);
  }
  return bytes;
}

/** The canonical form (68 lowercase hex characters) of a Canton hash given as bytes, hex or base64 / base64url. */
export function normalizeCantonHash(value: string | Uint8Array): string {
  return bytesToHex(decodeCantonHash(value));
}

/**
 * Canton's hash of `content` for a hash purpose (`HashPurpose`: 11 a topology transaction, 55 a set of them, 12 a public
 * key fingerprint), canonical hex: the SHA-256 multihash of `int32be(purpose) || content`. Throws `INVALID_INPUT` for a
 * purpose that is not an int32 or content that is not bytes.
 */
export function computeCantonHash(purpose: number, content: Uint8Array): string {
  if (!Number.isInteger(purpose) || purpose < -0x80000000 || purpose > 0x7fffffff) {
    throw invalidInput('purpose must be an int32 hash purpose', 'purpose');
  }
  if (!isBytes(content)) throw invalidInput('content must be bytes', 'content');
  return bytesToHex(cantonHash(purpose, content));
}

/**
 * {@link computeCantonHash}'s 34 bytes, unchecked.
 *
 * @internal
 */
export function cantonHash(purpose: number, content: Uint8Array): Uint8Array {
  const payload = new Uint8Array(4 + content.length);
  new DataView(payload.buffer).setInt32(0, purpose, false);
  payload.set(content, 4);
  const hash = new Uint8Array(CANTON_HASH_BYTE_LENGTH);
  hash[0] = 0x12;
  hash[1] = 0x20;
  hash.set(sha256(payload), 2);
  return hash;
}
