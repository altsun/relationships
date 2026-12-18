# Clerk JWT verification on the current dependency pins

## Scope

This tests-only replay of Relationships #81 uses main
`6be6e24c2582f72f34c35895b834da2a94af4a44`, Clerk Backend 3.39.0 and Hono
adapter 1.0.6. It adds no runtime configuration, pins, workflows, or deployment
changes. In particular, the application still does not supply a configured
`audience` or `jwtKey`. Explicit audience and pinned-key options belong only
to synthetic SDK tests. There are no live credentials or external requests.

The existing real SDK singleton/cache test and injected-state adapter tests are
useful but do not exercise concurrent key rotation and retirement after a
refresh, invalid signatures and times against the real SDK, or explicitly
configured synthetic audience. The new tests cover those gaps. The rotation
fixture exercises overlapping valid keys, a shared JWKS refresh, rejection at a
protected route, retention of the remaining key and a navigation handshake.
The client does not follow the handshake redirect. Retirement is tested after
refresh; immediate invalidation of an already cached key is not asserted.

## Independent finite verification (L2)

`jwt-oracle.cjs` uses Node crypto and literal validity classes, independently
of Clerk and the middleware. It enumerates 3 signers × 8 trust subsets × 9
audience classes × 4 time classes × 2 signature states. It checks the strict
oracle against a separate acceptance table, not the SDK's optional-claim
semantics. Check the following results:

| Control or property | Result |
| --- | --- |
| Oracle matches independent bounded table | 1,728/1,728, 24 accepted and 1,704 rejected |
| Deliberate oracle faults detected | Missing signature 72; first key only 10; missing expiry 24; missing audience 84; missing audience type guard 12 |
| Actual pinned SDK and middleware fixture on Node 24.24.0 | 4 passed, 0 skipped |
| Routine behavior test without expected-version overrides | 3 matrix tests passed |
| Exact-version safeguard | Wrong Backend, wrong adapter, and supplying only one expected pin each failed with the matching version assertion |

The test uses known good sessions as positive controls and synthetic invalid
signatures, time windows, or mismatched audience as negative controls. The
strict model is not a proof of Clerk internals, all JWT inputs, cache timings
under arbitrary workloads, or deployed auth policy. Missing/falsy-claim
behavior is not relied on. The historic 3.37.0 vs 3.38.0 differential was not
rerun. [Original #81 CI](https://github.com/altsun/relationships/actions/runs/49277090838/job/151609951755)
executed the historical matrix on 3.38.0 / 1.0.4, not on 3.37.0.

## Reproduce

Use Node 24 and the existing offline pnpm cache in a disposable checkout.
Run all commands inside an OS-level network-disabled sandbox; for example on
Linux start the shell using `unshare -Urn -- bash --noprofile --norc`. Start
with an empty credential environment and no authenticated proxies. Each test
intercepts SDK fetch before importing Clerk. Stop if required cache entries
are unavailable; do not fall back to live Clerk or an online install.

```sh
pnpm install --frozen-lockfile --offline
node verification/clerk-auth/check-dependencies.cjs
node verification/clerk-auth/jwt-oracle.cjs
RELATIONSHIPS_EXPECT_CLERK_BACKEND=3.39.0 \
RELATIONSHIPS_EXPECT_CLERK_ADAPTER=1.0.6 \
pnpm --filter api exec node --import tsx --test \
  test/clerk-auth-jwt-matrix.test.cjs test/clerk-auth-jwks-rotation.test.cjs
```

To capture the exact-version negative controls, rerun the matrix file alone,
first with either expected pin replaced by `0.0.0`, then with only one pin set.
Require the corresponding pin-mismatch or paired-pin assertion, not a generic
test-start failure. The expected-version flag is optional as a pair so later
dependency PRs exercise the same behavior without retaining an obsolete
version literal.

The local receipt used a read-only loader for the exact three CJS source
files in separate processes. Only loading the new in-memory files was
substituted; Clerk, Hono, the API middleware, and the dependency guard loaded
from the pre-existing checkout. Its lock, API manifest, auth middleware,
auth policy and guard match the base blobs. This did not establish a full
frozen reinstall, full application build/test suite, current integrated
exact-head CI, production behavior or deployment.
