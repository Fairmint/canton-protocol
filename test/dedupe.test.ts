import { describe, expect, it } from 'vitest';
import { judgeCopies, type DedupeCopy, type DedupeRequester } from '../scripts/dedupe.mjs';

// The copies check:dedupe finds next to wallet-sdk 1.7.0 (4 Dec 2026), and variations of them.
const NAME = '@canton-network/core-tx-hashing';
const OURS = '2.0.0';
const ours: DedupeRequester = {
  from: '@fairmint/canton-protocol@0.7.0',
  spec: '2.0.0',
  fromOurs: true,
  fromWalletSdk: false,
};
const walletSdk = (spec: string): DedupeRequester => ({
  from: '@canton-network/wallet-sdk@1.7.0',
  spec,
  fromOurs: false,
  fromWalletSdk: true,
});
const own: DedupeCopy = {
  path: 'node_modules/@fairmint/canton-protocol/node_modules/@canton-network/core-tx-hashing',
  version: OURS,
  requesters: [ours],
};
const theirs = (version: string, ...requesters: DedupeRequester[]): DedupeCopy => ({
  path: 'node_modules/@canton-network/core-tx-hashing',
  version,
  requesters,
});

describe('judgeCopies (scripts/dedupe.mjs)', () => {
  it('passes one shared copy', () => {
    const shared = { ...own, requesters: [ours, walletSdk('2.0.0')] };
    expect(judgeCopies(NAME, OURS, [shared])).toEqual({ failures: [], warnings: [] });
  });

  it('warns, without failing, when wallet-sdk exact-pins an older version (wallet-sdk 1.7.0 today)', () => {
    for (const spec of ['1.2.0', '=1.2.0']) {
      const { failures, warnings } = judgeCopies(NAME, OURS, [theirs('1.2.0', walletSdk(spec)), own]);
      expect(failures).toEqual([]);
      expect(warnings).toEqual([
        {
          name: NAME,
          ours: OURS,
          theirs: '1.2.0',
          path: 'node_modules/@canton-network/core-tx-hashing',
          pinnedBy: ['@canton-network/wallet-sdk@1.7.0'],
        },
      ]);
    }
  });

  it('fails on two copies of its own version', () => {
    expect(
      judgeCopies(NAME, OURS, [own, { ...own, path: 'node_modules/@canton-network/core-tx-hashing' }]).failures
    ).toHaveLength(1);
  });

  it('fails when its own version is missing or its own tree uses another copy', () => {
    expect(judgeCopies(NAME, OURS, [theirs('1.2.0', walletSdk('1.2.0'), ours)]).failures).toHaveLength(2);
  });

  it('fails on a copy no wallet-sdk exact pin explains', () => {
    // A range, a requester outside wallet-sdk's tree, and no requester at all.
    for (const copy of [
      theirs('1.2.0', walletSdk('^1.2.0')),
      theirs('1.2.0', { ...walletSdk('1.2.0'), fromWalletSdk: false }),
      theirs('1.2.0'),
    ]) {
      expect(judgeCopies(NAME, OURS, [copy, own]).failures).toHaveLength(1);
    }
  });

  it("fails when a requester outside wallet-sdk's tree shares the copy wallet-sdk pins", () => {
    const outside = { ...walletSdk('^1.0.0'), from: 'some-other-package@1.0.0', fromWalletSdk: false };
    const { failures, warnings } = judgeCopies(NAME, OURS, [theirs('1.2.0', walletSdk('1.2.0'), outside), own]);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('some-other-package@1.0.0');
    expect(warnings).toEqual([]);
  });

  it('fails when wallet-sdk exact-pins a newer version: canton-protocol could move', () => {
    const { failures, warnings } = judgeCopies(NAME, OURS, [theirs('2.1.0', walletSdk('2.1.0')), own]);
    expect(failures).toEqual([
      `${NAME}: wallet-sdk pins 2.1.0 (@canton-network/wallet-sdk@1.7.0), newer than canton-protocol's 2.0.0: move canton-protocol's pin`,
    ]);
    expect(warnings).toEqual([]);
  });
});
