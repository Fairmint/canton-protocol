export function parseSemver(value: string): {
  readonly core: readonly number[];
  readonly prerelease: readonly string[];
};
export function compareSemver(a: string, b: string): number;
