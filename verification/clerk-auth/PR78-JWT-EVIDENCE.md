# PR #78: offline Clerk JWT differential gate

## Baseline, source evidence, scope

Reviewed 2026-12-14: PR #78 is open; HEAD
`672d2c06e8189d239436d774a191d55a6e1d8b36`, base
`349b91d9c665dc4cf3830093a5b8eebf31f29851`. Existing Relationships checks
49205434942 and Secret history scan 49205434951 succeeded on that HEAD,
not on this proposed patch.

- https://github.com/altsun/relationships/pull/78
- https://github.com/altsun/relationships/actions/runs/49205434942
- https://github.com/clerk/javascript/blob/@clerk/backend@3.38.0/packages/backend/CHANGELOG.md
- https://github.com/clerk/javascript/pull/11249
- https://github.com/clerk/javascript/pull/11225
- https://github.com/clerk/javascript/blob/@clerk/backend@3.37.0/packages/backend/src/jwt/assertions.ts
- https://github.com/clerk/javascript/blob/@clerk/backend@3.38.0/packages/backend/src/jwt/assertions.ts
- https://github.com/clerk/javascript/blob/@clerk/backend@3.38.0/packages/backend/src/tokens/keys.ts
- https://github.com/clerk/javascript/blob/@clerk/backend@3.38.0/packages/backend/src/tokens/request.ts

The lock moves Backend 3.37.0 -> 3.38.0, Hono adapter 1.0.3 -> 1.0.4,
Shared 4.53.0 -> 4.53.1. Compare these two locked workspace graphs rather
than installing arbitrary transitive dependencies. Existing `check-dependencies.cjs`
checks exact manifest pins, actual installed versions and backend identity.
The original real `clerk-auth-jwks.test.cjs` remains unchanged; the existing
mocked handshake/policy/ownership tests are complementary, not substitutes.
No runtime code, deployment configuration, lockfile or CI workflow changes.

## Expected differential behavior (source-derived, not yet runtime results)

| Input | 3.37.0 | 3.38.0 |
|---|---|---|
| Single matching key / valid claims | accept | accept |
| Both keys as an array or comma list | not both tokens accepted | both accepted |
| Invalid key entry plus valid key | not required | valid signer accepted |
| Foreign signature / tampered payload / expired / future nbf | reject | reject |
| Configured audience, matching string or array | accept | accept |
| Configured audience, mismatching string or string array | reject | reject |
| Configured audience, nonzero number/object/mixed array | accept | reject |
| Configured audience, missing/null/false/zero/empty array/empty string | legacy bypass | legacy bypass |
| No configured audience | no audience enforcement | no audience enforcement |

The last two rows are deliberately recorded compatibility limitations, not
security properties. The app does not configure `audience` or `jwtKey` in
its middleware. The explicit settings in these tests exercise the SDK only;
do not activate audience enforcement or pinned keys in production without a
separate policy decision. The old SDK may fail both multi-key inputs or
accept only one; the legacy test requires that both are not accepted and
records the actual outcome. New behavior is the ordinary future regression
contract; the graph verifier prevents split SDK instances.

The actual middleware test uses the unchanged default singleton and a fake
JWKS response. Sequential warm reads, concurrent new-kid misses, overlap,
retirement after a refresh, signature and expiry rejection, request-local
identity, real navigation-eligible handshake and public health are covered.
Do not assume retirement is immediate before the JWKS cache is refreshed.
Handshake redirects are inspected but never followed; existing mocked tests
cover malformed states, headers, pending and machine-token rejection.

## Local executed evidence (Node 22.16.0)

`node verification/clerk-auth/jwt-oracle.cjs`: PASS.
Independent Node crypto verification of actual RS256 signatures, with a
bounded strict oracle: 3 signers x 8 trust subsets x 9 audience classes x 4
time classes x 2 tamper classes = 1728 cases (24 accepted, 1704 rejected).
Five mutations are rejected: skipSignature 72, firstOnly 10, skipExpiry 24,
skipAudience 84, skipAudienceType 12 counterexamples. These counts are
computed on generated ephemeral keys; no private material is persisted.
The oracle uses a stricter audience contract than the SDK's compatibility
exceptions and tests those exceptions separately. This is finite exhaustive
verification over the specified fixture domains, not proof of all JWTs,
cryptography, Clerk internals, or production configuration.

`node --check` passed for both new test files. Real package tarballs, pnpm,
and Node 24 were not available in the local environment. The two SDK tests,
full API suite, dependency graph and builds have NOT been executed on this
patch. The existing green runs do not cover these files. No claim of
runtime compatibility or merge readiness is made.

## Required offline acceptance

Use two disposable worktrees at base and HEAD (exact commits above). Copy
these four added files into each worktree without changing its lockfile.
Use Node 24, pnpm 11.25.0, with a complete prepopulated pnpm cache. On Windows
use an isolated VM or equivalent network-disabled environment; on Linux use
an isolated container with no network. Remove real environment variables,
.env files and credentials. Never run a migration, deploy, or follow a
handshake redirect. Tests replace global fetch before Clerk is imported;
OS isolation additionally prevents transport bypass. If cache is missing,
stop; never fall back to live Clerk or automatic online installation.

From each worktree root:

```
pnpm install --frozen-lockfile --offline
node verification/clerk-auth/check-dependencies.cjs
node verification/clerk-auth/jwt-oracle.cjs
pnpm --filter api exec node --import tsx --test test/clerk-auth-jwt-matrix.test.cjs test/clerk-auth-jwks-rotation.test.cjs
pnpm --filter api exec node --import tsx --test 'test/*.test.cjs'
pnpm build:api
pnpm build:web
```

For exact differential evidence, set `RELATIONSHIPS_EXPECT_CLERK_BACKEND`
and `RELATIONSHIPS_EXPECT_CLERK_ADAPTER` to 3.37.0/1.0.3 in the base worktree
and 3.38.0/1.0.4 in the candidate worktree before running tests. Save the
version graph, runtime versions, TAP logs, builds and oracle JSON for each
worktree. Report any unexpected result as a blocker; do not relax an
assertion merely to make CI green. CI already discovers `test/*.test.cjs`.
No dispatch or remote changes have been performed. User approval and a
fresh HEAD check are required before writing to PR #78.
