/**
 * The package's one error type, shared by every entry point: each entry re-exports this module, so `./party`, the root
 * and later entries hand out the same class. Matched by a brand rather than `instanceof`, so an error from one copy of
 * this package is also recognised by another (two versions installed side by side, or a bundled copy).
 */

/**
 * Why a call failed:
 *
 * - `INVALID_INPUT`: a key, hash, signature, fingerprint, hint, option or argument the caller passed is not valid.
 * - `UNSUPPORTED`: the platform lacks a primitive the call needs (WebCrypto SHA-256 `digest` for
 *   prepared-transaction hashes; the signature checks fall back to `@noble/curves` instead).
 * - `UNDECODABLE`: the bytes are not a canonical encoding of a supported message.
 * - `UNEXPECTED`: the bytes decode, but their content differs from the caller's expectation; `field` names the first
 *   field that differs.
 * - `HASH_MISMATCH`: the hash the caller was given is not the hash recomputed from the bytes.
 *
 * `discoverExternalParties` throws {@link ExternalPartyDiscoveryError} instead, with its own codes.
 */
export type CantonProtocolErrorCode = 'INVALID_INPUT' | 'UNSUPPORTED' | 'UNDECODABLE' | 'UNEXPECTED' | 'HASH_MISMATCH';

const BRAND = Symbol.for('@fairmint/canton-protocol/CantonProtocolError');

export class CantonProtocolError extends Error {
  public override readonly name = 'CantonProtocolError';
  public readonly code: CantonProtocolErrorCode;
  /**
   * The input or decoded field the refusal is about, as a path (`expected.partyId`, `participants[1].permission`,
   * `partySigningKeys.keys[0].usage`), when there is one. Never a value.
   */
  public readonly field: string | undefined;

  constructor(
    code: CantonProtocolErrorCode,
    message: string,
    options: { readonly cause?: unknown; readonly field?: string } = {}
  ) {
    super(message);
    this.code = code;
    this.field = options.field;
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
export function invalidInput(message: string, field?: string): CantonProtocolError {
  return new CantonProtocolError('INVALID_INPUT', message, field === undefined ? {} : { field });
}

/**
 * Why `discoverExternalParties` failed:
 *
 * - `INVALID_INPUT`: the fingerprint or a hint the caller passed is not valid.
 * - `INVALID_RESPONSE`: a `listParties` or `findParty` callback answered something unreadable.
 * - `ABORTED`: the caller's `signal` aborted the call.
 * - `LIST_FAILED`: the `listParties` callback failed; `cause` is its error.
 * - `LOOKUP_FAILED`: the `findParty` callback failed; `cause` is its error.
 */
export type ExternalPartyDiscoveryErrorCode =
  'INVALID_INPUT' | 'INVALID_RESPONSE' | 'ABORTED' | 'LIST_FAILED' | 'LOOKUP_FAILED';

const DISCOVERY_BRAND = Symbol.for('@fairmint/canton-protocol/ExternalPartyDiscoveryError');

/**
 * The error `discoverExternalParties` throws, for every refusal and failure (the only error type it throws). Matched by
 * a brand, like {@link CantonProtocolError}.
 */
export class ExternalPartyDiscoveryError extends Error {
  public override readonly name = 'ExternalPartyDiscoveryError';
  public readonly code: ExternalPartyDiscoveryErrorCode;
  /** For a failed, aborted or unreadable party lookup: the party ID that was looked up. */
  public readonly partyId: string | undefined;

  constructor(
    code: ExternalPartyDiscoveryErrorCode,
    message: string,
    options: { readonly cause?: unknown; readonly partyId?: string } = {}
  ) {
    super(message);
    this.code = code;
    this.partyId = options.partyId;
    if ('cause' in options) {
      Object.defineProperty(this, 'cause', { value: options.cause, enumerable: false, writable: true });
    }
    Object.defineProperty(this, DISCOVERY_BRAND, { value: true });
  }
}

/** Whether `error` is an {@link ExternalPartyDiscoveryError} (of any copy of this package), optionally with one of `codes`. */
export function isExternalPartyDiscoveryError(
  error: unknown,
  ...codes: readonly ExternalPartyDiscoveryErrorCode[]
): error is ExternalPartyDiscoveryError {
  if (typeof error !== 'object' || error === null || (error as Record<symbol, unknown>)[DISCOVERY_BRAND] !== true) {
    return false;
  }
  return codes.length === 0 || codes.includes((error as ExternalPartyDiscoveryError).code);
}
