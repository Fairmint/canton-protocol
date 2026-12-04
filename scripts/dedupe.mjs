// How scripts/check-dedupe.mjs judges the copies of a package it finds installed next to wallet-sdk. Kept apart from the
// install so test/dedupe.test.ts can exercise every verdict without the registry.
import { compareSemver } from './semver.mjs';

/** An exact version spec (`1.2.0` or `=1.2.0`): npm must install that version and no other. */
function pinnedVersion(spec) {
  const match = /^=?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(spec.trim());
  return match ? match[1] : undefined;
}

/**
 * Sorts the installed copies of one package into what this package causes (a failure) and what wallet-sdk alone
 * explains (a warning). `ours` is the version canton-protocol pins. Each copy lists its requesters: the installed
 * packages whose dependency resolves to it, with the spec they ask for and whether they are reached from canton-protocol
 * (`fromOurs`) and from wallet-sdk (`fromWalletSdk`).
 *
 * - canton-protocol's own version must be installed exactly once, and every requester reached from canton-protocol must
 *   resolve to it.
 * - Any other copy passes, with a warning, only when wallet-sdk's tree exact-pins that version and it is older than ours:
 *   npm cannot share one copy then, and only a wallet-sdk release (or this package going back) changes that. A newer
 *   pin, a range, or a requester outside wallet-sdk's tree is a failure: this package could move.
 */
export function judgeCopies(name, ours, copies) {
  const failures = [];
  const warnings = [];
  const describe = (copy) => `${copy.version} at ${copy.path}`;
  const own = copies.filter((copy) => copy.version === ours);
  if (own.length !== 1) {
    failures.push(
      own.length === 0
        ? `${name}: canton-protocol pins ${ours}, which is not installed`
        : `${name}: ${own.length} copies of canton-protocol's own ${ours} (${own.map(describe).join('; ')})`
    );
  }
  for (const copy of copies) {
    if (copy.version === ours) continue;
    const ourRequesters = copy.requesters.filter((requester) => requester.fromOurs);
    if (ourRequesters.length > 0) {
      failures.push(
        `${name}: ${ourRequesters.map((requester) => requester.from).join(', ')} (reached from canton-protocol) ` +
          `resolves to ${describe(copy)}, not the pinned ${ours}`
      );
      continue;
    }
    const outside = copy.requesters.filter((requester) => !requester.fromWalletSdk);
    if (outside.length > 0) {
      failures.push(
        `${name}: ${outside.map((requester) => `${requester.from} asks for ${requester.spec}`).join(', ')} ` +
          `(outside wallet-sdk's tree) resolves to ${describe(copy)}; canton-protocol pins ${ours}`
      );
      continue;
    }
    const pins = copy.requesters.filter(
      (requester) => requester.fromWalletSdk && pinnedVersion(requester.spec) === copy.version
    );
    if (pins.length === 0) {
      const asked = copy.requesters.map((requester) => `${requester.from} asks for ${requester.spec}`).join(', ');
      failures.push(
        `${name}: ${describe(copy)} is not explained by a wallet-sdk exact pin (${asked || 'no requester'}); ` +
          `canton-protocol pins ${ours}`
      );
      continue;
    }
    if (compareSemver(copy.version, ours) >= 0) {
      failures.push(
        `${name}: wallet-sdk pins ${copy.version} (${pins.map((pin) => pin.from).join(', ')}), newer than ` +
          `canton-protocol's ${ours}: move canton-protocol's pin`
      );
      continue;
    }
    warnings.push({ name, ours, theirs: copy.version, path: copy.path, pinnedBy: pins.map((pin) => pin.from) });
  }
  return { failures, warnings };
}
