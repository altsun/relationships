const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Hono } = require("hono");
const { getAuth } = require("@clerk/hono");
const { clerkMiddleware, requireAuth } = require("../src/middleware/auth.ts");

function session(userId, overrides = {}) {
  return { tokenType: "session_token", isAuthenticated: Boolean(userId), userId, ...overrides };
}

function state(auth, options = {}) {
  return {
    status: auth?.isAuthenticated ? "signed-in" : "signed-out",
    headers: new Headers(),
    toAuth: () => auth,
    ...options,
  };
}

function setup(states) {
  let routeCalls = 0;
  const calls = [];
  const clients = [];
  const client = {
    async authenticateRequest(request, options) {
      assert.equal(options.acceptsToken, "session_token");
      calls.push(request);
      assert.ok(states.length, "Unexpected SDK call");
      const next = states.shift();
      if (next instanceof Error) throw next;
      return next;
    },
  };
  const app = new Hono();
  app.onError((_error, c) => c.json({ error: "Authentication failed" }, 500));
  app.use("*", clerkMiddleware(client));
  app.get("/", c => c.json({ ok: true }));
  app.use("/api/*", requireAuth);
  app.get("/api/probe", c => {
    routeCalls++;
    clients.push(c.get("clerk"));
    assert.equal(typeof c.get("clerkAuth"), "function");
    const auth = getAuth(c);
    return c.json({ userId: auth.userId });
  });
  return { app, client, calls, clients, routeCalls: () => routeCalls };
}

test("actual getAuth accepts the callable context and keeps identities request-local", async () => {
  const { app, client, calls, clients, routeCalls } = setup([
    state(session("fixture_alice")), state(session("fixture_bob")), state(session(null)),
  ]);
  for (const expected of ["fixture_alice", "fixture_bob"]) {
    const response = await app.request("/api/probe");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { userId: expected });
  }
  const response = await app.request("/api/probe");
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "Unauthorized" });
  assert.equal(calls.length, 3);
  assert.equal(routeCalls(), 2);
  assert.deepEqual(clients, [client, client]);
});

test("unauthenticated, pending and non-session results never reach protected handlers", async () => {
  const { app, routeCalls } = setup([
    state(session(null)),
    state(session("fixture_pending", { isAuthenticated: false, sessionStatus: "pending" })),
    state(session("fixture_pending", { isAuthenticated: true, sessionStatus: "pending" })),
    state(session("fixture_machine", { tokenType: "api_key" })),
    state(session("fixture_machine", { tokenType: "oauth_token" })),
    state(session("fixture_machine", { tokenType: "m2m_token" })),
    state(session("", { isAuthenticated: true })),
    state(session(null, { isAuthenticated: true })),
    new Error("synthetic backend failure"),
    state(null),
    state(session("fixture_user"), { status: "unexpected" }),
  ]);
  for (const expected of [401, 401, 401, 401, 401, 401, 401, 401, 500, 500, 500]) {
    const response = await app.request("/api/probe");
    assert.equal(response.status, expected);
  }
  assert.equal(routeCalls(), 0);
});

test("handshake short-circuits with 307 and forwards headers, malformed handshake fails closed", async () => {
  const noAuth = () => assert.fail("Handshake must not resolve auth");
  const { app, routeCalls } = setup([
    state(null, { status: "handshake", headers: new Headers({
      location: "https://fixture.invalid/handshake", "x-clerk-auth-status": "handshake",
      "set-cookie": "fixture=1; Path=/; HttpOnly",
    }), toAuth: noAuth }),
    state(null, { status: "handshake", toAuth: noAuth }),
    state(null, { status: "handshake", headers: undefined, toAuth: noAuth }),
  ]);
  const redirect = await app.request("/api/probe");
  assert.equal(redirect.status, 307);
  assert.equal(redirect.headers.get("location"), "https://fixture.invalid/handshake");
  assert.equal(redirect.headers.get("x-clerk-auth-status"), "handshake");
  assert.match(redirect.headers.get("set-cookie"), /fixture=1/);
  assert.equal((await app.request("/api/probe")).status, 500);
  assert.equal((await app.request("/api/probe")).status, 500);
  assert.equal(routeCalls(), 0);
});

test("anonymous public health endpoint remains public", async () => {
  const { app, routeCalls } = setup([state(session(null))]);
  const response = await app.request("/");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(routeCalls(), 0);
});

// Regression control: the deprecated context object is not silently accepted.
test("old object-shaped context is rejected by real getAuth", async () => {
  const app = new Hono();
  app.onError((_error, c) => c.json({ error: "Authentication failed" }, 500));
  let calls = 0;
  app.use("/api/*", async (c, next) => {
    c.set("clerkAuth", session("fixture_old"));
    await next();
  });
  app.use("/api/*", requireAuth);
  app.get("/api/probe", c => { calls++; return c.json({ ok: true }); });
  assert.equal((await app.request("/api/probe")).status, 500);
  assert.equal(calls, 0);
});

test("official SDK and custom adapter resolve the same Backend SDK", () => {
  const { createRequire } = require("node:module");
  const { realpathSync } = require("node:fs");
  const fromHono = createRequire(require.resolve("@clerk/hono"));
  assert.equal(require("@clerk/hono/package.json").version, "0.1.108");
  assert.equal(require("@clerk/backend/package.json").version, "3.33.0");
  assert.equal(fromHono("@clerk/backend/package.json").version, "3.33.0");
  assert.equal(realpathSync(fromHono.resolve("@clerk/backend")),
    realpathSync(require.resolve("@clerk/backend")), "SDK and adapter must use the same backend module");
});
