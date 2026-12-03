/**
 * Ed25519 signatures over the hashes an external party signs, checked with WebCrypto (`crypto.subtle`) where the
 * platform has Ed25519 in it, and with `@noble/curves`' Ed25519 where it does not (React Native, older browsers). A
 * topology transaction's hash (`multiHash`) is a 34-byte Canton hash; a prepared transaction's hash is 32 bytes
 * (SHA-256, no multihash prefix). The party signs those bytes as they are.
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import { decodeBase64, hexToBytes, isBytes } from './encoding.js';
import { CantonProtocolError, invalidInput } from './errors.js';
import { decodeEd25519PublicKey, type Ed25519PublicKey } from './keys.js';

/** The input of {@link verifyCantonHashSignature}. */
export interface VerifyCantonHashSignatureInput {
  /**
   * The signed hash: a 34-byte Canton hash (`1220` and a SHA-256 digest, such as a topology transaction's `multiHash`)
   * or a 32-byte prepared-transaction hash. Bytes, hex (either case) or base64 / base64url, trimmed.
   */
  readonly hash: string | Uint8Array;
  /** The raw 64-byte Ed25519 signature (see {@link decodeEd25519Signature}). */
  readonly signature: string | Uint8Array;
  /** The signer's key: raw or DER, as bytes, hex or base64 (see {@link decodeEd25519PublicKey}). */
  readonly publicKey: Ed25519PublicKey;
}

/** The input of {@link verifyEd25519Signature}. */
export interface VerifyEd25519SignatureInput {
  /** The signed bytes, as they are (any length). */
  readonly message: Uint8Array;
  /** The raw 64-byte Ed25519 signature (see {@link decodeEd25519Signature}). */
  readonly signature: string | Uint8Array;
  /** The signer's key: raw or DER, as bytes, hex or base64 (see {@link decodeEd25519PublicKey}). */
  readonly publicKey: Ed25519PublicKey;
}

const SIGNATURE_LENGTH = 64;
const HASH_HEX_PATTERN = /^(?:[0-9a-fA-F]{64}|[0-9a-fA-F]{68})$/;
const SIGNATURE_HEX_PATTERN = /^(?:0x)?[0-9a-fA-F]{128}$/;
const INVALID_HASH =
  'hash must be a Canton hash (34 bytes: 1220 and a SHA-256 digest) or a prepared-transaction hash (32 bytes), as bytes, hex or base64';
const INVALID_SIGNATURE = 'signature must be a raw 64-byte Ed25519 signature, as bytes, hex or base64';
const INVALID_MESSAGE = 'message must be bytes';
const ED25519 = { name: 'Ed25519' } as const;

/**
 * Whether `signature` is `publicKey`'s Ed25519 signature over `hash`, checked with WebCrypto, or with `@noble/curves`
 * where the platform has no Ed25519 in `crypto.subtle`. Resolves `true` or `false` for well-formed input. Rejects with
 * a {@link CantonProtocolError} `INVALID_INPUT` when the hash, signature or key is malformed (wrong length or encoding,
 * a non-canonical, off-curve or small-order key, or a key WebCrypto refuses with a `DataError`).
 */
export async function verifyCantonHashSignature(input: VerifyCantonHashSignatureInput): Promise<boolean> {
  // Checked at runtime too: JavaScript callers can pass anything.
  const value = input as unknown;
  if (typeof value !== 'object' || value === null) throw invalidInput('Expected { hash, signature, publicKey }');
  const hash = decodeSignedHash(input.hash);
  const signature = decodeSignature(input.signature);
  const publicKey = decodeEd25519PublicKey(input.publicKey);
  return verifyEd25519(publicKey, hash, signature);
}

/**
 * Whether `signature` is `publicKey`'s Ed25519 signature over `message` (any bytes, such as a `signMessage` payload),
 * checked as {@link verifyCantonHashSignature} checks it. Resolves `true` or `false` for well-formed input. Rejects with
 * a {@link CantonProtocolError} `INVALID_INPUT` when the message is not bytes or the signature or key is malformed (as
 * {@link verifyCantonHashSignature}).
 */
export async function verifyEd25519Signature(input: VerifyEd25519SignatureInput): Promise<boolean> {
  const value = input as unknown;
  if (typeof value !== 'object' || value === null) throw invalidInput('Expected { message, signature, publicKey }');
  if (!isBytes(input.message)) throw invalidInput(INVALID_MESSAGE, 'message');
  const message = Uint8Array.from(input.message);
  const signature = decodeEd25519Signature(input.signature);
  const publicKey = decodeEd25519PublicKey(input.publicKey);
  return verifyEd25519(publicKey, message, signature);
}

/**
 * The 64 bytes of a raw Ed25519 signature given as bytes, hex (either case, optional `0x`) or base64 / base64url,
 * trimmed. Throws `INVALID_INPUT` for anything else, or another length.
 */
export function decodeEd25519Signature(value: string | Uint8Array): Uint8Array {
  return decodeSignature(value);
}

/**
 * Whether `signature` (64 bytes) is the Ed25519 signature of `message` under the raw 32-byte `publicKey`: through
 * WebCrypto when the platform has Ed25519 in it, otherwise through {@link verifyEd25519WithoutWebCrypto}. The caller
 * has checked the lengths and the key's encoding.
 *
 * @internal
 */
export async function verifyEd25519(
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array
): Promise<boolean> {
  const subtle = (globalThis as { readonly crypto?: { readonly subtle?: Partial<SubtleCrypto> } }).crypto?.subtle;
  if (typeof subtle?.importKey !== 'function' || typeof subtle.verify !== 'function') {
    return verifyEd25519WithoutWebCrypto(publicKey, message, signature);
  }
  let key: CryptoKey;
  try {
    key = await subtle.importKey('raw', Uint8Array.from(publicKey), ED25519, false, ['verify']);
  } catch (error) {
    // The key has passed decodeEd25519PublicKey (canonical, on the curve, not small-order), so only the spec's
    // DataError means WebCrypto refused the key itself. Anything else (NotSupportedError, or a partial polyfill's own
    // error) means this WebCrypto cannot do Ed25519.
    if (errorName(error) !== 'DataError') return verifyEd25519WithoutWebCrypto(publicKey, message, signature);
    throw new CantonProtocolError('INVALID_INPUT', 'Invalid Ed25519 public key: WebCrypto refused it', {
      cause: error,
    });
  }
  let valid: unknown;
  try {
    valid = await subtle.verify(ED25519, key, Uint8Array.from(signature), Uint8Array.from(message));
  } catch (error) {
    // An implementation that throws the spec's OperationError or DataError on a signature it cannot accept (rather
    // than answering false): not valid. Any other failure is the platform's, not the signature's.
    const name = errorName(error);
    if (name === 'OperationError' || name === 'DataError') return false;
    return verifyEd25519WithoutWebCrypto(publicKey, message, signature);
  }
  return valid === true;
}

/**
 * The same check through `@noble/curves`' Ed25519, for platforms without Ed25519 in WebCrypto (React Native, older
 * browsers, a partial `crypto.subtle` polyfill). Strict RFC 8032 / FIPS 186-5 verification (`zip215: false`), as
 * WebCrypto does it: a non-canonical `R` or an `S` of the group order or more is refused.
 *
 * @internal
 */
export function verifyEd25519WithoutWebCrypto(
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array
): boolean {
  try {
    return ed25519.verify(Uint8Array.from(signature), Uint8Array.from(message), Uint8Array.from(publicKey), {
      zip215: false,
    });
  } catch {
    // noble throws only on input it cannot read; the caller has checked the lengths, so this is a signature it refuses.
    return false;
  }
}

function decodeSignedHash(value: string | Uint8Array): Uint8Array {
  let bytes: Uint8Array;
  if (isBytes(value)) {
    bytes = Uint8Array.from(value);
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (HASH_HEX_PATTERN.test(trimmed)) {
      bytes = hexToBytes(trimmed);
    } else {
      try {
        bytes = decodeBase64(trimmed, 'hash');
      } catch {
        throw invalidInput(INVALID_HASH);
      }
    }
  } else {
    throw invalidInput(INVALID_HASH);
  }
  if (bytes.length === 32 || (bytes.length === 34 && bytes[0] === 0x12 && bytes[1] === 0x20)) return bytes;
  throw invalidInput(INVALID_HASH);
}

function decodeSignature(value: string | Uint8Array): Uint8Array {
  let bytes: Uint8Array;
  if (isBytes(value)) {
    bytes = Uint8Array.from(value);
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (SIGNATURE_HEX_PATTERN.test(trimmed)) {
      bytes = hexToBytes(trimmed.replace(/^0x/, ''));
    } else {
      try {
        bytes = decodeBase64(trimmed, 'signature');
      } catch {
        throw invalidInput(INVALID_SIGNATURE);
      }
    }
  } else {
    throw invalidInput(INVALID_SIGNATURE);
  }
  if (bytes.length !== SIGNATURE_LENGTH) {
    throw invalidInput(`Invalid Ed25519 signature length: ${bytes.length}; expected 64 bytes`);
  }
  return bytes;
}

function errorName(error: unknown): unknown {
  return typeof error === 'object' && error !== null ? (error as { name?: unknown }).name : undefined;
}
