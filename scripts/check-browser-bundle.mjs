// Bundles each entry point in package.json `exports` on its own, from the ESM and the CommonJS build, for platform=browser with esbuild, then runs the bundle
// in a bare V8 context that has the browser's atob, btoa and crypto (WebCrypto) but no Buffer, process, require or
// fetch, and checks real vectors there. ./transaction also gets TextEncoder and TextDecoder (browser globals its
// protobuf runtime uses); no other entry may need them. Every entry point needs a smoke test below, so a new entry
// cannot ship unchecked.
import { Buffer } from 'node:buffer';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TextDecoder, TextEncoder } from 'node:util';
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

/**
 * Signature checks: a real signature verifies and a tampered one does not, through WebCrypto and, in a context without
 * `crypto` (React Native), through the bundled @noble/curves Ed25519.
 */
const signatureSmoke = async (api, load) => {
  const input = { hash: SIGNED_HASH.toString('hex'), signature: SIGNATURE.toString('base64'), publicKey: SIGNER_KEY };
  if ((await api.verifyCantonHashSignature(input)) !== true) return 'did not verify a real signature';
  const tampered = Buffer.from(SIGNATURE);
  tampered[0] ^= 1;
  if ((await api.verifyCantonHashSignature({ ...input, signature: tampered.toString('hex') })) !== false) {
    return 'verified a tampered signature';
  }
  const withoutWebCrypto = load({ atob, btoa });
  if ((await withoutWebCrypto.verifyCantonHashSignature(input)) !== true) {
    return 'did not verify a real signature without WebCrypto';
  }
  if ((await withoutWebCrypto.verifyCantonHashSignature({ ...input, signature: tampered.toString('hex') })) !== false) {
    return 'verified a tampered signature without WebCrypto';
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

/**
 * Topology: the participant's own multi-hash of a real onboarding topology is reproduced, its party and participant
 * decoded, and a changed one refused.
 */
const topologySmoke = async (api) => {
  const expectedHash = Buffer.from(TOPOLOGY_MULTI_HASH, 'base64').toString('hex');
  const input = { transactions: [TOPOLOGY_TRANSACTION], multiHash: TOPOLOGY_MULTI_HASH, expected: TOPOLOGY_EXPECTED };
  const verified = api.verifyPartyOnboardingTopology(input);
  if (verified.multiHash !== expectedHash) return 'did not verify the alice v31 vector';
  if (api.computeTopologyMultiHash([TOPOLOGY_TRANSACTION]) !== expectedHash) return 'gave another multi-hash';
  const decoded = api.decodePartyToParticipantTransaction(TOPOLOGY_TRANSACTION);
  if (
    decoded.party !== TOPOLOGY_EXPECTED.partyId ||
    decoded.participants[0]?.participantUid !== TOPOLOGY_EXPECTED.participants[0].participantUid
  ) {
    return 'decoded another party or participant from the alice v31 vector';
  }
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

// A real participant's prepared transaction (Canton 3.5.10, hashing scheme V3) and its hash, from the
// canton-network/wallet core/tx-hashing vectors (Apache-2.0, Digital Asset); see test/fixtures/prepared-transactions.ts.
const PREPARED_TRANSACTION =
  'CsoKCgMyLjESATAasAQKATHCPqkECqYECgMyLjESQjAwYjE0Njk2NGFmYTBiZjQ1NTI5MGUyYjZkNjFkNmVkMjE2ZTBlNmMyYzI5YTM4NTI0YmNkNTQ3MWZiYjIwYzZiZBoMaGFzaC12ZWN0b3JzIlYKQDdhYzA2NTBlZjRkMzg2YTQyYmNiYzdmZTEyOWY0MTgwNmRhYTA0MDYzZmYwOTcwYTVhM2NkZDZmNGY4MjllNjgSC0hhc2hWZWN0b3JzGgVQbGFpbirAAXK9AQpWCkA3YWMwNjUwZWY0ZDM4NmE0MmJjYmM3ZmUxMjlmNDE4MDZkYWEwNDA2M2ZmMDk3MGE1YTNjZGQ2ZjRmODI5ZTY4EgtIYXNoVmVjdG9ycxoFUGxhaW4SYwoFb3duZXISWjpYaGFzaC12ZWN0b3JzLW93bmVyOjoxMjIwZWQzYjIxNzQ1NGJiNmRmNzE1MzlkODExOWQ2NzkyMTBlZjUyOGNhOGQzNjcxMTc3OWViMDlkNWQ3MzM3YjA5NTJYaGFzaC12ZWN0b3JzLW93bmVyOjoxMjIwZWQzYjIxNzQ1NGJiNmRmNzE1MzlkODExOWQ2NzkyMTBlZjUyOGNhOGQzNjcxMTc3OWViMDlkNWQ3MzM3YjA5NTpYaGFzaC12ZWN0b3JzLW93bmVyOjoxMjIwZWQzYjIxNzQ1NGJiNmRmNzE1MzlkODExOWQ2NzkyMTBlZjUyOGNhOGQzNjcxMTc3OWViMDlkNWQ3MzM3YjA5NRrCBQoBMMI+uwUauAUKAzIuMRKKATAwNjVkNDhmN2Q2Y2VkYTcyMTcyYmJmY2IxMDRmMjI4NWI2ODg3YWYzZmEwYjJlM2ZiNDRjYjM5YTVlYWU4NDQwM2NhMTIxMjIwNjk1MDBlZjgzM2Y5NGVkYmU4NzBkZGYzZTU3OGY3Y2Y3Y2E1MWMzZGRkZWQxNWZhZDE0NzZmMTA5ZmIzZWI2MhoMaGFzaC12ZWN0b3JzIlYKQDdhYzA2NTBlZjRkMzg2YTQyYmNiYzdmZTEyOWY0MTgwNmRhYTA0MDYzZmYwOTcwYTVhM2NkZDZmNGY4MjllNjgSC0hhc2hWZWN0b3JzGgVQbGFpbipYaGFzaC12ZWN0b3JzLW93bmVyOjoxMjIwZWQzYjIxNzQ1NGJiNmRmNzE1MzlkODExOWQ2NzkyMTBlZjUyOGNhOGQzNjcxMTc3OWViMDlkNWQ3MzM3YjA5NTJYaGFzaC12ZWN0b3JzLW93bmVyOjoxMjIwZWQzYjIxNzQ1NGJiNmRmNzE1MzlkODExOWQ2NzkyMTBlZjUyOGNhOGQzNjcxMTc3OWViMDlkNWQ3MzM3YjA5NTpYaGFzaC12ZWN0b3JzLW93bmVyOjoxMjIwZWQzYjIxNzQ1NGJiNmRmNzE1MzlkODExOWQ2NzkyMTBlZjUyOGNhOGQzNjcxMTc3OWViMDlkNWQ3MzM3YjA5NUoHUmVwbGFjZVJccloKWApAN2FjMDY1MGVmNGQzODZhNDJiY2JjN2ZlMTI5ZjQxODA2ZGFhMDQwNjNmZjA5NzBhNWEzY2RkNmY0ZjgyOWU2OBILSGFzaFZlY3RvcnMaB1JlcGxhY2VYAWIBMWpESkIwMGIxNDY5NjRhZmEwYmY0NTUyOTBlMmI2ZDYxZDZlZDIxNmUwZTZjMmMyOWEzODUyNGJjZDU0NzFmYmIyMGM2YmQiIhIg3OTMGmqcivKFFPDoyjTsCMKNr/PiTCaJfBu/GB5J08oiJAgBEiDf2HxFMGlReLx84A9IQRTgu3B2r6ygqcA4C4Plgh/sRRKvChKAAQpYaGFzaC12ZWN0b3JzLW93bmVyOjoxMjIwZWQzYjIxNzQ1NGJiNmRmNzE1MzlkODExOWQ2NzkyMTBlZjUyOGNhOGQzNjcxMTc3OWViMDlkNWQ3MzM3YjA5NRIkZDA2Yzk2ZGUtYzIyMS00MzdmLWI0NzgtMDkwOWMxN2IyMGE1GlJ3YWxsZXQ6OjEyMjBlN2IyM2VhNTJlYjVjNjcyZmIwYjFjZGJjOTE2OTIyZmZlZDNkZDc2NzZjMjIzYTYwNTY2NDMxNWUyZDQzZWRkOjozNS0wKiRiZjVkMzViZC00ZTkzLTQ4NDEtOGE4Mi1iZmRlYzMxODdlYmUw0MjtjPrTlwM6pggK7wQKAzIuMRKKATAwNjVkNDhmN2Q2Y2VkYTcyMTcyYmJmY2IxMDRmMjI4NWI2ODg3YWYzZmEwYjJlM2ZiNDRjYjM5YTVlYWU4NDQwM2NhMTIxMjIwNjk1MDBlZjgzM2Y5NGVkYmU4NzBkZGYzZTU3OGY3Y2Y3Y2E1MWMzZGRkZWQxNWZhZDE0NzZmMTA5ZmIzZWI2MhoMaGFzaC12ZWN0b3JzIlYKQDdhYzA2NTBlZjRkMzg2YTQyYmNiYzdmZTEyOWY0MTgwNmRhYTA0MDYzZmYwOTcwYTVhM2NkZDZmNGY4MjllNjgSC0hhc2hWZWN0b3JzGgVQbGFpbirAAXK9AQpWCkA3YWMwNjUwZWY0ZDM4NmE0MmJjYmM3ZmUxMjlmNDE4MDZkYWEwNDA2M2ZmMDk3MGE1YTNjZGQ2ZjRmODI5ZTY4EgtIYXNoVmVjdG9ycxoFUGxhaW4SYwoFb3duZXISWjpYaGFzaC12ZWN0b3JzLW93bmVyOjoxMjIwZWQzYjIxNzQ1NGJiNmRmNzE1MzlkODExOWQ2NzkyMTBlZjUyOGNhOGQzNjcxMTc3OWViMDlkNWQ3MzM3YjA5NTJYaGFzaC12ZWN0b3JzLW93bmVyOjoxMjIwZWQzYjIxNzQ1NGJiNmRmNzE1MzlkODExOWQ2NzkyMTBlZjUyOGNhOGQzNjcxMTc3OWViMDlkNWQ3MzM3YjA5NTpYaGFzaC12ZWN0b3JzLW93bmVyOjoxMjIwZWQzYjIxNzQ1NGJiNmRmNzE1MzlkODExOWQ2NzkyMTBlZjUyOGNhOGQzNjcxMTc3OWViMDlkNWQ3MzM3YjA5NcA+28HZjPrTlwPSPqYDCgMyLjESngMKRQBl1I99bO2nIXK7/LEE8ihbaIevP6Cy4/tEyzml6uhEA8oSEiBpUA74M/lO2+hw3fPlePfPfKUcPd3tFfrRR28Qn7PrYhIMaGFzaC12ZWN0b3JzGlYKQDdhYzA2NTBlZjRkMzg2YTQyYmNiYzdmZTEyOWY0MTgwNmRhYTA0MDYzZmYwOTcwYTVhM2NkZDZmNGY4MjllNjgSC0hhc2hWZWN0b3JzGgVQbGFpbiJgal4KXApaOlhoYXNoLXZlY3RvcnMtb3duZXI6OjEyMjBlZDNiMjE3NDU0YmI2ZGY3MTUzOWQ4MTE5ZDY3OTIxMGVmNTI4Y2E4ZDM2NzExNzc5ZWIwOWQ1ZDczMzdiMDk1KlhoYXNoLXZlY3RvcnMtb3duZXI6OjEyMjBlZDNiMjE3NDU0YmI2ZGY3MTUzOWQ4MTE5ZDY3OTIxMGVmNTI4Y2E4ZDM2NzExNzc5ZWIwOWQ1ZDczMzdiMDk1OdtglqGfXgYAQioKJgokCAESIKH2b+06pq8POlFXfHJ4RlvwS8HvUtQrwpKKNkDHjjNFEB4=';
const PREPARED_HASH = 'baa221cba0f89c45233b534a97ad2a55c33ac89f9600f94b054666d2570ff26a';
const PREPARED_SUBJECT = {
  actAs: ['hash-vectors-owner::1220ed3b217454bb6df71539d8119d679210ef528ca8d36711779eb09d5d7337b095'],
  commandId: 'd06c96de-c221-437f-b478-0909c17b20a5',
  synchronizerId: 'wallet::1220e7b23ea52eb5c672fb0b1cdbc916922ffed3dd7676c223a605664315e2d43edd',
};

/**
 * Prepared transactions: a real participant's hash is reproduced, a changed one refused, no WebCrypto is clear, and the
 * transaction decodes (its exercise root and the create it replaces).
 */
const transactionSmoke = async (api, load) => {
  const input = {
    preparedTransaction: PREPARED_TRANSACTION,
    hashingScheme: 'HASHING_SCHEME_VERSION_V3',
    hash: PREPARED_HASH,
    expected: PREPARED_SUBJECT,
  };
  const verified = await api.verifyPreparedTransaction(input);
  if (verified.hash !== PREPARED_HASH || verified.metadata.commandId !== PREPARED_SUBJECT.commandId) {
    return 'did not verify the V3 vector';
  }
  try {
    await api.verifyPreparedTransaction({ ...input, hash: PREPARED_HASH.replace(/^b/, 'c') });
    return 'accepted another hash';
  } catch (error) {
    if (!api.isCantonProtocolError(error, 'HASH_MISMATCH')) return 'did not refuse another hash with HASH_MISMATCH';
  }
  try {
    await load({ atob, btoa, TextEncoder, TextDecoder }).verifyPreparedTransaction(input);
    return 'hashed without WebCrypto';
  } catch (error) {
    if (!api.isCantonProtocolError(error, 'UNSUPPORTED')) return 'did not refuse with UNSUPPORTED without WebCrypto';
  }
  const decoded = api.decodePreparedTransaction(PREPARED_TRANSACTION);
  const [root] = decoded.roots;
  if (
    root?.kind !== 'exercise' ||
    root.choice !== 'Replace' ||
    decoded.metadata.commandId !== PREPARED_SUBJECT.commandId
  ) {
    return 'did not decode the V3 vector';
  }
  return null;
};

// A contract ID from DA's tx-hashing vectors (a Canton 3.5.10 participant's, Apache-2.0); see test/fixtures/da-tx-hashing.
const CONTRACT_ID = '00555f97a27e7e238f82cc1a6fe665790be493c14539693cea4031dcf272e3de80';

/** Daml-LF values: a real contract ID, a ledger string, a numeric round trip and a template ID. */
const damlSmoke = async (api) => {
  if (!api.isContractId(CONTRACT_ID) || api.isContractId(CONTRACT_ID.toUpperCase())) return 'contract ID check failed';
  if (!api.isLedgerString('cmd-1') || api.isLedgerString('')) return 'ledger string check failed';
  const numeric = api.parseNumeric('1.5');
  if (numeric?.units !== 15_000_000_000n || api.formatNumeric(numeric.units) !== '1.5000000000') {
    return 'numeric round trip failed';
  }
  if (api.parseTemplateId('#splice-amulet:Splice.Amulet:Amulet')?.moduleName !== 'Splice.Amulet') {
    return 'template ID parse failed';
  }
  return null;
};

// Generated token-standard fixtures (DA wallet-sdk 1.7.0 and node-sdk 0.0.301 builders); see test/fixtures/token-standard.
const TOKEN_FIXTURES = ['da-wallet-sdk-1.7.0.json', 'node-sdk-0.0.301.json'].flatMap(
  (name) =>
    JSON.parse(readFileSync(new URL(`../test/fixtures/token-standard/${name}`, import.meta.url), 'utf8')).fixtures
);

/** Token commands: every generated fixture reads as its action (or null), and a CNTN command builds back to its bytes. */
const tokenStandardSmoke = async (api) => {
  for (const fixture of TOKEN_FIXTURES) {
    if ((api.parseCantonTokenCommand(fixture.commands[0])?.action ?? null) !== fixture.action) {
      return `${fixture.id} did not read as ${fixture.action}`;
    }
  }
  const cancel = TOKEN_FIXTURES.find((fixture) => fixture.action === 'burn.cancel').commands[0];
  const built = api.buildCntnRegistryCommand({ type: 'burn.cancel', contractId: cancel.ExerciseCommand.contractId });
  if (JSON.stringify(built.commands[0]) !== JSON.stringify(cancel)) return 'burn cancel did not build back';
  return null;
};

const rootSmoke = async (api, load) =>
  (await damlSmoke(api)) ??
  (await partySmoke(api, load)) ??
  (await signatureSmoke(api, load)) ??
  topologySmoke(api, load);

const SMOKE = {
  '.': rootSmoke,
  './daml': damlSmoke,
  './party': partySmoke,
  './signature': signatureSmoke,
  './token-standard': tokenStandardSmoke,
  './topology': topologySmoke,
  './transaction': transactionSmoke,
};
/** Browser globals an entry point needs beyond atob, btoa and crypto. */
const EXTRA_GLOBALS = { './transaction': { TextEncoder, TextDecoder } };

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
  // Both builds: a bundler serves the CommonJS one to code that `require()`s the package.
  for (const [format, file] of [
    ['ESM', target.import.default],
    ['CommonJS', target.require.default],
  ]) {
    const result = await build({
      absWorkingDir: root,
      entryPoints: [file],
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
      failures.push(`${subpath} (${format}): ${JSON.stringify([...result.errors, ...result.warnings])}`);
      continue;
    }
    const code = result.outputFiles[0].text;
    const load = (globals) => {
      const context = { ...globals };
      runInNewContext(`${code};globalThis.CantonProtocol = CantonProtocol;`, context);
      return context.CantonProtocol;
    };
    const problem = await smoke(load({ atob, btoa, crypto: globalThis.crypto, ...EXTRA_GLOBALS[subpath] }), load);
    if (problem !== null) {
      failures.push(`${subpath} (${format}) ${problem} in the browser context`);
      continue;
    }
    console.log(
      `check:bundle: ${subpath} (${format}) bundles for the browser (${(code.length / 1024).toFixed(1)} KiB minified) and runs`
    );
  }
}

if (failures.length > 0) {
  console.error(failures.map((failure) => `check:bundle: ${failure}`).join('\n'));
  process.exit(1);
}
