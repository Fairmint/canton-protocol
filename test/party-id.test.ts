import { describe, expect, it } from 'vitest';
import {
  assertPartyHint,
  assertPartyMatchesPublicKey,
  buildExternalPartyId,
  isCantonProtocolError,
  isPartyHint,
  MAX_PARTY_HINT_LENGTH,
  MAX_PARTY_ID_LENGTH,
  parsePartyId,
  readPartyNamespace,
} from '../src/party.js';
import { createKey, PRIVY_VECTOR, thrown } from './support.js';

describe('party IDs', () => {
  it('builds hint::fingerprint from the hint as given, never trimmed', () => {
    const { fingerprint } = createKey();
    expect(buildExternalPartyId('privy-test', PRIVY_VECTOR.fingerprint)).toBe(
      `privy-test::${PRIVY_VECTOR.fingerprint}`
    );
    // No trimming anywhere: a hint keeps its spaces, as isPartyHint and Canton read it.
    expect(buildExternalPartyId('  alice ', fingerprint)).toBe(`  alice ::${fingerprint}`);
    expect(buildExternalPartyId('Acme Treasury', fingerprint)).toBe(`Acme Treasury::${fingerprint}`);
    expect(buildExternalPartyId(':wallet', fingerprint)).toBe(`:wallet::${fingerprint}`);
    expect(buildExternalPartyId('my app:1_x-y', fingerprint)).toBe(`my app:1_x-y::${fingerprint}`);
    expect(buildExternalPartyId('a'.repeat(185), fingerprint)).toHaveLength(MAX_PARTY_ID_LENGTH);
  });

  it('refuses a bad hint or fingerprint as INVALID_INPUT, saying why', () => {
    const { fingerprint } = createKey();
    for (const [hint, fp, message] of [
      ['', fingerprint, /partyHint is required/],
      [undefined, fingerprint, /partyHint is required/],
      ['a\n', fingerprint, /ASCII letters/],
      ['a::b', fingerprint, /"::"/],
      ['wallet:', fingerprint, /end with ":"/],
      ['my/app', fingerprint, /ASCII letters/],
      ['wallet💰', fingerprint, /ASCII letters/],
      ['café', fingerprint, /ASCII letters/],
      ['a.b', fingerprint, /ASCII letters/],
      ['a'.repeat(186), fingerprint, /too long: at most 185 characters/],
      ['alice', fingerprint.toUpperCase(), /fingerprint must be a Canton hash/],
      ['alice', fingerprint.slice(0, -1), /fingerprint must be a Canton hash/],
      ['alice', `1221${fingerprint.slice(4)}`, /fingerprint must be a Canton hash/],
      ['alice', '', /fingerprint must be a Canton hash/],
    ] as const) {
      const error = thrown(() => buildExternalPartyId(hint as never, fp));
      expect(isCantonProtocolError(error, 'INVALID_INPUT')).toBe(true);
      expect((error as Error).message).toMatch(message);
      if (fp === fingerprint) {
        // assertPartyHint refuses the same hints, with the same message.
        const hintError = thrown(() => {
          assertPartyHint(hint as never);
        });
        expect(isCantonProtocolError(hintError, 'INVALID_INPUT')).toBe(true);
        expect((hintError as Error).message).toBe((error as Error).message);
      }
    }
  });

  it('assertPartyHint accepts exactly what isPartyHint accepts', () => {
    for (const hint of [
      'wallet',
      'a:b',
      ':a',
      'with space',
      ' a ',
      'a'.repeat(185),
      '',
      'a::b',
      'a:',
      'é',
      'a'.repeat(186),
    ]) {
      const accepted = (() => {
        try {
          assertPartyHint(hint);
          return true;
        } catch {
          return false;
        }
      })();
      expect(accepted).toBe(isPartyHint(hint));
    }
  });

  it('parses a Daml-LF Party with exactly one ::, and nothing else', () => {
    const { fingerprint } = createKey();
    expect(parsePartyId(`alice::${fingerprint}`)).toEqual({ partyHint: 'alice', namespace: fingerprint });
    expect(parsePartyId('a b::c')).toEqual({ partyHint: 'a b', namespace: 'c' });
    expect(readPartyNamespace(`alice::${fingerprint}`)).toBe(fingerprint);
    for (const invalid of [
      'alice',
      '::x',
      'x::',
      'a::b::c',
      'a:b',
      '',
      'a/b::c',
      'é::c',
      'a::b\n',
      `${'a'.repeat(254)}::b`,
      42,
      null,
      undefined,
    ]) {
      expect(parsePartyId(invalid)).toBeNull();
      expect(readPartyNamespace(invalid)).toBeNull();
    }
  });

  it('isPartyHint: 1 to 185 Daml-LF Party characters, no ::, no trailing :, not trimmed', () => {
    expect(MAX_PARTY_HINT_LENGTH).toBe(185);
    for (const hint of ['wallet', 'a:b', ':a', 'with space', 'under_score-dash', ' a ', 'a'.repeat(185)])
      expect(isPartyHint(hint)).toBe(true);
    for (const hint of ['', 'a::b', 'a:', 'é', 'a/b', 'a.b', 'a'.repeat(186), 42, undefined])
      expect(isPartyHint(hint)).toBe(false);
  });

  it('checks a party ID against its key', () => {
    const partyId = `privy-test::${PRIVY_VECTOR.fingerprint}`;
    expect(() => {
      assertPartyMatchesPublicKey(partyId, PRIVY_VECTOR.rawBase64);
    }).not.toThrow();
    expect(() => {
      assertPartyMatchesPublicKey(partyId, PRIVY_VECTOR.derBase64);
    }).not.toThrow();
    expect(() => {
      assertPartyMatchesPublicKey(`privy-test::1220${'00'.repeat(32)}`, PRIVY_VECTOR.rawBase64);
    }).toThrow(/namespace is not the public key's fingerprint/);
    expect(() => {
      assertPartyMatchesPublicKey(partyId, createKey().rawBase64);
    }).toThrow(/namespace is not/);
    expect(() => {
      assertPartyMatchesPublicKey('no-separator', PRIVY_VECTOR.rawBase64);
    }).toThrow(/must be a party ID/);
    const error = thrown(() => {
      assertPartyMatchesPublicKey(partyId, 'x');
    });
    expect(isCantonProtocolError(error, 'INVALID_INPUT')).toBe(true);
  });
});
