/**
 * `@fairmint/canton-protocol/signature`: Ed25519 signatures, over the hashes an external party signs (a topology
 * transaction's Canton hash, a prepared transaction's hash) or over any message, checked with WebCrypto or, where it
 * has no Ed25519, `@noble/curves`; and the external signer type. See the README for the API.
 */
export { CantonProtocolError, isCantonProtocolError, type CantonProtocolErrorCode } from './errors.js';
export { rawEd25519PublicKey, type CantonPublicKey, type Ed25519PublicKey } from './keys.js';
export type { CantonExternalSigner, SignPreparedTransactionRequest, SignTopologyRequest } from './signer.js';
export {
  decodeEd25519Signature,
  verifyCantonHashSignature,
  verifyEd25519Signature,
  type VerifyCantonHashSignatureInput,
  type VerifyEd25519SignatureInput,
} from './verify.js';
