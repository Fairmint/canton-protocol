export interface ReleasePlan {
  readonly version: string;
  readonly shouldPublish: boolean;
}
export function planRelease(
  currentVersion: string,
  taggedVersions: readonly string[],
  options?: { readonly autoPatch?: boolean }
): ReleasePlan;
export function nextVersion(newest: string, tagged?: ReadonlySet<string>): string;
