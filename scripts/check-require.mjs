// CommonJS consumers must not depend on Node's require(esm): a host can run Node with it turned off, and then a
// `require()` of an ES module fails with ERR_REQUIRE_ESM before the consumer's own code runs (canton-node-sdk 0.0.301
// took the ta-service DevNet API down that way, 30 November 2026). So this runs every entry point's `require()` in a
// child Node (this script again, as the probe) with require(esm) turned off: each must load, its whole graph with no ES
// module anywhere under it, and work on real vectors. The probe first proves the switch took effect, by requiring an
// ESM file and expecting ERR_REQUIRE_ESM.
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = new URL('..', import.meta.url).pathname;
const PROBE = 'probe';
// The published vector the browser bundle check uses: a raw Ed25519 key and its Canton fingerprint (SHA-256, the part
// of @noble/hashes the CommonJS build inlines).
const VECTOR_KEY = 'vQ2OhTLJuhrZHGfWq+kSeMxAuHXLeryGhpe5bZ8eFd4=';
const VECTOR_FINGERPRINT = '12206f95ba6241f1719995e10f6b41f45be472e379ec1b2b9bf74fdee3bfa8204cb5';
// node-sdk 0.0.301's burn cancel, from test/fixtures/token-standard/node-sdk-0.0.301.json (generated, fake IDs).
const TOKEN_STANDARD_COMMAND = {
  ExerciseCommand: {
    templateId: '#utility-registry-app-v0:Utility.Registry.App.V0.Model.Burn:BurnRequest',
    contractId: '00b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0',
    choice: 'BurnRequest_Cancel',
    choiceArgument: { extraArgs: null },
  },
};

if (process.argv[2] === PROBE) {
  await probe(process.argv[3], process.argv.slice(4));
} else {
  check();
}

function check() {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const specifiers = Object.keys(pkg.exports)
    .filter((subpath) => subpath !== './package.json')
    .map((subpath) => (subpath === '.' ? pkg.name : `${pkg.name}/${subpath.slice(2)}`));
  // `--no-require-module` from Node 23; Node 20.19 and 22 only know the experimental spelling.
  const flag = ['--no-require-module', '--no-experimental-require-module'].find((name) =>
    process.allowedNodeEnvironmentFlags.has(name)
  );
  if (flag === undefined) {
    console.error(`check:require: Node ${process.version} has no switch to turn require(esm) off`);
    process.exit(1);
  }
  const child = spawnSync(
    process.execPath,
    [flag, fileURLToPath(import.meta.url), PROBE, `${root}dist/index.js`, ...specifiers],
    { cwd: root, encoding: 'utf8' }
  );
  if (child.status !== 0) {
    process.stderr.write(child.stderr);
    console.error(`check:require: failed with require(esm) off (node ${flag})`);
    process.exit(1);
  }
  console.log(
    `check:require: ${specifiers.join(', ')} load and work through require() with require(esm) off (${flag})`
  );
}

async function probe(esmFile, specifiers) {
  // The CommonJS loader, as a CommonJS consumer's `require` (resolved from the package root: a self-reference).
  const require = createRequire(`${root}package.json`);
  const failures = [];
  try {
    require(esmFile);
    failures.push(`require(${esmFile}) loaded an ES module: require(esm) is not turned off`);
  } catch (error) {
    if (error.code !== 'ERR_REQUIRE_ESM')
      failures.push(`require(${esmFile}) failed with ${error.code}, not ERR_REQUIRE_ESM`);
  }

  const apis = {};
  for (const specifier of specifiers) {
    try {
      apis[specifier] = require(specifier);
    } catch (error) {
      failures.push(`require('${specifier}') failed: ${error.code ?? ''} ${error.message.split('\n')[0]}`);
    }
  }
  const rootApi = apis['@fairmint/canton-protocol'];
  const daml = apis['@fairmint/canton-protocol/daml'];
  const party = apis['@fairmint/canton-protocol/party'];
  const signature = apis['@fairmint/canton-protocol/signature'];
  const tokenStandard = apis['@fairmint/canton-protocol/token-standard'];
  const topology = apis['@fairmint/canton-protocol/topology'];
  const transaction = apis['@fairmint/canton-protocol/transaction'];

  if (party !== undefined) {
    const fingerprint = party.fingerprintEd25519PublicKey(VECTOR_KEY);
    if (fingerprint !== VECTOR_FINGERPRINT) failures.push(`./party gave the fingerprint ${fingerprint}`);
  }
  if (signature !== undefined) {
    const signer = generateKeyPairSync('ed25519');
    const hash = Buffer.concat([Buffer.from('1220', 'hex'), createHash('sha256').update('require').digest()]);
    const input = {
      hash: hash.toString('hex'),
      signature: sign(null, hash, signer.privateKey).toString('base64'),
      publicKey: signer.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    };
    if ((await signature.verifyCantonHashSignature(input)) !== true)
      failures.push('./signature rejected a real signature');
    // Without WebCrypto (React Native): the @noble/curves Ed25519 the CommonJS build inlines.
    const crypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    try {
      if ((await signature.verifyCantonHashSignature(input)) !== true)
        failures.push('./signature rejected a real signature without WebCrypto');
      const tampered = { ...input, hash: createHash('sha256').update('other').digest('hex') };
      if ((await signature.verifyCantonHashSignature(tampered)) !== false)
        failures.push('./signature verified another hash without WebCrypto');
    } finally {
      // Node without its global WebCrypto (--no-experimental-global-webcrypto) has no descriptor to put back.
      if (crypto === undefined) delete globalThis.crypto;
      else Object.defineProperty(globalThis, 'crypto', crypto);
    }
  }
  if (daml !== undefined && daml.formatNumeric(15n, 1) !== '1.5') failures.push('./daml did not format a numeric');
  if (
    tokenStandard !== undefined &&
    tokenStandard.parseCantonTokenCommand(TOKEN_STANDARD_COMMAND)?.action !== 'burn.cancel'
  )
    failures.push('./token-standard did not read a burn cancel');
  if (topology !== undefined && typeof topology.computeTopologyMultiHash !== 'function')
    failures.push('./topology has no computeTopologyMultiHash');
  if (topology !== undefined && typeof topology.decodePartyToParticipantTransaction !== 'function')
    failures.push('./topology has no decodePartyToParticipantTransaction');
  if (transaction !== undefined && typeof transaction.verifyPreparedTransaction !== 'function')
    failures.push('./transaction has no verifyPreparedTransaction');
  if (transaction !== undefined && typeof transaction.decodePreparedTransaction !== 'function')
    failures.push('./transaction has no decodePreparedTransaction');
  if (rootApi !== undefined) {
    try {
      rootApi.decodeCantonHash('nope');
      failures.push('the root accepted an invalid hash');
    } catch (error) {
      if (!(error instanceof rootApi.CantonProtocolError) || !party?.isCantonProtocolError(error, 'INVALID_INPUT'))
        failures.push('an invalid hash did not throw the shared CantonProtocolError');
    }
  }

  if (failures.length > 0) {
    console.error(failures.map((failure) => `check:require: ${failure}`).join('\n'));
    process.exit(1);
  }
}
