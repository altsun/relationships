'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { makeKey, token, tamper, oracle, audience, issuer, check } = require('../../../verification/clerk-auth/jwt-oracle.cjs');
const { readGraph, verify } = require('../../../verification/clerk-auth/check-dependencies.cjs');

// node:test isolates files in separate processes. Never load real credentials.
for (const name of Object.keys(process.env)) if (name.startsWith('CLERK_')) delete process.env[name];
process.env.NODE_ENV = 'test';
process.env.CLERK_TELEMETRY_DISABLED = '1';
const attempts = [];
globalThis.fetch = async () => { attempts.push('unexpected-fetch'); throw new Error('Offline: network forbidden'); };
const graph = readGraph();
verify(graph);
// Keep the routine behavior gate version-neutral; an evidence replay requires
// both independently supplied installed-version expectations or neither.
const expectedBackend = process.env.RELATIONSHIPS_EXPECT_CLERK_BACKEND;
const expectedAdapter = process.env.RELATIONSHIPS_EXPECT_CLERK_ADAPTER;
assert.equal(Boolean(expectedBackend), Boolean(expectedAdapter), 'supply both Clerk pins for an exact-version replay');
if (expectedBackend && expectedAdapter) {
  assert.equal(graph.backendInstalled, expectedBackend, 'unexpected Clerk Backend version');
  assert.equal(graph.adapterInstalled, expectedAdapter, 'unexpected Clerk adapter version');
}
const { verifyToken, createClerkClient } = require('@clerk/backend');

async function expectToken(jwt, options, expected, label) {
  // Public verifyToken resolves claims or throws. Do not catch assertion failures.
  const result = await Promise.resolve().then(() => verifyToken(jwt, options)).then(
    data => ({ accepted: true, data }), error => ({ accepted: false, error }));
  assert.equal(result.accepted, expected, `${graph.backendInstalled}: ${label}`);
  if (expected) assert.equal(result.data.sub, 'fixture_alice', label);
  else assert.ok(result.error instanceof Error, `${label}: explicit SDK rejection`);
  return result.accepted;
}

test('bounded cryptographic oracle and mutation controls', () => console.log(JSON.stringify(check())));

test('actual Clerk verifyToken: pinned key rotation, signature, expiry and audience', async () => {
  const [old, next, foreign] = ['old', 'new', 'foreign'].map(makeKey);
  const now = Math.floor(Date.now() / 1000);
  const validOld = token(old, { now });
  const validNew = token(next, { now });
  const invalidSignature = token(foreign, { now, header: { kid: old.kid } });
  const expired = token(old, { now, claims: { exp: now - 60 } });
  const future = token(old, { now, claims: { nbf: now + 60 } });
  const base = { issuer, audience, clockSkewInMs: 0 };
  async function run(jwt, keys, keyOption, expected, label) {
    assert.equal(oracle(jwt, keys, now), expected, `oracle: ${label}`);
    await expectToken(jwt, { ...base, jwtKey: keyOption }, expected, label);
  }
  await run(validOld, [old], old.pem, true, 'single old key');
  await run(validNew, [old], old.pem, false, 'new token before key added');
  await run(validNew, [next], next.pem, true, 'single new key');
  await run(validOld, [next], next.pem, false, 'retired old key');
  for (const [jwt, label] of [[invalidSignature, 'foreign signature with known kid'], [tamper(validOld), 'tampered payload'], [expired, 'expired'], [future, 'future nbf']]) {
    await run(jwt, [old], old.pem, false, label);
    await run(jwt, [old, next], [old.pem, next.pem], false, `multi-key ${label}`);
  }
  for (const keyOption of [[old.pem, next.pem], [next.pem, old.pem], `${old.pem},${next.pem}`, ['not-a-public-key', old.pem, next.pem]]) {
    await run(validOld, [old, next], keyOption, true, 'overlap accepts old');
    await run(validNew, [old, next], keyOption, true, 'overlap accepts new');
  }
  await run(validOld, [], ['not-a-public-key'], false, 'invalid keys only');

  // Exercise normal validity controls under a deliberately configured audience.
  // The application does not set this option; this is not an application policy.
  const cases = [
    ['string match', audience, true],
    ['array match', ['other', audience], true],
    ['string mismatch', 'other', false],
    ['array mismatch', ['other'], false],
    ['number', 7, false],
    ['object', { value: audience }, false],
    ['mixed array', [audience, 7], false],
  ];
  for (const [label, aud, expected] of cases) {
    const jwt = token(old, { now, claims: { aud } });
    assert.equal(oracle(jwt, [old], now), expected, `strict oracle: ${label}`);
    await expectToken(jwt, { ...base, jwtKey: old.pem }, expected, label);
  }
  assert.deepEqual(attempts, [], 'pinned-key verification must never attempt network');
});

test('Clerk compatibility: configured missing/falsy audience is not enforced', async () => {
  // These are observed SDK compatibility exceptions, not accepted security
  // policy. The app does not set audience or jwtKey; this test only prevents a
  // dependency update from changing the exception without an explicit review.
  const old = makeKey('compatibility_audience_key');
  const now = Math.floor(Date.now() / 1000);
  const base = { issuer, audience, clockSkewInMs: 0, jwtKey: old.pem };
  for (const [label, aud] of [
    ['missing', undefined], ['null', null], ['false', false],
    ['zero', 0], ['empty array', []], ['empty string', ''],
  ]) {
    const jwt = token(old, { now, claims: { aud } });
    assert.equal(oracle(jwt, [old], now), false, `strict oracle: ${label}`);
    await expectToken(jwt, base, true, `configured audience ${label}`);
    const { audience: _unused, ...withoutAudience } = base;
    await expectToken(jwt, withoutAudience, true, `no configured audience: ${label}`);
  }
  const wrongAudience = token(old, { now, claims: { aud: 'unrelated-audience' } });
  assert.equal(oracle(wrongAudience, [old], now), false, 'strict oracle: unrelated audience');
  const { audience: _unused, ...withoutAudience } = base;
  await expectToken(wrongAudience, { ...base, audience: 'another-audience' }, false, 'explicit mismatch');
  await expectToken(wrongAudience, withoutAudience, true, 'no configured audience: unrelated');
  assert.deepEqual(attempts, [], 'compatibility verification must never attempt network');
});


test('actual authenticateRequest with explicit synthetic audience (not production policy)', async () => {
  const old = makeKey('audience_key');
  const client = createClerkClient({
    secretKey: 'sk_test_fixture_only_not_a_credential',
    publishableKey: 'pk_test_' + Buffer.from('clerk.fixture.invalid$').toString('base64'),
    jwtKey: old.pem, audience, telemetry: { disabled: true },
  });
  for (const [label, aud, expected] of [
    ['matching', audience, true], ['wrong', 'other', false],
    ['mixed', [audience, 7], false], ['number', 7, false],
  ]) {
    const jwt = token(old, { claims: { aud } });
    const state = await client.authenticateRequest(new Request('https://app.fixture.invalid/api/probe', {
      headers: { Authorization: 'Bearer ' + jwt },
    }), { acceptsToken: 'session_token' });
    assert.equal(state.status, expected ? 'signed-in' : 'signed-out', label);
    if (expected) assert.equal(state.toAuth().userId, 'fixture_alice');
    else assert.notEqual(state.toAuth()?.isAuthenticated, true, label);
  }
  assert.deepEqual(attempts, [], 'explicit audience verification attempted network');
});
