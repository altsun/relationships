# Clerk JWT verification: current pins and PR #81 differential

## Scope and integration

PR #100 landed the current-pin replay of PR #81 on `main`. The later dependency
update in #102 moved the API to Clerk Backend 3.39.1 and Hono adapter 1.0.7.
This branch merges current `main` instead of restoring the old #81 pin files.
It keeps the current-pin rotation and audience tests and adds the compatibility
observations that were unique to the original #81 test matrix:

- a configured but missing, null, false, zero, empty-array, or empty-string
  `aud` is accepted by Clerk;
- a configured nonempty mismatching string is rejected;
- omitting the `audience` option accepts every tested `aud`, including wrong ones.

These are recorded SDK compatibility limitations, not production policy or a
security recommendation. The application supplies neither `audience` nor
`jwtKey`. Pinned-key and explicit-audience options exist only in synthetic
tests. This change modifies no runtime code, dependency pins, workflows, or
deployment configuration.

The existing bounded oracle enumerates 3 signers x 8 trust subsets x 9 audience
classes x 4 time classes x 2 signature states = 1,728 cases (24 accepted,
1,704 rejected), with positive controls and five killed oracle faults. The
actual pinned SDK and middleware fixtures cover overlapping keys, a coalesced
JWKS refresh, rejection at a protected route, retirement after refresh,
signature and time failures, handshake behavior, and request-local identity.
They use ephemeral synthetic keys and intercepted fetch only.

## Historical 3.37 -> 3.38 differential executed

The original #81 patch was also checked at its historical dependencies in two
disposable worktrees on Node 24.24.0 with pnpm 11.25.0:

- baseline `349b91d9c665dc4cf3830093a5b8eebf31f29851` with the original #81
  test files and oracle copied in: Backend 3.37.0 / adapter 1.0.3;
- candidate `3f797368fe45c685345dbb90c020e407b48cb08a`: Backend 3.38.0 /
  adapter 1.0.4.

Each worktree passed `pnpm install --frozen-lockfile` and then
`pnpm install --frozen-lockfile --offline`, the dependency graph check, the
oracle, both offline JWT test files with the matching exact-version variables,
all 71 API tests, and both API and web builds. No test was skipped.

| Observed input | 3.37.0 / 1.0.3 | 3.38.0 / 1.0.4 |
| --- | --- | --- |
| Valid token with one matching pinned key | accept | accept |
| Valid old/new token with both keys as an array | both rejected | both accepted |
| Valid old/new token with both keys as a comma-separated string | old accepted, new rejected | both accepted |
| Invalid key entry followed by valid keys | multi-key cases not accepted | valid signer accepted |
| Foreign signature / tampered payload / expired / future `nbf` | reject | reject |
| Configured audience, matching string or string array | accept | accept |
| Configured audience, mismatching string or string array | reject | reject |
| Configured audience, nonzero number / object / mixed array | accept | reject |
| Configured audience, missing / null / false / zero / empty array / empty string | accept | accept |
| No configured audience, including a wrong `aud` string | accept | accept |

The legacy rotation assertions record the actual old behavior rather than
assuming that every multi-key encoding fails. This finite differential is not a
proof of Clerk internals, arbitrary JWT inputs, cache timing under every
workload, or production authorization. The historical runs were on Windows;
tests intercepted global fetch before importing Clerk, but those local runs did
not provide OS-level network isolation. CI runs the current-pin tests on Node 24
in the repository workflow.

## Current-pin verification

On current `main` at `84115436516a30f3440267b7111d315449cf1fe8`, the installed
graph check reports Backend 3.39.1 and adapter 1.0.7 with one backend and
internal entry. The full integrated API suite passed 92 tests, with zero failed
or skipped, and both builds passed. The added test exercises the same six
missing/falsy/empty audience classes and the no-audience case against the
current SDK. The strict oracle still rejects those invalid audience inputs; the
separate assertions record the SDK's observed compatibility exception.

The historic [PR #81 check run](https://github.com/altsun/relationships/actions/runs/49277090838/job/151609951755)
covered only 3.38.0 / 1.0.4. [PR #100](https://github.com/altsun/relationships/pull/100)
landed the current-pin replay, and this branch records the now-executed
3.37.0 -> 3.38.0 differential and the remaining compatibility guard.

## Reproduce

For the routine current-pin tests on Node 24 and locked dependencies:

```sh
pnpm install --frozen-lockfile
node verification/clerk-auth/check-dependencies.cjs
node verification/clerk-auth/jwt-oracle.cjs
pnpm --filter api exec node --import tsx --test \
  test/clerk-auth-jwt-matrix.test.cjs test/clerk-auth-jwks-rotation.test.cjs
```

For exact installed-pin checks, also set both
`RELATIONSHIPS_EXPECT_CLERK_BACKEND=3.39.1` and
`RELATIONSHIPS_EXPECT_CLERK_ADAPTER=1.0.7`; supplying only one is rejected.
The historical differential used the two commits above in separate disposable
worktrees. The baseline needs the same `jwt-oracle.cjs` and two test files from
`3f79736` copied into it without changing its lockfile. Use
`3.37.0` / `1.0.3` and `3.38.0` / `1.0.4` respectively in the two exact-pin
variables above. Remove real Clerk/Neon environment variables and `.env` files
before synthetic tests; never follow the handshake redirect or use live records.
