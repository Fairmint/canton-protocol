import { describe, expect, it, vi } from 'vitest';
import {
  buildExternalPartyId,
  CantonProtocolError,
  discoverExternalParties,
  ExternalPartyDiscoveryError,
  isExternalPartyDiscoveryError,
  MAX_EXTERNAL_PARTY_LOOKUP_HINTS,
  type ExternalPartyListAnswer,
  type ExternalPartyLookupAnswer,
} from '../src/party.js';
import { createKey, rejection } from './support.js';

/** A party store: `existing` parties (hosted unless in `notHosted`), with mocks for the list and the lookup. */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the mocks' inferred types
function store(options: { existing?: string[]; notHosted?: string[]; complete?: boolean } = {}) {
  const parties = new Set([...(options.existing ?? []), ...(options.notHosted ?? [])]);
  const notHosted = new Set(options.notHosted ?? []);
  const listParties = vi.fn(async (_request: { readonly signal?: AbortSignal }): Promise<ExternalPartyListAnswer> =>
    Promise.resolve({
      parties: [...parties].map((partyId) => ({ partyId, hostedHere: !notHosted.has(partyId) })),
      complete: options.complete ?? true,
    })
  );
  const findParty = vi.fn(
    async (request: { readonly partyId: string; readonly signal?: AbortSignal }): Promise<ExternalPartyLookupAnswer> =>
      Promise.resolve(
        parties.has(request.partyId) ? { exists: true, hostedHere: !notHosted.has(request.partyId) } : { exists: false }
      )
  );
  return { parties, listParties, findParty };
}

const never = (): Promise<never> => new Promise<never>(() => undefined);

describe('discoverExternalParties', () => {
  it("lists only the key's parties, sorted by hint, with hostedHere, and looks up nothing without hints", async () => {
    const key = createKey();
    const other = createKey();
    const { listParties, findParty } = store({
      existing: [`zed::${key.fingerprint}`, `privy-0123::${key.fingerprint}`, `alice::${other.fingerprint}`, 'junk'],
      notHosted: [`elsewhere::${key.fingerprint}`],
    });
    const found = await discoverExternalParties({ publicKeyFingerprint: key.fingerprint, listParties, findParty });
    expect(found).toEqual({
      parties: [
        { partyId: `elsewhere::${key.fingerprint}`, partyHint: 'elsewhere', hostedHere: false },
        { partyId: `privy-0123::${key.fingerprint}`, partyHint: 'privy-0123', hostedHere: true },
        { partyId: `zed::${key.fingerprint}`, partyHint: 'zed', hostedHere: true },
      ],
      complete: true,
      hintsChecked: true,
    });
    expect(findParty).not.toHaveBeenCalled();
    expect(Object.isFrozen(found)).toBe(true);
    expect(Object.isFrozen(found.parties)).toBe(true);
    expect(Object.isFrozen(found.parties[0])).toBe(true);
  });

  it('looks up the hints the list does not show, once each, when the list is incomplete', async () => {
    const key = createKey();
    const { listParties, findParty } = store({ existing: [`wallet::${key.fingerprint}`, `old::${key.fingerprint}`] });
    listParties.mockResolvedValueOnce({ parties: [], complete: false });
    const found = await discoverExternalParties({
      publicKeyFingerprint: key.fingerprint,
      hints: ['old', 'wallet', 'wallet-2', 'wallet'],
      listParties,
      findParty,
    });
    expect(found).toEqual({
      parties: [
        { partyId: `old::${key.fingerprint}`, partyHint: 'old', hostedHere: true },
        { partyId: `wallet::${key.fingerprint}`, partyHint: 'wallet', hostedHere: true },
      ],
      complete: false,
      hintsChecked: true,
    });
    expect(findParty).toHaveBeenCalledTimes(3);
  });

  it('answers exact lookups only without a list, and an unhosted lookup as not hosted', async () => {
    const key = createKey();
    const { findParty } = store({ existing: [`a::${key.fingerprint}`], notHosted: [`b::${key.fingerprint}`] });
    await expect(
      discoverExternalParties({
        publicKeyFingerprint: key.fingerprint,
        hints: ['a', 'b', 'c'],
        findParty,
      })
    ).resolves.toEqual({
      parties: [
        { partyId: `a::${key.fingerprint}`, partyHint: 'a', hostedHere: true },
        { partyId: `b::${key.fingerprint}`, partyHint: 'b', hostedHere: false },
      ],
      complete: false,
      hintsChecked: true,
    });
    expect(findParty).toHaveBeenCalledTimes(3);
    // A lookup that leaves hostedHere out counts as hosted.
    findParty.mockResolvedValueOnce({ exists: true });
    await expect(
      discoverExternalParties({ publicKeyFingerprint: key.fingerprint, hints: ['c'], findParty })
    ).resolves.toMatchObject({ parties: [{ partyHint: 'c', hostedHere: true }] });
  });

  it('takes undefined for every optional field (types compiled with exactOptionalPropertyTypes)', async () => {
    const key = createKey();
    const options: { hints?: string[]; signal?: AbortSignal } = {};
    const hits = new Map<string, { hostedHere?: boolean }>([[`a::${key.fingerprint}`, {}]]);
    // A callback may declare its request's signal as `AbortSignal | undefined` too.
    const findParty = async (request: {
      readonly partyId: string;
      readonly signal?: AbortSignal | undefined;
    }): Promise<ExternalPartyLookupAnswer> => {
      expect(request.signal).toBeUndefined();
      const hit = hits.get(request.partyId);
      return Promise.resolve({ exists: hit !== undefined, hostedHere: hit?.hostedHere });
    };
    await expect(
      discoverExternalParties({
        publicKeyFingerprint: key.fingerprint,
        hints: options.hints,
        signal: options.signal,
        listParties: undefined,
        findParty: undefined,
      })
    ).resolves.toEqual({ parties: [], complete: false, hintsChecked: true });
    // hostedHere passed as undefined counts as hosted, like hostedHere left out.
    await expect(
      discoverExternalParties({ publicKeyFingerprint: key.fingerprint, hints: ['a'], signal: undefined, findParty })
    ).resolves.toMatchObject({ parties: [{ partyHint: 'a', hostedHere: true }] });
  });

  it('still looks up hints a complete (possibly cached) list does not show', async () => {
    const key = createKey();
    const { parties, listParties, findParty } = store();
    listParties.mockResolvedValueOnce({ parties: [], complete: true });
    parties.add(`wallet::${key.fingerprint}`);
    await expect(
      discoverExternalParties({ publicKeyFingerprint: key.fingerprint, hints: ['wallet'], listParties, findParty })
    ).resolves.toMatchObject({ parties: [{ partyId: `wallet::${key.fingerprint}` }], complete: true });
  });

  it('skips a failed lookup when the list is complete, and fails the call when it is not', async () => {
    const key = createKey();
    const { listParties, findParty } = store({ existing: [`nick::${key.fingerprint}`] });
    const down = new Error('lookup down');
    findParty.mockRejectedValue(down);
    await expect(
      discoverExternalParties({ publicKeyFingerprint: key.fingerprint, hints: ['wallet'], listParties, findParty })
    ).resolves.toMatchObject({ parties: [{ partyId: `nick::${key.fingerprint}` }], complete: true });

    listParties.mockResolvedValueOnce({ parties: [], complete: false });
    const error = await rejection(
      discoverExternalParties({ publicKeyFingerprint: key.fingerprint, hints: ['wallet'], listParties, findParty })
    );
    expect(isExternalPartyDiscoveryError(error, 'LOOKUP_FAILED')).toBe(true);
    expect((error as Error).cause).toBe(down);
    expect(error).toMatchObject({ partyId: `wallet::${key.fingerprint}` });
  });

  it("wraps a list failure, and refuses an unreadable answer even when a lookup's failure would be skipped", async () => {
    const key = createKey();
    const { listParties, findParty } = store();
    const unavailable = { status: 503 };
    listParties.mockRejectedValueOnce(unavailable);
    const listError = await rejection(discoverExternalParties({ publicKeyFingerprint: key.fingerprint, listParties }));
    expect(isExternalPartyDiscoveryError(listError, 'LIST_FAILED')).toBe(true);
    expect((listError as Error).cause).toBe(unavailable);

    for (const answer of [
      { parties: [{ partyId: 'x::y' }], complete: true },
      { parties: [{ partyId: 'a::b\n', hostedHere: true }], complete: true },
      { parties: [], complete: 'yes' },
      null,
    ]) {
      listParties.mockResolvedValueOnce(answer as never);
      expect(
        isExternalPartyDiscoveryError(
          await rejection(discoverExternalParties({ publicKeyFingerprint: key.fingerprint, listParties })),
          'INVALID_RESPONSE'
        )
      ).toBe(true);
    }

    // Thrown by the lookup (as node-sdk's directory does), even when a complete list would skip a failure.
    findParty.mockRejectedValueOnce(new ExternalPartyDiscoveryError('INVALID_RESPONSE', 'unreadable'));
    expect(
      isExternalPartyDiscoveryError(
        await rejection(
          discoverExternalParties({ publicKeyFingerprint: key.fingerprint, hints: ['a'], listParties, findParty })
        ),
        'INVALID_RESPONSE'
      )
    ).toBe(true);

    findParty.mockResolvedValueOnce({ exists: 'yes' } as never);
    const bad = await rejection(
      discoverExternalParties({ publicKeyFingerprint: key.fingerprint, hints: ['a'], listParties, findParty })
    );
    expect(isExternalPartyDiscoveryError(bad, 'INVALID_RESPONSE')).toBe(true);
    expect(bad).toMatchObject({ partyId: `a::${key.fingerprint}` });
  });

  it("passes a callback's own ExternalPartyDiscoveryError through only for ABORTED and INVALID_RESPONSE", async () => {
    const key = createKey();
    for (const [code, expected] of [
      ['ABORTED', 'ABORTED'],
      ['INVALID_RESPONSE', 'INVALID_RESPONSE'],
      ['LOOKUP_FAILED', 'LIST_FAILED'],
    ] as const) {
      const error = await rejection(
        discoverExternalParties({
          publicKeyFingerprint: key.fingerprint,
          listParties: () => Promise.reject(new ExternalPartyDiscoveryError(code, `thrown ${code}`)),
        })
      );
      expect(isExternalPartyDiscoveryError(error, expected)).toBe(true);
    }
    // Any other error, a CantonProtocolError included, is the callback's failure.
    const wrapped = await rejection(
      discoverExternalParties({
        publicKeyFingerprint: key.fingerprint,
        listParties: () => Promise.reject(new CantonProtocolError('UNSUPPORTED', 'thrown')),
      })
    );
    expect(isExternalPartyDiscoveryError(wrapped, 'LIST_FAILED')).toBe(true);
  });

  it('marks hints it cannot check: an incomplete list without findParty is hintsChecked: false', async () => {
    const key = createKey();
    const { listParties } = store({ existing: [`wallet::${key.fingerprint}`], complete: false });
    await expect(
      discoverExternalParties({ publicKeyFingerprint: key.fingerprint, hints: ['wallet-2'], listParties })
    ).resolves.toEqual({
      parties: [{ partyId: `wallet::${key.fingerprint}`, partyHint: 'wallet', hostedHere: true }],
      complete: false,
      hintsChecked: false,
    });
    await expect(
      discoverExternalParties({ publicKeyFingerprint: key.fingerprint, listParties })
    ).resolves.toMatchObject({ complete: false, hintsChecked: true });
    await expect(discoverExternalParties({ publicKeyFingerprint: key.fingerprint })).resolves.toEqual({
      parties: [],
      complete: false,
      hintsChecked: true,
    });
  });

  it("stops on the caller's signal, even when a callback ignores it, and never starts once aborted", async () => {
    const key = createKey();
    const { listParties, findParty } = store({ complete: false });
    listParties.mockImplementationOnce(never);
    const controller = new AbortController();
    const pending = discoverExternalParties({
      publicKeyFingerprint: key.fingerprint,
      signal: controller.signal,
      listParties,
      findParty,
    });
    expect(listParties.mock.calls[0]?.[0].signal).toBe(controller.signal);
    const reason = new Error('stop');
    controller.abort(reason);
    const listAbort = await rejection(pending);
    expect(isExternalPartyDiscoveryError(listAbort, 'ABORTED')).toBe(true);
    expect(listAbort).toMatchObject({ partyId: undefined });
    expect((listAbort as Error).cause).toBe(reason);

    findParty.mockImplementationOnce(never);
    const lookups = new AbortController();
    const looking = discoverExternalParties({
      publicKeyFingerprint: key.fingerprint,
      hints: ['wallet', 'other'],
      signal: lookups.signal,
      listParties,
      findParty,
    });
    await vi.waitFor(() => {
      expect(findParty).toHaveBeenCalled();
    });
    lookups.abort();
    const lookupAbort = await rejection(looking);
    expect(isExternalPartyDiscoveryError(lookupAbort, 'ABORTED')).toBe(true);
    expect(lookupAbort).toMatchObject({ partyId: `wallet::${key.fingerprint}` });
    expect(findParty).toHaveBeenCalledTimes(1);

    const aborted = new AbortController();
    aborted.abort();
    listParties.mockClear();
    findParty.mockClear();
    const early = await rejection(
      discoverExternalParties({
        publicKeyFingerprint: key.fingerprint,
        hints: ['wallet'],
        signal: aborted.signal,
        listParties,
        findParty,
      })
    );
    expect(isExternalPartyDiscoveryError(early, 'ABORTED')).toBe(true);
    expect(listParties).not.toHaveBeenCalled();
    expect(findParty).not.toHaveBeenCalled();
  });

  it('hears an abort that a callback raises while it starts', async () => {
    const key = createKey();
    const controller = new AbortController();
    const listParties = vi.fn((): Promise<ExternalPartyListAnswer> => {
      controller.abort();
      return never();
    });
    expect(
      isExternalPartyDiscoveryError(
        await rejection(
          discoverExternalParties({ publicKeyFingerprint: key.fingerprint, signal: controller.signal, listParties })
        ),
        'ABORTED'
      )
    ).toBe(true);
  });

  it('finds a party whose hint has surrounding spaces, listed or looked up (hints are never trimmed)', async () => {
    const key = createKey();
    const spaced = `  alice ::${key.fingerprint}`;
    expect(buildExternalPartyId('  alice ', key.fingerprint)).toBe(spaced);
    const listed = store({ existing: [spaced] });
    await expect(
      discoverExternalParties({ publicKeyFingerprint: key.fingerprint, listParties: listed.listParties })
    ).resolves.toMatchObject({
      parties: [{ partyId: spaced, partyHint: '  alice ', hostedHere: true }],
      complete: true,
    });
    const looked = store({ existing: [spaced], complete: false });
    await expect(
      discoverExternalParties({
        publicKeyFingerprint: key.fingerprint,
        hints: ['  alice '],
        listParties: () => Promise.resolve({ parties: [], complete: false }),
        findParty: looked.findParty,
      })
    ).resolves.toMatchObject({ parties: [{ partyId: spaced }], complete: false, hintsChecked: true });
  });

  it('refuses an invalid fingerprint or hints before calling anything', async () => {
    const key = createKey();
    const { listParties, findParty } = store();
    for (const input of [
      { publicKeyFingerprint: 'abc' },
      { publicKeyFingerprint: key.fingerprint.toUpperCase() },
      { publicKeyFingerprint: key.fingerprint, hints: ['a::b'] },
      { publicKeyFingerprint: key.fingerprint, hints: ['wallet:'] },
      { publicKeyFingerprint: key.fingerprint, hints: ['my/app'] },
      { publicKeyFingerprint: key.fingerprint, hints: ['a\n'] },
      { publicKeyFingerprint: key.fingerprint, hints: [''] },
      { publicKeyFingerprint: key.fingerprint, hints: ['x'.repeat(186)] },
      { publicKeyFingerprint: key.fingerprint, hints: 'a' as never },
      {
        publicKeyFingerprint: key.fingerprint,
        hints: Array.from({ length: MAX_EXTERNAL_PARTY_LOOKUP_HINTS + 1 }, (_, i) => `h${String(i)}`),
      },
    ]) {
      expect(
        isExternalPartyDiscoveryError(
          await rejection(discoverExternalParties({ ...input, listParties, findParty })),
          'INVALID_INPUT'
        )
      ).toBe(true);
    }
    expect(listParties).not.toHaveBeenCalled();
    expect(findParty).not.toHaveBeenCalled();
  });
});
