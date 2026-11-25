// SemVer 2.0.0 precedence (https://semver.org/#spec-item-11), for the release check.
const PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const NUMERIC = /^\d+$/;

/** Throws unless `value` is a SemVer version without build metadata. */
export function parseSemver(value) {
  const match = PATTERN.exec(value);
  if (!match) throw new Error(`Not a semver version: ${value}`);
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  };
}

/** Negative, zero or positive as `a` has lower, equal or higher precedence than `b`. */
export function compareSemver(a, b) {
  const left = parseSemver(a);
  const right = parseSemver(b);
  for (let index = 0; index < 3; index += 1) {
    const difference = left.core[index] - right.core[index];
    if (difference !== 0) return difference;
  }
  // A prerelease sorts before its release.
  if (left.prerelease.length === 0 || right.prerelease.length === 0) {
    return right.prerelease.length - left.prerelease.length;
  }
  const length = Math.min(left.prerelease.length, right.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const l = left.prerelease[index];
    const r = right.prerelease[index];
    if (l === r) continue;
    const lNumeric = NUMERIC.test(l);
    const rNumeric = NUMERIC.test(r);
    // Numeric identifiers compare numerically and sort before alphanumeric ones.
    if (lNumeric && rNumeric) return BigInt(l) < BigInt(r) ? -1 : 1;
    if (lNumeric) return -1;
    if (rNumeric) return 1;
    return l < r ? -1 : 1;
  }
  // A larger set of identifiers sorts after a smaller one when all before are equal.
  return left.prerelease.length - right.prerelease.length;
}
