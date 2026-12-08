// Decides what this commit on main publishes, as canton-privy-sdk does.
//
// - package.json's version not yet tagged (`v<version>`): that version is published. This is how a person releases a
//   minor or major version (or a prerelease): set it in package.json in the pull request.
// - Already tagged, on a push to main (RELEASE_AUTO_PATCH=true): the next patch above the newest tag is published.
//   package.json is rewritten in the CI workspace only, never committed back.
// - Already tagged, on a manual run: nothing is published.
//
// A version older than the newest tag is refused. A commit that the newest release's tag does not descend from (a queued
// run that started after a later merge was released) publishes nothing. Writes `version` and `should_publish` to GITHUB_OUTPUT when set.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { compareSemver, parseSemver } from './semver.mjs';

/**
 * The release for package.json's `currentVersion`, given the released (`taggedVersions`) ones. `autoPatch` (a push to
 * main) turns an already released version into the next patch after the newest tag. `containsRelease(version)` says
 * whether this commit contains the commit `version` was released from; when it does not contain the newest release's
 * (a queued run that started after a later merge was released), nothing is published.
 */
export function planRelease(currentVersion, taggedVersions, { autoPatch = false, containsRelease = () => true } = {}) {
  parseSemver(currentVersion);
  const tagged = new Set(taggedVersions.filter(Boolean));
  const newest = [...tagged].reduce((best, tag) => (best === null || compareSemver(tag, best) > 0 ? tag : best), null);
  if (newest !== null && !containsRelease(newest)) {
    return { version: currentVersion, shouldPublish: false, stale: true };
  }
  if (newest === null || compareSemver(currentVersion, newest) > 0) {
    return { version: currentVersion, shouldPublish: true };
  }
  if (!tagged.has(currentVersion)) {
    throw new Error(`Version ${currentVersion} is older than the newest release v${newest}; set a newer version.`);
  }
  if (!autoPatch) return { version: currentVersion, shouldPublish: false };
  return { version: nextVersion(newest, tagged), shouldPublish: true };
}

/**
 * The automatic release after `newest`: the next patch (0.8.0 → 0.8.1), or the next candidate of a prerelease
 * (0.9.0-rc.0 → 0.9.0-rc.1; only a standalone numeric identifier counts), so a candidate never becomes a stable release without a person setting its version.
 * Versions already tagged are skipped.
 */
export function nextVersion(newest, tagged = new Set()) {
  const { core, prerelease } = parseSemver(newest);
  const [major, minor] = core;
  let next;
  if (prerelease.length > 0) {
    // Only a standalone numeric identifier is incremented (rc.9 → rc.10): SemVer compares an alphanumeric one such
    // as `rc9` as text, so `rc10` would sort before it.
    const last = prerelease[prerelease.length - 1];
    if (!/^(?:0|[1-9]\d*)$/u.test(last)) {
      throw new Error(`Cannot pick the release after ${newest}; set an explicit version.`);
    }
    const head = prerelease.slice(0, -1).join('.');
    let counter = BigInt(last);
    do {
      counter += 1n;
      next = `${major}.${minor}.${core[2]}-${head === '' ? '' : `${head}.`}${String(counter)}`;
    } while (tagged.has(next));
    return next;
  }
  let patch = core[2];
  do {
    patch += 1;
    next = `${major}.${minor}.${patch}`;
  } while (tagged.has(next));
  return next;
}

function main() {
  const packageUrl = new URL('../package.json', import.meta.url);
  const packageJson = JSON.parse(readFileSync(packageUrl, 'utf8'));
  const tagged = execFileSync('git', ['tag', '--list', 'v[0-9]*'], { encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .map((tag) => tag.slice(1));
  const plan = planRelease(packageJson.version, tagged, {
    autoPatch: process.env.RELEASE_AUTO_PATCH === 'true',
    containsRelease: (version) => isAncestor(`v${version}`, 'HEAD'),
  });
  if (plan.stale) {
    console.log('A newer release was made from a commit this one does not contain: publishing nothing.');
    writeOutput(plan.version, false);
    return;
  }
  if (plan.version !== packageJson.version) {
    console.log(`${packageJson.name}@${packageJson.version} is already released: publishing ${plan.version}.`);
    packageJson.version = plan.version;
    writeFileSync(packageUrl, `${JSON.stringify(packageJson, null, 2)}\n`);
  }
  console.log(plan.shouldPublish ? `Releasing ${plan.version}` : `Already released ${plan.version}`);
  writeOutput(plan.version, plan.shouldPublish);
}

/** Whether `ref` is `commit` or one of its ancestors. */
function isAncestor(ref, commit) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', ref, commit], { stdio: 'ignore' });
    return true;
  } catch (error) {
    if (error.status === 1) return false;
    throw error;
  }
}

function writeOutput(version, shouldPublish) {
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\nshould_publish=${String(shouldPublish)}\n`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
