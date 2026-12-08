import { describe, expect, it } from 'vitest';
import { nextVersion, planRelease } from '../scripts/prepare-release.mjs';

const TAGGED = ['0.1.0', '0.2.0', '0.2.1', '0.7.0', '0.8.0'];

describe('planRelease', () => {
  it("publishes package.json's version when it is newer than every tag (a person's minor or major bump)", () => {
    expect(planRelease('0.9.0', TAGGED, { autoPatch: true })).toEqual({ version: '0.9.0', shouldPublish: true });
    expect(planRelease('1.0.0', TAGGED)).toEqual({ version: '1.0.0', shouldPublish: true });
    expect(planRelease('0.1.0', [])).toEqual({ version: '0.1.0', shouldPublish: true });
  });

  it('publishes the next patch after the newest tag on a push to main when the version is already released', () => {
    expect(planRelease('0.8.0', TAGGED, { autoPatch: true })).toEqual({ version: '0.8.1', shouldPublish: true });
    // package.json may lag behind automatic patches: the next one follows the newest tag, not package.json.
    expect(planRelease('0.8.0', [...TAGGED, '0.8.1', '0.8.2'], { autoPatch: true })).toEqual({
      version: '0.8.3',
      shouldPublish: true,
    });
    expect(planRelease('0.7.0', TAGGED, { autoPatch: true })).toEqual({ version: '0.8.1', shouldPublish: true });
  });

  it('publishes nothing on a manual run when the version is already released', () => {
    expect(planRelease('0.8.0', TAGGED)).toEqual({ version: '0.8.0', shouldPublish: false });
  });

  it('publishes nothing from a commit that does not contain the newest release (a queued run after a later merge)', () => {
    const asked: string[] = [];
    const notContained = (version: string): boolean => {
      asked.push(version);
      return false;
    };
    expect(planRelease('0.8.0', TAGGED, { autoPatch: true, containsRelease: notContained })).toEqual({
      version: '0.8.0',
      shouldPublish: false,
      stale: true,
    });
    // Even a person's new version is not published from such a commit.
    expect(planRelease('0.9.0', TAGGED, { autoPatch: true, containsRelease: notContained })).toEqual({
      version: '0.9.0',
      shouldPublish: false,
      stale: true,
    });
    expect(asked).toEqual(['0.8.0', '0.8.0']);
  });

  it('publishes as usual from a commit that contains the newest release, and asks nothing without tags', () => {
    const contained = (version: string): boolean => version === '0.8.0';
    expect(planRelease('0.8.0', TAGGED, { autoPatch: true, containsRelease: contained })).toEqual({
      version: '0.8.1',
      shouldPublish: true,
    });
    expect(
      planRelease('0.1.0', [], {
        autoPatch: true,
        containsRelease: () => {
          throw new Error('not asked');
        },
      })
    ).toEqual({ version: '0.1.0', shouldPublish: true });
  });

  it('refuses an untagged version older than the newest tag', () => {
    expect(() => planRelease('0.7.5', TAGGED, { autoPatch: true })).toThrow(/older than the newest release v0\.8\.0/u);
    expect(() => planRelease('not-a-version', TAGGED)).toThrow(/Not a semver version/u);
  });
});

describe('nextVersion', () => {
  it('takes the next patch, skipping tagged ones', () => {
    expect(nextVersion('0.8.0')).toBe('0.8.1');
    expect(nextVersion('0.8.0', new Set(['0.8.1', '0.8.2']))).toBe('0.8.3');
  });

  it('keeps a prerelease a prerelease', () => {
    expect(nextVersion('0.9.0-rc.0')).toBe('0.9.0-rc.1');
    expect(nextVersion('0.9.0-beta.4', new Set(['0.9.0-beta.5']))).toBe('0.9.0-beta.6');
    expect(nextVersion('0.9.0-rc.9')).toBe('0.9.0-rc.10');
    expect(nextVersion('0.9.0-0')).toBe('0.9.0-1');
    expect(() => nextVersion('0.9.0-beta')).toThrow(/set an explicit version/u);
    // `rc10` sorts before `rc9` (alphanumeric identifiers compare as text): never picked.
    expect(() => nextVersion('0.9.0-rc9')).toThrow(/set an explicit version/u);
    expect(() => planRelease('0.9.0-rc9', ['0.9.0-rc9'], { autoPatch: true })).toThrow(/set an explicit version/u);
  });
});
