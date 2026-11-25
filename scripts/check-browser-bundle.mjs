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

const rootSmoke = async (api, load) => (await partySmoke(api, load)) ?? signatureSmoke(api, load);

const SMOKE = { '.': rootSmoke, './party': partySmoke, './signature': signatureSmoke };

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
