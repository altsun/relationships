'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeKey, token, tamper, oracle, issuer, origin } = require('../../../verification/clerk-auth/jwt-oracle.cjs');

for (const name of Object.keys(process.env)) if (name.startsWith('CLERK_')) delete process.env[name];
process.env.NODE_ENV = 'test';
process.env.CLERK_SECRET_KEY = 'sk_test_fixture_only_not_a_credential';
process.env.CLERK_PUBLISHABLE_KEY = 'pk_test_' + Buffer.from('clerk.fixture.invalid$').toString('base64');
process.env.CLERK_TELEMETRY_DISABLED = '1';
const [old, next, foreign] = ['rotation_old', 'rotation_new', 'rotation_foreign'].map(makeKey);
let served = [old.jwk];
let reads = 0;
const unexpected = [];
// Only exact JWKS URL and GET are handled; no call delegates to real fetch.
// Acceptance also requires OS-level egress isolation (see evidence document).
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  const method = init?.method || (input instanceof Request ? input.method : 'GET');
  if (url.origin === 'https://api.clerk.com' && url.pathname === '/v1/jwks' && !url.search && method.toUpperCase() === 'GET') {
    reads++;
    return Response.json({ keys: served });
  }
  unexpected.push(`${method} ${url.origin}${url.pathname}`);
  throw new Error('Offline fixture: unexpected network attempt');
};
const { Hono } = require('hono');
const { getAuth } = require('@clerk/hono');
const { clerkMiddleware, requireAuth } = require('../src/middleware/auth.ts');

test('actual middleware: concurrent JWKS rotation, fail-closed rejection, handshake and singleton', async () => {
  const clients = [];
  function app() {
    const a = new Hono();
    a.onError((_err, c) => c.json({ error: 'Authentication failed' }, 500));
    a.use('*', clerkMiddleware());
    a.get('/', c => c.json({ ok: true }));
    a.use('/api/*', requireAuth);
    a.get('/api/probe', c => {
      clients.push(c.get('clerk'));
      assert.equal(typeof c.get('clerkAuth'), 'function');
      return c.json({ userId: getAuth(c).userId });
    });
    return a;
  }
  const apps = [app(), app()];
  const now = Math.floor(Date.now() / 1000);
  const oldToken = token(old, { now });
  const newToken = token(next, { now, claims: { sub: 'fixture_bob' } });
  const expired = token(next, { now, claims: { exp: now - 60 } });
  const req = (a, jwt, headers = {}) => a.request(`${origin}/api/probe`, {
    headers: { ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}), ...headers },
  });
  async function allow(a, jwt, keys, user) {
    assert.equal(oracle(jwt, keys, now), true);
    const res = await req(a, jwt);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { userId: user });
  }
  async function deny(a, jwt, keys) {
    if (jwt) assert.equal(oracle(jwt, keys, now), false);
    const before = clients.length;
    const res = await req(a, jwt);
    assert.equal(res.status, 401);
    assert.equal(clients.length, before, 'rejected request reached protected route');
  }
  await allow(apps[0], oldToken, [old], 'fixture_alice');
  await allow(apps[1], oldToken, [old], 'fixture_alice');
  assert.equal(reads, 1, 'warm singleton/cache must not refetch');
  served = [old.jwk, next.jwk];
  await Promise.all(apps.map(a => allow(a, newToken, [old, next], 'fixture_bob')));
  assert.equal(reads, 2, 'concurrent new-kid misses must coalesce');
  await allow(apps[0], oldToken, [old, next], 'fixture_alice');
  await deny(apps[0], tamper(newToken), [old, next]);
  await deny(apps[1], token(foreign, { now, header: { kid: next.kid } }), [old, next]);
  await deny(apps[1], expired, [old, next]);
  await deny(apps[0], undefined, [old, next]);
  assert.equal(reads, 2, 'known-kid invalid tokens must not trigger extra JWKS reads');
  // Key removal is not instantaneous: an existing cache hit may still trust old.
  served = [next.jwk];
  // Force an unknown-kid miss to observe the new authoritative key set.
  await deny(apps[0], token(foreign, { now }), [next]);
  assert.equal(reads, 3);
  await deny(apps[1], oldToken, [next]);
  assert.equal(reads, 4, 'retired kid absent after refetch');
  await allow(apps[0], newToken, [next], 'fixture_bob');
  assert.equal(reads, 4, 'new key remains cached');
  const beforeHandshake = clients.length;
  // Real SDK error -> navigation-eligible handshake, no redirect following.
  const handshake = await req(apps[0], expired, { Accept: 'text/html', 'Sec-Fetch-Dest': 'document' });
  assert.equal(handshake.status, 307);
  const location = new URL(handshake.headers.get('location'));
  assert.equal(location.origin, issuer);
  assert.equal(location.pathname, '/v1/client/handshake');
  assert.equal(location.searchParams.get('redirect_url'), `${origin}/api/probe`);
  assert.equal(handshake.headers.get('cache-control'), 'no-store');
  assert.equal(clients.length, beforeHandshake, 'handshake reached protected route');
  assert.equal((await apps[0].request(`${origin}/`)).status, 200);
  assert.equal(clients.length, 6);
  assert.ok(clients.every(client => client === clients[0]), 'default module-level singleton changed');
  assert.equal(reads, 4);
  assert.deepEqual(unexpected, []);
});
