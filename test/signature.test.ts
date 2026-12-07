import {
  createHash,
  createPrivateKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
  type KeyObject,
} from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decodeEd25519Signature,
  isCantonProtocolError,
  rawEd25519PublicKey,
  verifyCantonHashSignature,
  verifyEd25519Signature,
} from '../src/signature.js';
import { verifyEd25519, verifyEd25519WithoutWebCrypto } from '../src/verify.js';
import { encodeY, foreignBytes, fromHex, rejection, toBase64, toBase64Url } from './support.js';

interface Signer {
  readonly privateKey: KeyObject;
  readonly raw: Uint8Array;
  readonly der: Uint8Array;
}

const createSigner = (): Signer => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const der = Uint8Array.from(publicKey.export({ format: 'der', type: 'spki' }));
  return { privateKey, raw: der.slice(12), der };
};

/** A 34-byte Canton hash (a topology transaction's `multiHash`) of `seed`. */
const cantonHash = (seed: string): Uint8Array =>
  Uint8Array.from(Buffer.concat([Buffer.from('1220', 'hex'), createHash('sha256').update(seed).digest()]));
/** A 32-byte prepared-transaction hash of `seed`. */
const transactionHash = (seed: string): Uint8Array => Uint8Array.from(createHash('sha256').update(seed).digest());
const signWith = (signer: Signer, message: Uint8Array): Uint8Array =>
  Uint8Array.from(sign(null, message, signer.privateKey));
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');
const flip = (bytes: Uint8Array, index: number): Uint8Array => {
  const copy = Uint8Array.from(bytes);
  copy[index] = (copy[index] ?? 0) ^ 1;
  return copy;
};

// RFC 8032 section 7.1, Ed25519 TEST 1 to 3: secret key (seed), public key, message, signature.
const RFC8032 = [
  {
    seed: '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60',
    publicKey: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
    message: '',
    signature:
      'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
  },
  {
    seed: '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb',
    publicKey: '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
    message: '72',
    signature:
      '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
  },
  {
    seed: 'c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7',
    publicKey: 'fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025',
    message: 'af82',
    signature:
      '6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a',
  },
] as const;

/** The node:crypto private key of an RFC 8032 seed (PKCS#8 DER). */
const rfcPrivateKey = (seed: string): KeyObject =>
  createPrivateKey({
    key: Buffer.from(`302e020100300506032b657004220420${seed}`, 'hex'),
    format: 'der',
    type: 'pkcs8',
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('verifyEd25519 (the WebCrypto check)', () => {
  it('accepts the RFC 8032 test vectors and refuses them tampered', async () => {
    for (const vector of RFC8032) {
      const [publicKey, message, signature] = [
        fromHex(vector.publicKey),
        fromHex(vector.message),
        fromHex(vector.signature),
      ];
      await expect(verifyEd25519(publicKey, message, signature)).resolves.toBe(true);
      await expect(verifyEd25519(publicKey, Uint8Array.of(...message, 0), signature)).resolves.toBe(false);
      await expect(verifyEd25519(publicKey, message, flip(signature, 63))).resolves.toBe(false);
    }
  });

  it('goes through crypto.subtle when the platform has Ed25519 in it', async () => {
    const importKey = vi.spyOn(globalThis.crypto.subtle, 'importKey');
    const subtleVerify = vi.spyOn(globalThis.crypto.subtle, 'verify');
    try {
      const [vector] = RFC8032;
      const [publicKey, message, signature] = [
        fromHex(vector.publicKey),
        fromHex(vector.message),
        fromHex(vector.signature),
      ];
      await expect(verifyEd25519(publicKey, message, signature)).resolves.toBe(true);
      expect(importKey).toHaveBeenCalledTimes(1);
      expect(subtleVerify).toHaveBeenCalledTimes(1);
    } finally {
      importKey.mockRestore();
      subtleVerify.mockRestore();
    }
  });
});

// The order of the Ed25519 group, l = 2^252 + 27742317777372353535851937790883648493.
const GROUP_ORDER = 2n ** 252n + 27742317777372353535851937790883648493n;
/** `signature` with `l` added to its `S` (little-endian), the same signature in a non-canonical encoding. */
const withUnreducedS = (signature: Uint8Array): Uint8Array => {
  let s = 0n;
  for (let index = 63; index >= 32; index -= 1) s = (s << 8n) | BigInt(signature[index] ?? 0);
  s += GROUP_ORDER;
  const copy = Uint8Array.from(signature);
  for (let index = 32; index < 64; index += 1) {
    copy[index] = Number(s & 0xffn);
    s >>= 8n;
  }
  return copy;
};

describe('verifyEd25519WithoutWebCrypto (the @noble/curves check)', () => {
  it('accepts the RFC 8032 test vectors and refuses them tampered', () => {
    for (const vector of RFC8032) {
      const [publicKey, message, signature] = [
        fromHex(vector.publicKey),
        fromHex(vector.message),
        fromHex(vector.signature),
      ];
      expect(verifyEd25519WithoutWebCrypto(publicKey, message, signature)).toBe(true);
      expect(verifyEd25519WithoutWebCrypto(publicKey, Uint8Array.of(...message, 0), signature)).toBe(false);
      expect(verifyEd25519WithoutWebCrypto(publicKey, message, flip(signature, 0))).toBe(false);
      expect(verifyEd25519WithoutWebCrypto(publicKey, message, flip(signature, 63))).toBe(false);
    }
  });

  it('agrees with node:crypto on random messages, and on an S of the group order or more (refused, as RFC 8032)', () => {
    for (let index = 0; index < 32; index += 1) {
      const signer = createSigner();
      const message = Uint8Array.from(randomBytes(index * 7));
      const signature = signWith(signer, message);
      expect(verifyEd25519WithoutWebCrypto(signer.raw, message, signature)).toBe(true);
      expect(verifyEd25519WithoutWebCrypto(createSigner().raw, message, signature)).toBe(false);
      // S + l < 2^254 always fits the 32 bytes of S.
      const unreduced = withUnreducedS(signature);
      expect(verify(null, message, signer.privateKey, unreduced)).toBe(false);
      expect(verifyEd25519WithoutWebCrypto(signer.raw, message, unreduced)).toBe(false);
    }
  });
});

describe('verifyCantonHashSignature', () => {
  it('verifies an RFC 8032 key signing a Canton hash and a prepared-transaction hash', async () => {
    for (const vector of RFC8032) {
      const privateKey = rfcPrivateKey(vector.seed);
      // node:crypto reproduces the RFC's signature from its seed, so the key below is the RFC's key.
      expect(sign(null, fromHex(vector.message), privateKey).toString('hex')).toBe(vector.signature);
      for (const hash of [cantonHash(vector.seed), transactionHash(vector.seed)]) {
        const signature = Uint8Array.from(sign(null, hash, privateKey));
        await expect(
          verifyCantonHashSignature({ hash, signature, publicKey: fromHex(vector.publicKey) })
        ).resolves.toBe(true);
      }
    }
  });

  it('verifies real signatures over both hash kinds, in every encoding the inputs take', async () => {
    const signer = createSigner();
    for (const hash of [cantonHash('topology'), transactionHash('transaction')]) {
      const signature = signWith(signer, hash);
      const hashes = [hash, hex(hash), hex(hash).toUpperCase(), ` ${hex(hash)}\n`, toBase64(hash), toBase64Url(hash)];
      const signatures = [
        signature,
        hex(signature),
        hex(signature).toUpperCase(),
        toBase64(signature),
        toBase64Url(signature),
      ];
      const keys = [signer.raw, signer.der, toBase64(signer.raw), toBase64(signer.der), toBase64Url(signer.der)];
      for (const h of hashes) {
        for (const s of signatures) {
          await expect(verifyCantonHashSignature({ hash: h, signature: s, publicKey: signer.der })).resolves.toBe(true);
        }
      }
      for (const publicKey of keys) {
        await expect(verifyCantonHashSignature({ hash, signature, publicKey })).resolves.toBe(true);
      }
    }
  });

  it('accepts the hash, signature and key as Uint8Arrays from another realm (iframe, node:vm, jsdom)', async () => {
    const signer = createSigner();
    for (const hash of [cantonHash('topology'), transactionHash('transaction')]) {
      const signature = signWith(signer, hash);
      await expect(
        verifyCantonHashSignature({
          hash: foreignBytes(hash),
          signature: foreignBytes(signature),
          publicKey: foreignBytes(signer.raw),
        })
      ).resolves.toBe(true);
      await expect(
        verifyCantonHashSignature({
          hash: foreignBytes(hash),
          signature: foreignBytes(flip(signature, 0)),
          publicKey: foreignBytes(signer.der),
        })
      ).resolves.toBe(false);
    }
  });

  it('resolves false for a tampered hash or signature, another key or another hash', async () => {
    const signer = createSigner();
    const other = createSigner();
    for (const hash of [cantonHash('a'), transactionHash('a')]) {
      const signature = signWith(signer, hash);
      const verify = (input: { hash?: Uint8Array; signature?: Uint8Array; publicKey?: Uint8Array }): Promise<boolean> =>
        verifyCantonHashSignature({ hash, signature, publicKey: signer.raw, ...input });
      await expect(verify({})).resolves.toBe(true);
      for (const index of [hash.length - 1, hash.length === 34 ? 2 : 0]) {
        await expect(verify({ hash: flip(hash, index) })).resolves.toBe(false);
      }
      for (const index of [0, 31, 32, 63])
        await expect(verify({ signature: flip(signature, index) })).resolves.toBe(false);
      await expect(verify({ publicKey: other.raw })).resolves.toBe(false);
      await expect(verify({ signature: signWith(other, hash) })).resolves.toBe(false);
      await expect(verify({ signature: new Uint8Array(64) })).resolves.toBe(false);
    }
    // The same digest signed as a prepared-transaction hash does not verify as the Canton hash that wraps it.
    const digest = transactionHash('same');
    const wrapped = Uint8Array.of(0x12, 0x20, ...digest);
    await expect(
      verifyCantonHashSignature({ hash: wrapped, signature: signWith(signer, digest), publicKey: signer.raw })
    ).resolves.toBe(false);
  });

  it('rejects a malformed hash with INVALID_INPUT', async () => {
    const signer = createSigner();
    const signature = signWith(signer, transactionHash('x'));
    for (const hash of [
      '',
      'abc',
      'zz'.repeat(32),
      `0x${hex(transactionHash('x'))}`,
      hex(randomBytes(31)),
      hex(randomBytes(33)),
      `1221${'ab'.repeat(32)}`,
      `1320${'ab'.repeat(32)}`,
      toBase64(randomBytes(33)),
      toBase64(Uint8Array.of(0x12, 0x21, ...transactionHash('x'))),
      new Uint8Array(0),
      new Uint8Array(31),
      new Uint8Array(33),
      new Uint8Array(34),
      new Uint8Array(35),
      42 as unknown as string,
      null as unknown as string,
    ]) {
      const error = await rejection(verifyCantonHashSignature({ hash, signature, publicKey: signer.raw }));
      expect(isCantonProtocolError(error, 'INVALID_INPUT')).toBe(true);
    }
  });

  it('rejects a signature that is not 64 bytes with INVALID_INPUT', async () => {
    const signer = createSigner();
    const hash = cantonHash('x');
    const signature = signWith(signer, hash);
    for (const bad of [
      '',
      'not a signature!',
      hex(signature).slice(2),
      `${hex(signature)}00`,
      `0x${hex(signature).slice(2)}`,
      `0X${hex(signature)}`,
      toBase64(signature.slice(1)),
      toBase64(Uint8Array.of(...signature, 0)),
      signature.slice(1),
      Uint8Array.of(...signature, 0),
      undefined as unknown as string,
    ]) {
      const error = await rejection(verifyCantonHashSignature({ hash, signature: bad, publicKey: signer.raw }));
      expect(isCantonProtocolError(error, 'INVALID_INPUT')).toBe(true);
    }
  });

  it('rejects a malformed, non-canonical, off-curve or small-order key with INVALID_INPUT', async () => {
    const signer = createSigner();
    const hash = cantonHash('x');
    const signature = signWith(signer, hash);
    const identity = new Uint8Array(32);
    identity[0] = 1;
    for (const publicKey of [
      signer.raw.slice(1),
      Uint8Array.of(...signer.raw, 0),
      identity,
      fromHex('edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f'),
      // Off the curve (y = 2, 7, 8, 11): no private key signs for these, and they never resolve false.
      encodeY(2n),
      encodeY(7n, 1),
      encodeY(8n),
      encodeY(11n),
      'not base64!',
    ]) {
      const error = await rejection(verifyCantonHashSignature({ hash, signature, publicKey }));
      expect(isCantonProtocolError(error, 'INVALID_INPUT')).toBe(true);
    }
    for (const input of [null, undefined, 'x']) {
      const error = await rejection(
        verifyCantonHashSignature(input as unknown as Parameters<typeof verifyCantonHashSignature>[0])
      );
      expect(isCantonProtocolError(error, 'INVALID_INPUT')).toBe(true);
    }
  });

  it('verifies through @noble/curves without crypto.subtle or without Ed25519 in it, and still refuses bad signatures', async () => {
    const signer = createSigner();
    const hash = cantonHash('x');
    const input = { hash, signature: signWith(signer, hash), publicKey: signer.raw };
    const realSubtle = globalThis.crypto.subtle;
    const realImportKey = realSubtle.importKey.bind(realSubtle);
    const notSupported = Object.assign(new Error('Unrecognized algorithm name'), { name: 'NotSupportedError' });
    const polyfillError = new Error('Unsupported algorithm: Ed25519');
    const typeError = new TypeError('verify is not implemented');
    // Each stub that has a verify answers true: a tampered signature resolving false shows @noble/curves answered.
    const cases: Array<{ crypto: unknown }> = [
      { crypto: undefined },
      { crypto: {} },
      // A partial crypto.subtle: no importKey, or no verify.
      { crypto: { subtle: {} } },
      { crypto: { subtle: { importKey: realImportKey } } },
      { crypto: { subtle: { verify: () => Promise.resolve(true) } } },
      // importKey failing with anything but the spec's DataError: the key has already been validated.
      {
        crypto: { subtle: { importKey: () => Promise.reject(notSupported), verify: () => Promise.resolve(true) } },
      },
      {
        crypto: { subtle: { importKey: () => Promise.reject(polyfillError), verify: () => Promise.resolve(true) } },
      },
      // verify failing with anything but the spec's OperationError or DataError.
      {
        crypto: { subtle: { importKey: () => Promise.resolve({}), verify: () => Promise.reject(notSupported) } },
      },
      {
        crypto: { subtle: { importKey: () => Promise.resolve({}), verify: () => Promise.reject(typeError) } },
      },
      {
        crypto: { subtle: { importKey: () => Promise.resolve({}), verify: () => Promise.reject(polyfillError) } },
      },
    ];
    for (const { crypto } of cases) {
      vi.stubGlobal('crypto', crypto);
      await expect(verifyCantonHashSignature(input)).resolves.toBe(true);
      await expect(verifyCantonHashSignature({ ...input, signature: flip(input.signature, 5) })).resolves.toBe(false);
      await expect(verifyCantonHashSignature({ ...input, hash: cantonHash('y') })).resolves.toBe(false);
      await expect(verifyCantonHashSignature({ ...input, publicKey: createSigner().raw })).resolves.toBe(false);
    }
  });

  it("rejects a key WebCrypto refuses with a DataError as INVALID_INPUT, and resolves false on verify's spec errors", async () => {
    const signer = createSigner();
    const hash = cantonHash('x');
    const input = { hash, signature: signWith(signer, hash), publicKey: signer.raw };
    const dataError = Object.assign(new Error('Invalid key'), { name: 'DataError' });
    vi.stubGlobal('crypto', {
      subtle: { importKey: () => Promise.reject(dataError), verify: () => Promise.resolve(true) },
    });
    const error = await rejection(verifyCantonHashSignature(input));
    expect(isCantonProtocolError(error, 'INVALID_INPUT')).toBe(true);
    expect((error as Error).cause).toBe(dataError);
    for (const name of ['OperationError', 'DataError']) {
      const specError = Object.assign(new Error('bad signature'), { name });
      vi.stubGlobal('crypto', {
        subtle: { importKey: () => Promise.resolve({}), verify: () => Promise.reject(specError) },
      });
      await expect(verifyCantonHashSignature(input)).resolves.toBe(false);
    }
    // Only a boolean true verifies.
    vi.stubGlobal('crypto', { subtle: { importKey: () => Promise.resolve({}), verify: () => Promise.resolve(1) } });
    await expect(verifyCantonHashSignature(input)).resolves.toBe(false);
  });
});

describe('verifyEd25519Signature (any message)', () => {
  it('accepts the RFC 8032 vectors with the key raw or DER, as bytes, hex or base64, and refuses them tampered', async () => {
    for (const vector of RFC8032) {
      const message = fromHex(vector.message);
      const raw = fromHex(vector.publicKey);
      const der = Uint8Array.from([...fromHex('302a300506032b6570032100'), ...raw]);
      for (const publicKey of [raw, der, vector.publicKey, `0x${vector.publicKey}`, toBase64(raw), toBase64Url(der)]) {
        for (const signature of [vector.signature, fromHex(vector.signature), toBase64(fromHex(vector.signature))]) {
          await expect(verifyEd25519Signature({ message, signature, publicKey })).resolves.toBe(true);
        }
      }
      await expect(
        verifyEd25519Signature({ message: Uint8Array.of(...message, 0), signature: vector.signature, publicKey: raw })
      ).resolves.toBe(false);
      await expect(
        verifyEd25519Signature({ message, signature: flip(fromHex(vector.signature), 0), publicKey: raw })
      ).resolves.toBe(false);
    }
  });

  it('agrees with node:crypto on random messages of any length', async () => {
    for (let index = 0; index < 32; index += 1) {
      const signer = createSigner();
      const message = Uint8Array.from(randomBytes(index * 7));
      const signature = signWith(signer, message);
      await expect(verifyEd25519Signature({ message, signature, publicKey: signer.der })).resolves.toBe(true);
      await expect(verifyEd25519Signature({ message, signature, publicKey: createSigner().raw })).resolves.toBe(false);
    }
  });

  it('rejects a message that is not bytes, and a malformed signature or key, with INVALID_INPUT', async () => {
    const signer = createSigner();
    const message = Uint8Array.of(1, 2, 3);
    const signature = signWith(signer, message);
    for (const input of [
      { message: 'abc', signature, publicKey: signer.raw },
      { message: [1, 2, 3], signature, publicKey: signer.raw },
      { message, signature: signature.slice(1), publicKey: signer.raw },
      { message, signature, publicKey: signer.raw.slice(1) },
      null,
    ]) {
      const error = await rejection(verifyEd25519Signature(input as never));
      expect(isCantonProtocolError(error, 'INVALID_INPUT')).toBe(true);
    }
  });

  it('verifies the RFC 8032 vectors with crypto.subtle removed, and refuses them tampered', async () => {
    vi.stubGlobal('crypto', undefined);
    for (const vector of RFC8032) {
      const message = fromHex(vector.message);
      const input = { message, signature: vector.signature, publicKey: vector.publicKey };
      await expect(verifyEd25519Signature(input)).resolves.toBe(true);
      await expect(verifyEd25519Signature({ ...input, message: Uint8Array.of(...message, 0) })).resolves.toBe(false);
      await expect(verifyEd25519Signature({ ...input, signature: flip(fromHex(vector.signature), 40) })).resolves.toBe(
        false
      );
      await expect(
        verifyEd25519Signature({ ...input, signature: withUnreducedS(fromHex(vector.signature)) })
      ).resolves.toBe(false);
    }
    // Malformed input is still INVALID_INPUT, not false.
    const error = await rejection(
      verifyEd25519Signature({ message: Uint8Array.of(1), signature: 'ab', publicKey: RFC8032[0].publicKey })
    );
    expect(isCantonProtocolError(error, 'INVALID_INPUT')).toBe(true);
  });
});

describe('decodeEd25519Signature', () => {
  it('reads bytes, hex (optional 0x, either case) and base64 / base64url, trimmed', () => {
    const signature = Uint8Array.from(randomBytes(64));
    for (const value of [
      signature,
      foreignBytes(signature),
      hex(signature),
      hex(signature).toUpperCase(),
      `0x${hex(signature)}`,
      ` ${toBase64(signature)} `,
      toBase64Url(signature),
    ]) {
      expect(decodeEd25519Signature(value)).toEqual(signature);
    }
  });

  it('refuses another length or encoding with INVALID_INPUT', () => {
    for (const value of [
      '',
      hex(randomBytes(63)),
      `0x${hex(randomBytes(65))}`,
      toBase64(randomBytes(32)),
      new Uint8Array(65),
    ]) {
      expect(() => decodeEd25519Signature(value)).toThrow(expect.objectContaining({ code: 'INVALID_INPUT' }) as Error);
    }
  });
});

describe('rawEd25519PublicKey (./signature)', () => {
  it('is the ./party function, reading a DER key', () => {
    const signer = createSigner();
    expect(rawEd25519PublicKey(signer.der)).toEqual(signer.raw);
  });
});
