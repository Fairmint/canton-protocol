/**
 * The package's one error type, shared by every entry point: each entry re-exports this module, so `./party`, the root
 * and later entries hand out the same class. Matched by a brand rather than `instanceof`, so an error from one copy of
 * this package is also recognised by another (two versions installed side by side, or a bundled copy).
 */

/**
 * Why a call failed:
 *
 * - `INVALID_INPUT`: a key, hash, signature, fingerprint, hint, option or argument the caller passed is not valid.
 * - `INVALID_RESPONSE`: a `listParties` or `findParty` callback answered something unreadable.
 * - `ABORTED`: the caller's `signal` aborted the call.
 * - `LIST_FAILED`: the `listParties` callback failed; `cause` is its error.
 * - `LOOKUP_FAILED`: the `findParty` callback failed; `cause` is its error.
 * - `UNSUPPORTED`: the platform lacks a primitive the call needs (WebCrypto Ed25519 for signature checks).
 */
export type CantonProtocolErrorCode =
  'INVALID_INPUT' | 'INVALID_RESPONSE' | 'ABORTED' | 'LIST_FAILED' | 'LOOKUP_FAILED' | 'UNSUPPORTED';

const BRAND = Symbol.for('@fairmint/canton-protocol/CantonProtocolError');

export class CantonProtocolError extends Error {
  public override readonly name = 'CantonProtocolError';
  public readonly code: CantonProtocolErrorCode;
  /** For a failed, aborted or unreadable party lookup: the party ID that was looked up. */
  public readonly partyId: string | undefined;

  constructor(
    code: CantonProtocolErrorCode,
    message: string,
    options: { readonly cause?: unknown; readonly partyId?: string } = {}
  ) {
    super(message);
    this.code = code;
    this.partyId = options.partyId;
    if ('cause' in options) {
      Object.defineProperty(this, 'cause', { value: options.cause, enumerable: false, writable: true });
    }
    Object.defineProperty(this, BRAND, { value: true });
  }
}

/** Whether `error` is a {@link CantonProtocolError} (of any copy of this package), optionally with one of `codes`. */
export function isCantonProtocolError(
  error: unknown,
  ...codes: readonly CantonProtocolErrorCode[]
): error is CantonProtocolError {
  if (typeof error !== 'object' || error === null || (error as Record<symbol, unknown>)[BRAND] !== true) return false;
  return codes.length === 0 || codes.includes((error as CantonProtocolError).code);
}

/** @internal */
export function invalidInput(message: string): CantonProtocolError {
  return new CantonProtocolError('INVALID_INPUT', message);
}
