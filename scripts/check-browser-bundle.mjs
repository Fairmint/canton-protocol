// Bundles each build (ESM and CJS) for platform=browser with esbuild, then runs the bundle in a bare V8 context that
// has the browser's atob and btoa but no Buffer, process, require or fetch, and checks a real vector there.
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

const VECTOR_KEY = 'vQ2OhTLJuhrZHGfWq+kSeMxAuHXLeryGhpe5bZ8eFd4=';
const VECTOR_FINGERPRINT = '12206f95ba6241f1719995e10f6b41f45be472e379ec1b2b9bf74fdee3bfa8204cb5';

const root = new URL('..', import.meta.url).pathname;
for (const entry of ['dist/esm/index.js', 'dist/cjs/index.js']) {
  const result = await build({
    absWorkingDir: root,
    entryPoints: [entry],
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
    console.error(`check:bundle: ${entry}`, result.errors, result.warnings);
    process.exit(1);
  }
  const code = result.outputFiles[0].text;
  const context = { atob, btoa };
  runInNewContext(`${code};globalThis.CantonProtocol = CantonProtocol;`, context);
  const api = context.CantonProtocol;
  const fingerprint = api.fingerprintEd25519PublicKey(VECTOR_KEY);
  if (fingerprint !== VECTOR_FINGERPRINT) {
    console.error(`check:bundle: ${entry} gave ${fingerprint} in the browser context, expected ${VECTOR_FINGERPRINT}`);
    process.exit(1);
  }
  const listing = await api.discoverExternalParties({
    publicKeyFingerprint: fingerprint,
    listParties: async () => ({ parties: [{ partyId: `wallet::${fingerprint}`, hostedHere: true }], complete: true }),
  });
  if (listing.parties[0]?.partyId !== api.buildExternalPartyId('wallet', fingerprint)) {
    console.error(`check:bundle: ${entry} discovery failed in the browser context`);
    process.exit(1);
  }
  console.log(
    `check:bundle: ${entry} bundles for the browser (${(code.length / 1024).toFixed(1)} KiB minified) and runs`
  );
}
