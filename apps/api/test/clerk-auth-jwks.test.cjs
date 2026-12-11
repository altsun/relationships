const { test } = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync, sign } = require("node:crypto");

// Isolated node:test process. All SDK network calls are intercepted before
// importing Clerk; no live credentials, persistent keys, or network I/O.
const issuer = "https://clerk.fixture.invalid";
process.env.NODE_ENV = "test";
process.env.CLERK_SECRET_KEY = "sk_test_fixture_only_not_a_credential";
process.env.CLERK_PUBLISHABLE_KEY = "pk_test_" + Buffer.from("clerk.fixture.invalid$").toString("base64");
process.env.CLERK_TELEMETRY_DISABLED = "1";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const kid = "relationships_fixture_key";
const jwk = { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" };
let jwksReads = 0;
const unexpected = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, _init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.pathname.endsWith("/jwks")) {
    jwksReads++;
    return Response.json({ keys: [jwk] });
  }
  unexpected.push(url.pathname);
  throw new Error("Unexpected network request in offline Clerk test");
};

const { Hono } = require("hono");
const { getAuth } = require("@clerk/hono");
const { clerkMiddleware, requireAuth } = require("../src/middleware/auth.ts");

function fixtureToken(userId) {
  const now = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  // Clerk Backend 3.33.0 classifies the signed JWT header before verification.
  const data = encode({ alg: "RS256", typ: "JWT", cat: "cl_B7d4PD111AAA", kid }) + "." + encode({
    iss: issuer, sub: userId, sid: "sess_fixture", iat: now, nbf: now - 5, exp: now + 60,
  });
  return data + "." + sign("RSA-SHA256", Buffer.from(data), privateKey).toString("base64url");
}

test("real SDK verifies synthetic sessions, reuses the default singleton and caches JWKS", async (t) => {
  t.after(() => { globalThis.fetch = originalFetch; });
  const clients = [];
  function createApp() {
    const app = new Hono();
    app.use("*", clerkMiddleware());
    app.use("/api/*", requireAuth);
    app.get("/api/probe", c => {
      clients.push(c.get("clerk"));
      return c.json({ userId: getAuth(c).userId });
    });
    return app;
  }
  const apps = [createApp(), createApp()];
  for (const [index, user] of ["fixture_alice", "fixture_bob", "fixture_alice"].entries()) {
    const response = await apps[index % 2].request("https://app.fixture.invalid/api/probe", {
      headers: { Authorization: "Bearer " + fixtureToken(user) },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { userId: user });
  }
  assert.equal(clients.length, 3);
  assert.ok(clients.every(client => client === clients[0]));
  assert.equal(jwksReads, 1, "warm sequential requests should share one JWKS read");
  const response = await apps[0].request("https://app.fixture.invalid/api/probe", {
    headers: { Authorization: "Bearer not-a-valid-fixture-token" },
  });
  assert.equal(response.status, 401);
  assert.equal(clients.length, 3);
  assert.deepEqual(unexpected, []);
});
