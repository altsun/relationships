# Clerk Hono compatibility gate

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
The package tarballs, published dependency graph and lockfile must still be
validated with pnpm. Do not treat a tag alone as proof of registry resolution.

## Run in a disposable checkout with dependencies cached

Use Node 24 and pnpm 11.25.0, matching `.github/workflows/checks.yml`.
Remove real Clerk/Neon/database credentials and Vite environment variables.
Use network isolation for tests and builds. Do not load `.env` files, use the
actual database, or run migrations. Package installation is a separate stage.

```
pnpm install --lockfile-only --offline --ignore-scripts
pnpm install --frozen-lockfile --offline
pnpm --filter api why @clerk/backend
pnpm --filter api exec node --import tsx --test 'test/*.test.cjs'
pnpm build:api
pnpm build:web
```

If a cached package or its metadata is missing, stop: dependency resolution
from the public npm registry in an isolated environment may be needed. Never
invent integrity hashes or hand-edit the lockfile to claim a frozen install.
Review the complete lock diff; the API must resolve both pinned SDKs with a
single backend instance and remove the deprecated dependency. No unrelated
web dependency upgrades. If the transitive backend version differs, stop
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
- The original CI workflow automatically picks up the new `*.test.cjs` tests.
  It remains unchanged. The source patch is not merge-ready until the real
  package, PGlite, JWKS, API and web build checks all pass at the reviewed SHA.
