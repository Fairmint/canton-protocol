/**
 * `@fairmint/canton-protocol/signature`: Ed25519 signatures over the hashes an external party signs (a topology
 * transaction's Canton hash, a prepared transaction's hash), checked with WebCrypto. See the README for the API.
 */
export { CantonProtocolError, isCantonProtocolError, type CantonProtocolErrorCode } from './errors.js';
export type { Ed25519PublicKey } from './keys.js';
export { verifyCantonHashSignature, type VerifyCantonHashSignatureInput } from './verify.js';
