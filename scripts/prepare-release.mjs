// Decides whether this commit on main publishes: it does when the package.json version has no `v<version>` tag yet.
// Refuses a version older than the newest tag. Writes `version`, `should_publish` to GITHUB_OUTPUT when set.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { compareSemver as compare, parseSemver } from './semver.mjs';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
parseSemver(version);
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
