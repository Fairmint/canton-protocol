export interface DedupeRequester {
  readonly from: string;
  readonly spec: string;
  readonly fromOurs: boolean;
  readonly fromWalletSdk: boolean;
}
export interface DedupeCopy {
  readonly path: string;
  readonly version: string;
  readonly requesters: readonly DedupeRequester[];
}
export interface DedupeWarning {
  readonly name: string;
  readonly ours: string;
  readonly theirs: string;
  readonly path: string;
  readonly pinnedBy: readonly string[];
}
export function judgeCopies(
  name: string,
  ours: string,
  copies: readonly DedupeCopy[]
): { failures: string[]; warnings: DedupeWarning[] };
