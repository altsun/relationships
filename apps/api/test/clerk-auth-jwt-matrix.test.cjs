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
// Future dependency PRs must preserve the current behavior, not match a stale
// version literal. Historical comparison runs can require exact installed pins.
if (process.env.RELATIONSHIPS_EXPECT_CLERK_BACKEND) assert.equal(graph.backendInstalled, process.env.RELATIONSHIPS_EXPECT_CLERK_BACKEND);
if (process.env.RELATIONSHIPS_EXPECT_CLERK_ADAPTER) assert.equal(graph.adapterInstalled, process.env.RELATIONSHIPS_EXPECT_CLERK_ADAPTER);
const modern = graph.backendInstalled !== '3.37.0';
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
    if (modern) await run(jwt, [old, next], [old.pem, next.pem], false, `multi-key ${label}`);
  }
  if (modern) {
    for (const keyOption of [[old.pem, next.pem], [next.pem, old.pem], `${old.pem},${next.pem}`, ['not-a-public-key', old.pem, next.pem]]) {
      await run(validOld, [old, next], keyOption, true, 'overlap accepts old');
      await run(validNew, [old, next], keyOption, true, 'overlap accepts new');
    }
    await run(validOld, [], ['not-a-public-key'], false, 'invalid keys only');
  } else {
    // The documented legacy contract is that multi-key rotation does not work.
    // Record both observed outcomes rather than assuming every PEM encoding fails.
    for (const [name, jwtKey] of [['array', [old.pem, next.pem]], ['comma', `${old.pem},${next.pem}`]]) {
      const outcomes = [];
      for (const jwt of [validOld, validNew]) {
        outcomes.push(await Promise.resolve().then(() => verifyToken(jwt, { ...base, jwtKey })).then(() => true, () => false));
      }
      assert.ok(!outcomes.every(Boolean), `legacy unexpectedly supports ${name} rotation`);
      console.log(JSON.stringify({ backend: graph.backendInstalled, legacyRotation: name, outcomes }));
    }
  }
  // Literal, independent case expectations based on the tagged source and a strict oracle.
  // Missing/falsy/empty aud are compatibility observations, not a security guarantee.
  const cases = [
    ['string match', audience, true, true, true],
    ['array match', ['other', audience], true, true, true],
    ['string mismatch', 'other', false, false, false],
    ['array mismatch', ['other'], false, false, false],
    ['number', 7, false, true, false],
    ['object', { value: audience }, false, true, false],
    ['mixed array', [audience, 7], false, true, false],
    ['missing', undefined, false, true, true],
    ['null', null, false, true, true],
    ['empty array', [], false, true, true],
    ['false', false, false, true, true],
    ['zero', 0, false, true, true],
    ['empty string', '', false, true, true],
  ];
  for (const [label, aud, strict, before, after] of cases) {
    const jwt = token(old, { now, claims: { aud } });
    assert.equal(oracle(jwt, [old], now), strict, `strict oracle: ${label}`);
    await expectToken(jwt, { ...base, jwtKey: old.pem }, modern ? after : before, label);
    // Actual production middleware omits audience. Do not silently impose a new policy.
    const { audience: _unused, ...withoutAudience } = base;
    await expectToken(jwt, { ...withoutAudience, jwtKey: old.pem }, true, `no configured audience: ${label}`);
  }
  assert.deepEqual(attempts, [], 'pinned-key verification must never attempt network');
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
    ['mixed', [audience, 7], !modern], ['number', 7, !modern],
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
