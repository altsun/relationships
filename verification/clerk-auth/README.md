# Clerk Hono compatibility gate

## 2026-12-12: combined SDK update (#62 and #64)

Base: `12db474cac0295b91a5ff14273ec61641aaae2c4` (includes PGlite 0.6.3).
PR #62 (`c209d280f1a1e626605dddd94083221ab4b77546`, run 48910222867)
passed 60/61 tests but failed a stale version literal. PR #64
(`40438d6b7d8cac0abcaec749a6eb0a84fcf6b6b2`, run 48910258360)
passed 59/61 tests and exposed a real split backend alongside the stale literal.
Both builds were skipped.

Pin Hono adapter 1.0.3 and backend 3.37.0 together. The candidate lock changes
combine the published integrity, peer and snapshot entries from those PRs;
no integrity value is invented. They are not a newly resolved lockfile or
proof of a frozen install. Keep PGlite 0.6.3 and all unrelated pins unchanged.
The version-update Dependabot group covers only these two packages. It does
not suppress independent security updates; grouping alone cannot guarantee
compatible resolutions or replace the verifier.

The dependency verifier now checks exact stable manifest pins, versions from
both consumers, and physical realpaths of the backend root and internal
entry. The actual SDK test checks CommonJS export identity as well. The new
`clerk-dependencies.test.cjs` enumerates 3,072 graph fault sets (3 coherent,
3,069 rejected), 18 additional equal-but-invalid-pin cases, and real Node
resolution of synthetic packages (including equal-version physical copies).
These are finite graph and filesystem checks, not a proof of SDK internals.
The existing authorization model still checks 844 auth inputs, 16 response
states and eight deliberately incorrect variants. Runtime auth source,
request-local identity, handshake handling, JWKS regression, ownership
regression and CI workflow are unchanged.

### Acceptance gate for the combined candidate

In a disposable checkout with Node 24/pnpm 11.25.0, no real credentials or
`.env` files, and network-isolated tests/builds, run:

```
pnpm install --frozen-lockfile --offline
node verification/clerk-auth/check-dependencies.cjs
pnpm --filter api exec node --import tsx --test 'test/*.test.cjs'
pnpm build:api
pnpm build:web
```

If the cache is incomplete or frozen install fails, stop. Obtain dependency
metadata and packages in a separately authorized public-registry preparation
stage, regenerate with pnpm and review the entire lock diff before retrying.
Require all tests (including actual SDK/JWKS and PGlite), no unexpected skips,
and both builds to succeed. Do not run migrations, contact live Clerk/Neon,
or deploy. The combined candidate has not yet passed these acceptance gates.
Offline Node 22.16.0 ran four synthetic dependency tests and the existing
bounded authorization test successfully; real packages were unavailable.

## Historical evidence: original #59 migration

The remaining section describes the old SDK pair and its historical evidence,
not results for the combined update.

Reviewed PR: altsun/relationships #59, HEAD `11a2325d7abbfc8fe3f7695ceb4cf2cb13928389`.
Failed Actions run: `48693886972`.

The old adapter and test fixtures used an auth object; the new SDK expects a
callable request-local context variable. Keep the custom module-level Clerk
client; use the official SDK's `getAuth` and accepted-token projection. The
backend is explicitly restricted to session tokens. Do not change the web
Clerk SDK, the route ownership predicates, CORS, body limit or deployment
configuration in this migration.

The proposed pins are `@clerk/hono` 0.1.108 and `@clerk/backend` 3.33.0,
selected from the official SDK tag and its corresponding backend source:
https://github.com/clerk/javascript/tree/@clerk/hono@0.1.108/packages/hono
https://github.com/clerk/javascript/blob/@clerk/hono@0.1.108/packages/backend/package.json
The public registry was used to regenerate the pnpm lockfile. The exact pins
resolve to one physical API backend instance under the frozen workspace install.

## Run in a disposable checkout with dependencies cached

Use Node 24 and pnpm 11.25.0, matching `.github/workflows/checks.yml`.
Remove real Clerk/Neon/database credentials and Vite environment variables.
Use network isolation for tests and builds. Do not load `.env` files, use the
actual database, or run migrations. Package installation is a separate stage.

```
pnpm install --lockfile-only --offline --ignore-scripts
pnpm install --frozen-lockfile --offline
node verification/clerk-auth/check-dependencies.cjs
pnpm --filter api exec node --import tsx --test 'test/*.test.cjs'
pnpm build:api
pnpm build:web
```

If a cached package or its metadata is missing, stop: dependency resolution
from the public npm registry in an isolated environment may be needed. Never
invent integrity hashes or hand-edit the lockfile to claim a frozen install.
Review the complete lock diff; the API must resolve both pinned SDKs with a
single backend instance and remove the deprecated dependency. The web manifest matches the synced main branch; this patch changes no web
dependency versions. If the transitive backend version differs, stop
and review a scoped pnpm override before continuing.

## Evidence and limits

- `auth-policy.ts` is the actual pure decision helper invoked by production
  middleware. `check.cjs` exhaustively enumerates the declared finite domains
  (844 auth inputs and 16 response states). All eight deliberately incorrect
  variants must have counterexamples. This checks the finite abstraction;
  it is not a proof of Clerk cryptography or of every JavaScript input.
- `clerk-auth-middleware.test.cjs` uses actual Hono and `@clerk/hono` with a
  synthetic backend state. It checks request-local identities, public and
  protected routing, malformed handshakes, headers, pending/anonymous/machine
  rejection, SDK errors, and rejects the old object-shaped context.
- `clerk-auth-jwks.test.cjs` uses the actual SDK with an ephemeral RSA key and
  synthetic JWTs. All fetches are intercepted before imports. Three sequential
  requests across two apps must share the default client and one JWKS read;
  an invalid token must not reach the handler. No key is stored.
- The existing PGlite ownership regression is reused, with the real custom
  middleware wired to a synthetic authentication state. It also checks that
  an anonymous request makes no DB queries and that changing users preserves
  isolation. This does not test live Neon, Clerk or Vercel.
- The frozen-dependency checker inspects the actual Node-resolved package pins
  and verifies that the API and adapter resolve the same backend realpath.
  It rejects four mutated graph snapshots (old adapter declared, wrong adapter
  pin, wrong backend pin, separate backend path). This checks the installed
  Node workspace graph, not a deployed Vercel bundle.
- Local Node 24 / pnpm 11.25.0: frozen install, 61 Node tests (including PGlite
  ownership and synthetic JWKS), API build and web build passed. The unchanged
  CI workflow picks up both verification checks through the Node test suite.
- The prior synthetic JWT omitted Clerk Backend 3.33.0's protected header
  category and got 401; the updated fixture models the category accepted by
  this exact SDK, without weakening middleware validation. The
  [Clerk session-token guide](https://clerk.com/docs/guides/sessions/session-tokens)
  does not list that category in the public header table. These tests do not
  establish that the configured Clerk instance issues matching headers. Before
  merge, verify a fresh login and read-only authenticated API request in an
  isolated preview using the corresponding Clerk configuration; do not log
  token values or access production data.
