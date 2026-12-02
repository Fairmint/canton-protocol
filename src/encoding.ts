/** Byte encodings, browser-safe (`atob` / `btoa`, no `Buffer`). Internal: not part of the public API. */
import { invalidInput } from './errors.js';

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const HEX_PATTERN = /^(?:[0-9a-fA-F]{2})*$/;

/**
 * The bytes of base64 or base64url `value` (trimmed; padding optional, but when present it must complete the last
 * quantum). Refuses a non-canonical encoding (trailing bits that do not round-trip). `label` names the value in the
 * error.
 */
export function decodeBase64(value: string, label: string): Uint8Array {
  const normalized = typeof value === 'string' ? value.trim().replace(/-/g, '+').replace(/_/g, '/') : '';
  const unpadded = trimTrailingPadding(normalized);
  if (
    !BASE64_PATTERN.test(normalized) ||
    unpadded.length % 4 === 1 ||
    (unpadded.length !== normalized.length && normalized.length % 4 !== 0)
  ) {
    throw invalidInput(`${label} must be base64-encoded`);
  }
  let binary: string;
  try {
    binary = atob(unpadded.padEnd(unpadded.length + ((4 - (unpadded.length % 4)) % 4), '='));
  } catch {
    throw invalidInput(`${label} must be base64-encoded`);
  }
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  if (trimTrailingPadding(bytesToBase64(bytes)) !== unpadded) {
    throw invalidInput(`${label} must be base64-encoded`);
  }
  return bytes;
}

/**
 * Whether `value` is a `Uint8Array`, including one from another JavaScript realm (an iframe, `node:vm`, a jsdom test
 * environment), where `instanceof` fails. The same check `@noble/hashes` makes.
 */
export function isBytes(value: unknown): value is Uint8Array {
  return (
    value instanceof Uint8Array ||
    (ArrayBuffer.isView(value) && (value as { constructor?: { name?: unknown } }).constructor?.name === 'Uint8Array')
  );
}

/**
 * The bytes of strict standard base64 (padded, canonical), what the participant's JSON API writes; null for anything
 * else (a non-string, base64url, missing padding, whitespace, trailing bits that do not round-trip). One linear pass
 * with no intermediate string or array, so large input neither slows down nor exhausts memory.
 */
export function strictBase64(value: unknown): Uint8Array | null {
  if (typeof value !== 'string') return null;
  const { length } = value;
  if (length === 0 || length % 4 !== 0) return null;
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  const bytes = new Uint8Array((length / 4) * 3 - padding);
  let accumulator = 0;
  let bits = 0;
  let written = 0;
  for (let index = 0; index < length - padding; index += 1) {
    const sextet = base64Sextet(value.charCodeAt(index));
    if (sextet < 0) return null;
    accumulator = (accumulator << 6) | sextet;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[written] = (accumulator >> bits) & 0xff;
      written += 1;
      accumulator &= (1 << bits) - 1;
    }
  }
  // Canonical: the bits left over after the last byte (2 or 4, with padding) are zero.
  return accumulator === 0 ? bytes : null;
}

/** The value of a standard base64 character, -1 for any other. */
function base64Sextet(code: number): number {
  if (code >= 65 && code <= 90) return code - 65; // A-Z
  if (code >= 97 && code <= 122) return code - 71; // a-z
  if (code >= 48 && code <= 57) return code + 4; // 0-9
  if (code === 43) return 62; // +
  if (code === 47) return 63; // /
  return -1;
}

/** Standard, padded base64. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Lowercase hex. */
export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

/** The bytes of even-length hex (either case). */
export function hexToBytes(hex: string): Uint8Array {
  if (!HEX_PATTERN.test(hex)) throw invalidInput('Expected even-length hex');
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

/** `value` without trailing `=`, in linear time (no backtracking pattern on caller input). */
function trimTrailingPadding(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === '=') end -= 1;
  return value.slice(0, end);
}
