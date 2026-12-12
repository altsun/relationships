# Node types and Dependabot compatibility policy

Reviewed main: `40e72cadb5012f2609f0f0419509d92776502d9e`.
Historical regression: PR [#58](https://github.com/altsun/relationships/pull/58),
head `e5e63bf809a25973fd172d18981e0bf160501f54`,
[run 48915805698](https://github.com/altsun/relationships/actions/runs/48915805698).
That run passed on Node 24 with types 26.6.11. Vite's broad peer range permits
that combination; a successful build does not establish runtime API coverage.

## Baselines and scope

- Runtime tested in the existing CI job: Node 24, pnpm 11 (currently 11.25.0).
- Deliberately conservative API declaration baseline: Node types major 22
  (manifest `^22.0.0`, reviewed lock `22.19.18`). Do not infer the types major
  from the CI runtime major. A move to types 24 or 26 requires explicit review.
- The existing root `engines.node` is `^20.19.0 || >=22.12.0`. It is left
  unchanged to avoid silently withdrawing previously declared compatibility.
  Node 20 is EOL and pnpm 11 does not support it; this range is not a promise
  of tested support on every matching runtime. Test Node 22 and review the
  engines/toolchain range in a separate change before claiming support.
  Same-major types alone cannot guarantee APIs introduced in newer minors.

Ordinary npm version updates for `@types/node` may move within major 22 but
not to a different major. Use `ignore.update-types` only, never `versions`, a
wildcard ignore, or a dependency-wide ignore. GitHub documents that the
SemVer update-type filter does not apply to security updates:
https://github.blog/changelog/2021-05-21-dependabot-version-updates-can-now-ignore-major-minor-patch-releases/

Security fixes outside the baseline remain eligible for manual triage. They
must not bypass CI; find a compatible fix or coordinate the runtime and types
migration. This policy does not enable/disable repository security settings or
claim that Dependabot can resolve all security fixes. Both cron schedules,
GitHub Actions updates, and the `clerk-api` version-update group with its exact
backend/hono patterns are retained. No package, lockfile, permission, or
production/deployment setting is changed.

## Verification

Static metadata and bounded model (no installation):

```sh
node verification/dependabot/check.mjs
```

Full acceptance in a clean checkout with Node 24 and the CI pnpm version:

```sh
pnpm install --frozen-lockfile
node verification/dependabot/check.mjs --installed
pnpm --filter api exec node --import tsx --test 'test/*.test.cjs'
pnpm build:api
pnpm build:web
```

The installed gate runs between frozen installation and application tests in
`.github/workflows/checks.yml`. It checks actual Node major and resolves API
and Vite's Node types package manifests through their own installed module
resolution contexts. Missing or mismatched evidence fails. Routine action
version changes and stable pnpm 11 updates are allowed; changing the job
shape, runtime line, peer range, or policy requires review. The lock reader
intentionally recognizes the reviewed pnpm v9 layout rather than pretending
to implement a general YAML parser. Frozen pnpm installation validates the
complete lock; the static gate checks API importer specifier and resolution,
single types version across keys/peer contexts/dependency edges, undici-types
package/snapshot presence, and Vite's engine and Node types peer metadata.
The gate does not establish all transitive runtime engine constraints or
prove all Node APIs are compatible. Installed evidence is not simulated by
static mode.

The policy model adapts [manga-reader #26](https://github.com/altsun/manga-reader/pull/26)
and [healthtracker-front-end #243](https://github.com/altsun/healthtracker-front-end/pull/243).
For stable upward versions, the first differing component is uniquely major,
minor, or patch. Starting on baseline major 22, a major update is equivalent
to leaving the baseline; a minor or patch update preserves it. Given the
reviewed `ignore.update-types` semantics, ordinary targeted major updates
are therefore excluded and all other eligible update classes are unchanged.
Security-mode and unrelated-scope cases are always unaffected by this rule.
The finite model checks 84 representative states against an independent
compatibility oracle, five policy mutants, and the frozen #58 transition.

The tuple model enumerates 1,024 representative combinations of declaration,
lock specifier, resolved types, CI runtime, actual runtime, actual API types,
actual Vite types, and static/installed mode. Its oracle is independent of
the production comparator. Seven weakened invariants must admit a
counterexample. Live-input tests reject manifest/lock and peer drift, the
#58 major bump, incorrect installed evidence and CI bypass; synthetic
same-major patch/minor updates must pass (not evidence of registry releases).

As in healthtracker-front-end #243, mutations are constructed only after
normalizing newlines. All-LF, all-CRLF, and all eight LF/CRLF combinations
at the three boundaries surrounding the two Node rule lines are checked;
13 config mutations must be rejected for each distinct form (117 checks for
the nine canonical forms). A no-normalization mutant must fail. The input
regressions also run on LF and CRLF lock/config/workflow data. Arbitrary YAML
formatting, prereleases, downgrades and unreviewed lock shapes are outside the
model. These checks are bounded policy verification, not a proof of hosted
Dependabot behavior or actual runtime compatibility.

## Offline review evidence and remaining gates

The patch was prepared against the two exact original config/workflow blobs.
The full lock was read through GitHub; local testing used a reduced lock
projection with every Node types reference and the relevant package/snapshot
blocks, plus the exact root/API manifests. It is not a runnable full checkout.
Node 22.16.0 was available locally, not the CI Node 24/pnpm 11 toolchain.
The real installed gate, frozen install, API tests, and both builds remain
required on the new head. Do not interpret static model success as CI success.
No production credentials, production database or deployment are needed.

Vite engine regression on the complete committed lockfile: for both LF and
CRLF, a preceding package with the same engine string changes under the
unscoped replacement but is intentionally accepted by the checker. The
scoped control changes only the resolved Vite package’s engine, retains that
decoy unchanged, and is rejected specifically for Vite runtime range drift.
This tests the regression's scope, not the compatibility of other packages.
