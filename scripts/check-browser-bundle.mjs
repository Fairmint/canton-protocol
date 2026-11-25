// Bundles each entry point in package.json `exports` on its own for platform=browser with esbuild, then runs the bundle
// in a bare V8 context that has the browser's atob, btoa and crypto (WebCrypto) but no Buffer, process, require or
// fetch, and checks real vectors there. Every entry point needs a smoke test below, so a new entry cannot ship unchecked.
import { Buffer } from 'node:buffer';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

const VECTOR_KEY = 'vQ2OhTLJuhrZHGfWq+kSeMxAuHXLeryGhpe5bZ8eFd4=';
const VECTOR_FINGERPRINT = '12206f95ba6241f1719995e10f6b41f45be472e379ec1b2b9bf74fdee3bfa8204cb5';

/** Party identity: a key's fingerprint, a party ID and discovery over a callback. */
const partySmoke = async (api) => {
  const fingerprint = api.fingerprintEd25519PublicKey(VECTOR_KEY);
  if (fingerprint !== VECTOR_FINGERPRINT) return `gave the fingerprint ${fingerprint}, expected ${VECTOR_FINGERPRINT}`;
  const listing = await api.discoverExternalParties({
    publicKeyFingerprint: fingerprint,
    listParties: async () => ({ parties: [{ partyId: `wallet::${fingerprint}`, hostedHere: true }], complete: true }),
  });
  if (listing.parties[0]?.partyId !== api.buildExternalPartyId('wallet', fingerprint)) return 'discovery failed';
  try {
    api.decodeCantonHash('nope');
    return 'decodeCantonHash accepted an invalid hash';
  } catch (error) {
    if (!api.isCantonProtocolError(error, 'INVALID_INPUT')) return 'an invalid hash did not throw CantonProtocolError';
  }
  return null;
};

// A signature made through node:crypto over a 34-byte Canton hash, checked through the bundle's WebCrypto path.
const signer = generateKeyPairSync('ed25519');
const SIGNED_HASH = Buffer.concat([Buffer.from('1220', 'hex'), createHash('sha256').update('smoke').digest()]);
const SIGNATURE = sign(null, SIGNED_HASH, signer.privateKey);
const SIGNER_KEY = signer.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

/** Signature checks: a real signature verifies, a tampered one does not, and no WebCrypto is a clear error. */
const signatureSmoke = async (api, load) => {
  const input = { hash: SIGNED_HASH.toString('hex'), signature: SIGNATURE.toString('base64'), publicKey: SIGNER_KEY };
  if ((await api.verifyCantonHashSignature(input)) !== true) return 'did not verify a real signature';
  const tampered = Buffer.from(SIGNATURE);
  tampered[0] ^= 1;
  if ((await api.verifyCantonHashSignature({ ...input, signature: tampered.toString('hex') })) !== false) {
    return 'verified a tampered signature';
  }
  try {
    await load({ atob, btoa }).verifyCantonHashSignature(input);
    return 'verified without WebCrypto';
  } catch (error) {
    if (!api.isCantonProtocolError(error, 'UNSUPPORTED')) return 'did not refuse with UNSUPPORTED without WebCrypto';
  }
  return null;
};

// A real Canton 3.7.2 generate-topology answer (proto v31) for the test party `alice` and its multi-hash, from the
// canton-network/wallet core/tx-visualizer fixtures (Apache-2.0, Digital Asset); see test/fixtures/topology-vectors.ts.
const TOPOLOGY_TRANSACTION =
  'CvABCAEQARrpAUrmAQpLYWxpY2U6OjEyMjA1YTUwZWI5YjlkNjRiYjMwYWM0MTI1YWZhMWFlZWE3YmNhZTUxNzkyYWMyZDE3NGE2MTMyY2VlYzkyOTBkMDYyEAEaWApScGFydGljaXBhbnQxOjoxMjIwZDQ0ZmMxYzNiYTBiNWJkZjdiOTU2ZWU3MWJjOTRlYmUyZDIzMjU4ZGMyNjhmZGYwODI0ZmJhZWZmMmM2MTQyNBACGAQiOwo3EAQaLDAqMAUGAytlcAMhAAObn3lI0ggq22FbOBYqSUQYSUCBWCi/vqhNrfJRHHIKKgMBBQQwARABEB8=';
const TOPOLOGY_MULTI_HASH = 'EiBuhfF+AOEyl1XK1niN4DCvOR1ll+kx8Mrs5+oNzVXSKQ==';
const TOPOLOGY_EXPECTED = {
  partyId: 'alice::12205a50eb9b9d64bb30ac4125afa1aeea7bcae51792ac2d174a6132ceec9290d062',
  publicKey: 'MCowBQYDK2VwAyEAA5ufeUjSCCrbYVs4FipJRBhJQIFYKL++qE2t8lEccgo=',
  threshold: 1,
  participants: [
    {
      participantUid: 'participant1::1220d44fc1c3ba0b5bdf7b956ee71bc94ebe2d23258dc268fdf0824fbaeff2c61424',
      permission: 'CONFIRMATION',
    },
  ],
  keyUsages: ['NAMESPACE', 'PROTOCOL', 'PROOF_OF_OWNERSHIP'],
};

/** Topology: the participant's own multi-hash of a real onboarding topology is reproduced, and a changed one refused. */
const topologySmoke = async (api) => {
  const expectedHash = Buffer.from(TOPOLOGY_MULTI_HASH, 'base64').toString('hex');
  const input = { transactions: [TOPOLOGY_TRANSACTION], multiHash: TOPOLOGY_MULTI_HASH, expected: TOPOLOGY_EXPECTED };
  const verified = api.verifyPartyOnboardingTopology(input);
  if (verified.multiHash !== expectedHash || verified.protoVersion !== 31) return 'did not verify the alice v31 vector';
  if (api.computeTopologyMultiHash([TOPOLOGY_TRANSACTION]) !== expectedHash) return 'gave another multi-hash';
  try {
    api.verifyPartyOnboardingTopology({ ...input, expected: { ...TOPOLOGY_EXPECTED, threshold: 2 } });
    return 'accepted a topology that differs from the expectation';
  } catch (error) {
    if (!api.isCantonProtocolError(error, 'UNEXPECTED') || error.field !== 'threshold') {
      return 'did not refuse a different threshold with UNEXPECTED';
    }
  }
  return null;
};

const rootSmoke = async (api, load) =>
  (await partySmoke(api, load)) ?? (await signatureSmoke(api, load)) ?? topologySmoke(api, load);

const SMOKE = { '.': rootSmoke, './party': partySmoke, './signature': signatureSmoke, './topology': topologySmoke };

const root = new URL('..', import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const entries = Object.entries(pkg.exports).filter(([subpath]) => subpath !== './package.json');
const failures = [];
for (const [subpath, target] of entries) {
  const smoke = SMOKE[subpath];
  if (smoke === undefined) {
    failures.push(`${subpath} has no smoke test in scripts/check-browser-bundle.mjs`);
    continue;
  }
  const result = await build({
    absWorkingDir: root,
    entryPoints: [target.default],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    globalName: 'CantonProtocol',
    target: ['es2022'],
    minify: true,
    write: false,
    logLevel: 'silent',
  });
  if (result.errors.length > 0 || result.warnings.length > 0) {
    failures.push(`${subpath}: ${JSON.stringify([...result.errors, ...result.warnings])}`);
    continue;
  }
  const code = result.outputFiles[0].text;
  const load = (globals) => {
    const context = { ...globals };
    runInNewContext(`${code};globalThis.CantonProtocol = CantonProtocol;`, context);
    return context.CantonProtocol;
  };
  const problem = await smoke(load({ atob, btoa, crypto: globalThis.crypto }), load);
  if (problem !== null) {
    failures.push(`${subpath} ${problem} in the browser context`);
    continue;
  }
  console.log(
    `check:bundle: ${subpath} bundles for the browser (${(code.length / 1024).toFixed(1)} KiB minified) and runs`
  );
}

if (failures.length > 0) {
  console.error(failures.map((failure) => `check:bundle: ${failure}`).join('\n'));
  process.exit(1);
}
