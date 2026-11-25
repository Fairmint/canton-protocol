// Decides whether this commit on main publishes: it does when the package.json version has no `v<version>` tag yet.
// Refuses a version older than the newest tag. Writes `version`, `should_publish` to GITHUB_OUTPUT when set.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const semver = (value) => {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(value);
  if (!match) throw new Error(`Not a semver version: ${value}`);
  return match;
};
const compare = (a, b) => {
  const [, ...left] = semver(a);
  const [, ...right] = semver(b);
  for (let index = 0; index < 3; index += 1) {
    const difference = Number(left[index]) - Number(right[index]);
    if (difference !== 0) return difference;
  }
  // A prerelease sorts before its release.
  if (left[3] === right[3]) return 0;
  if (left[3] === undefined) return 1;
  if (right[3] === undefined) return -1;
  return left[3] < right[3] ? -1 : 1;
};

semver(version);
const tagged = execFileSync('git', ['tag', '--list', 'v[0-9]*'], { encoding: 'utf8' })
  .split('\n')
  .filter(Boolean)
  .map((tag) => tag.slice(1));
const newest = tagged.reduce((best, tag) => (best === null || compare(tag, best) > 0 ? tag : best), null);
if (newest !== null && !tagged.includes(version) && compare(version, newest) < 0) {
  throw new Error(`Version ${version} is older than the newest release v${newest}; set a newer version.`);
}
const shouldPublish = !tagged.includes(version);
console.log(shouldPublish ? `Releasing ${version}` : `Already released ${version}`);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\nshould_publish=${String(shouldPublish)}\n`);
}
