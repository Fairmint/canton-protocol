export interface ReleasePlan {
  readonly version: string;
  readonly shouldPublish: boolean;
  /** Set when this commit does not contain the newest release's commit: nothing is published. */
  readonly stale?: true;
}
export function planRelease(
  currentVersion: string,
  taggedVersions: readonly string[],
  options?: { readonly autoPatch?: boolean; readonly containsRelease?: (version: string) => boolean }
): ReleasePlan;
export function nextVersion(newest: string, tagged?: ReadonlySet<string>): string;
