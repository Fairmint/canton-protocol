import { describe, expect, it } from 'vitest';
import {
  buildExternalPartyId,
  DEFAULT_PARTY_HINT,
  MAX_NEW_PARTY_HINT_LENGTH,
  suggestPartyHint,
  validateNewPartyHint,
} from '../src/party.js';
import { createKey } from './support.js';

describe('suggestPartyHint', () => {
  it("is short and readable, from the app's base name, a fallback, or wallet", () => {
    expect(DEFAULT_PARTY_HINT).toBe('wallet');
    expect(suggestPartyHint()).toBe('wallet');
    expect(suggestPartyHint({ base: "Nick O'Brien" })).toBe('nick-o-brien');
    expect(suggestPartyHint({ base: 'nick.s+test' })).toBe('nick-s-test');
    expect(suggestPartyHint({ base: 'José' })).toBe('jose');
    expect(suggestPartyHint({ base: 'Crème Brûlée ﬁ' })).toBe('creme-brulee-fi');
    expect(suggestPartyHint({ base: '  ***  ' })).toBe('wallet');
    expect(suggestPartyHint({ base: '  ***  ', fallback: 'account' })).toBe('account');
    expect(suggestPartyHint({ base: '---', fallback: 'Fällback!' })).toBe('fallback');
    expect(suggestPartyHint({ fallback: 'My/App' })).toBe('my-app');
    expect(suggestPartyHint({ fallback: '' })).toBe('wallet');
    expect(suggestPartyHint({ fallback: 'x'.repeat(41) })).toBe('x'.repeat(24));
    expect(suggestPartyHint({ base: 'a-very-long-display-name-indeed' })).toBe('a-very-long-display-name');
    expect(suggestPartyHint({ base: `${'a'.repeat(23)}-b` })).toBe('a'.repeat(23));
    expect(suggestPartyHint({ base: 42 as unknown as string })).toBe('wallet');
  });

  it('appends -2, -3, ... to avoid the hints already taken', () => {
    expect(suggestPartyHint({ taken: ['wallet'] })).toBe('wallet-2');
    expect(suggestPartyHint({ taken: new Set(['wallet']) })).toBe('wallet-2');
    expect(suggestPartyHint({ base: 'nick', taken: ['nick', 'nick-2', 'wallet'] })).toBe('nick-3');
  });

  it('always gives a hint validateNewPartyHint and buildExternalPartyId accept', () => {
    const { fingerprint } = createKey();
    for (const options of [
      {},
      { base: 'Nick' },
      { fallback: 'my/app' },
      { fallback: 'x'.repeat(41) },
      { base: '***' },
    ]) {
      const hint = suggestPartyHint(options);
      expect(validateNewPartyHint(hint)).toBeNull();
      expect(buildExternalPartyId(hint, fingerprint)).toBe(`${hint}::${fingerprint}`);
    }
  });

  it('stays fast on a long run of separators', () => {
    const started = Date.now();
    expect(suggestPartyHint({ base: `a${'-'.repeat(100_000)}!` })).toBe('a');
    expect(suggestPartyHint({ base: '-'.repeat(100_000) })).toBe('wallet');
    expect(suggestPartyHint({ base: 'x'.repeat(2_000) })).toBe('x'.repeat(24));
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe('validateNewPartyHint', () => {
  it('accepts a short new hint and says why it refuses one', () => {
    expect(validateNewPartyHint(' wallet_2-b ')).toBeNull();
    expect(validateNewPartyHint('   ')).toBe('empty');
    expect(validateNewPartyHint(42 as unknown as string)).toBe('empty');
    expect(validateNewPartyHint('a'.repeat(MAX_NEW_PARTY_HINT_LENGTH))).toBeNull();
    expect(validateNewPartyHint('a'.repeat(MAX_NEW_PARTY_HINT_LENGTH + 1))).toBe('too-long');
    for (const hint of ['-wallet', 'a::b', 'wal let', 'wal:let', 'é'])
      expect(validateNewPartyHint(hint)).toBe('charset');
    expect(validateNewPartyHint('  wallet  ', ['wallet'])).toBe('taken');
    expect(validateNewPartyHint('wallet', new Set(['wallet']))).toBe('taken');
    expect(validateNewPartyHint('Wallet_2', ['wallet_2'])).toBeNull();
  });
});
