import { describe, expect, it } from 'vitest';
import { compareSemver, parseSemver } from '../scripts/semver.mjs';

describe('release version ordering (scripts/semver.mjs)', () => {
  // The precedence example of https://semver.org/#spec-item-11, in ascending order.
  const ordered = [
    '1.0.0-alpha',
    '1.0.0-alpha.1',
    '1.0.0-alpha.beta',
    '1.0.0-beta',
    '1.0.0-beta.2',
    '1.0.0-beta.11',
    '1.0.0-rc.1',
    '1.0.0',
    '1.0.1',
    '1.1.0',
    '2.0.0',
  ];

  it('orders the SemVer specification example', () => {
    ordered.forEach((left, i) => {
      ordered.forEach((right, j) => {
        expect(Math.sign(compareSemver(left, right)), `${left} vs ${right}`).toBe(Math.sign(i - j));
      });
    });
  });

  it('compares numeric prerelease identifiers numerically', () => {
    expect(compareSemver('1.2.0-beta.10', '1.2.0-beta.9')).toBeGreaterThan(0);
    expect(compareSemver('0.1.0-rc.16', '0.1.0-rc.2')).toBeGreaterThan(0);
  });

  it('refuses what is not a version', () => {
    for (const value of ['1.0', 'v1.0.0', '1.0.0-', '1.0.0-a..b', '1.0.0+build']) {
      expect(() => parseSemver(value), value).toThrow(/Not a semver version/);
    }
  });
});
