/**
 * The external signer type canton-privy-sdk, canton-node-sdk and wallets share (owner decision D3: a type only, zero
 * bytes). An implementer signs only after checking what it signs: it recomputes the hash or multi-hash from the bytes
 * (`hashPreparedTransaction` / `verifyPreparedTransaction` in `./transaction`, `verifyPartyOnboardingTopology` in
 * `./topology`) and compares it with the participant's, and checks the content against `expected`.
 */
import type { CantonPublicKey } from './keys.js';
import type { HostingParticipantExpectation, SigningKeyUsage } from './topology.js';
import type { HashingScheme, PreparedTransactionSubject } from './transaction-types.js';

/** The input of {@link CantonExternalSigner.signPreparedTransaction}. */
export interface SignPreparedTransactionRequest {
  /** The participant's `PreparedTransaction` proto, canonical padded standard base64. */
  readonly preparedTransaction: string;
  /** The participant's hash, base64. The implementer recomputes it from `preparedTransaction` and compares. */
  readonly preparedTransactionHash: string;
  /** The scheme the caller asked the participant to prepare under. */
  readonly hashingSchemeVersion: HashingScheme;
  /**
   * What the transaction must state. When absent, or for a field it leaves out: `actAs` must be exactly one party whose
   * namespace is the signer's fingerprint; `commandId` and `synchronizerId` are read from the metadata and reported, not
   * compared.
   */
  readonly expected?: Partial<PreparedTransactionSubject>;
}

/** The input of {@link CantonExternalSigner.signTopology}. */
export interface SignTopologyRequest {
  /** The party being onboarded, `hint::fingerprint`; its namespace must be the signer's fingerprint. */
  readonly partyId: string;
  /** The participant's generated topology transactions, base64. */
  readonly topologyTransactions: readonly string[];
  /** The participant's multi-hash of them, base64. The implementer recomputes it and compares. */
  readonly multiHash: string;
  /**
   * What the topology must state. When absent, or for a field it leaves out: hosted on the implementer's configured
   * participant with `CONFIRMATION`, threshold 1, the default key usages; with no configured participant, refuse.
   */
  readonly expected?: {
    readonly participants?: readonly HostingParticipantExpectation[];
    readonly threshold?: number;
    readonly keyUsages?: readonly SigningKeyUsage[];
  };
}

/** A party's external signer: one Ed25519 key, which signs only what it has checked. */
export interface CantonExternalSigner {
  readonly publicKey: CantonPublicKey;
  /** Resolves the raw 64-byte Ed25519 signature over the recomputed hash, standard base64. */
  signPreparedTransaction(
    request: SignPreparedTransactionRequest,
    options?: { readonly signal?: AbortSignal }
  ): Promise<string>;
  /** Resolves the raw 64-byte Ed25519 signature over the recomputed multi-hash, standard base64. */
  signTopology(request: SignTopologyRequest, options?: { readonly signal?: AbortSignal }): Promise<string>;
}
