# Neon HTTP migration verification (PR #63)

Scope: compare the locked `@neondatabase/serverless` 0.10.4 and 1.2.2
with the same Drizzle ORM 0.45.4 and PGlite 0.6.3. This is a test-only
patch; it does not change migration SQL, runtime, manifests, lockfiles or CI.

## Evidence and limits

- Base `0ea4f96dfc2293a292ecb9708c34d4d5793b4842` resolves Neon 0.10.4.
- Head `5ed56fd628476772ef340210f3f70319b7994aac` resolves Neon 1.2.2.
- Both use Drizzle 0.45.4. The existing category ownership test, migration
  test, runtime migrator, journal and both SQL files have identical blobs.
- [CI run 48923700828](https://github.com/altsun/relationships/actions/runs/48923700828)
  passed 65 tests and API/web builds on the **original**, unpatched merge
  ref `34703f489fad3e4e19050fa60bd3a09f9786db2e`.
- [Drizzle 0.45.4 neon-http/migrator.ts](https://github.com/drizzle-team/drizzle-orm/blob/0.45.4/drizzle-orm/src/neon-http/migrator.ts)
  applies SQL in individual requests and writes ledger rows afterward. It
  does not use a transaction for that sequence. `neon-http/session.ts`
  selects `client.query ?? client`, supporting both driver calling styles.
- [Neon changelog](https://github.com/neondatabase/serverless/blob/main/CHANGELOG.md):
  v1.0.0 changed plain calls into `sql.query()`, v1.1.0 inlined types,
  v1.2.0 expanded connection options and v1.2.2 fixed HTTP Pool behavior.

## Test design

The new migration integration test imports the same `neon`, `drizzle` and
`neon-http/migrator` modules as `src/db/migrate.ts`, with the real migration
folder. It does not execute the production CLI or load `.env`. The existing
category ownership test shares its `neonConfig.fetchFunction` fixture.
The fixture accepts only an invalid synthetic endpoint, a fixed synthetic
connection string and no Authorization header. Global fetch is denied
while the fixture runs, and configuration is restored at teardown. Single
requests execute independently; only actual `queries` batches run inside
`PGlite.transaction`. No implicit outer transaction wraps `migrate`.
Run in an egress-disabled environment, with no production environment or
credentials. The fixture is not a general Neon wire emulator or a live
Neon service test (e.g. TLS, connection pooling, auth and full type coverage
are not verified). The version diagnostic reports the actual installed
packages, not a simulated driver version.

The integration tests cover fresh and previously applied migration paths,
exact hashes/timestamps in the ledger, preservation of existing data,
repeat invocation, schema/index/foreign-key behavior, interruption in the
initial and second migration, lost response after commit, failure before
and between ledger inserts, actual HTTP batch commit/rollback and rejection
of interactive `db.transaction()`. A deliberately split batch must be
rejected by the rollback oracle. Characterization tests assert the **known
unsafe** behavior of the upstream migrator; a green result does not certify
atomic migration or grant permission to run it in production. If upstream
changes this behavior, update the assertions and model deliberately.

## Bounded formal verification

Run without any third-party dependency:

```sh
node --test apps/api/test/neon-http-migration-model.test.cjs
```

The model reads the actual two SQL files and journal and checks their
normalized SHA-256 digests and statement counts. For each of two initial
states (fresh or migration 0000 already ledgered), it exhaustively visits
all cut points in the reviewed sequential algorithm. It checks ledger
soundness and prefix order, atomicity of visible migration effects, and
convergence of a clean retry. The two files are abstracted as 9 and 4
statement-prefix effects. Migration 0000 is not repeatable once its first
DDL commits; migration 0001's guarded statements are assumed repeatable
for these known prefixes on a consistent database. Metadata-table creation
is repeatable and excluded from business-schema effects. Commit followed by
response loss is represented by the corresponding committed prefix.

Observed in the offline model (Node 22.16.0, exact SQL blobs):

| Model | Cut points | Ledger-unsound | Non-atomic | Retry cannot converge |
|---|---:|---:|---:|---:|
| Deferred ledger (actual algorithm) | 22 | 0 | 18 | 13 |
| Atomic-per-migration reference | 25 | 0 | 0 | 0 |

The atomic reference stages all SQL plus the ledger row in one transaction
per migration. Premature ledger and split-transaction negative controls
must violate the relevant oracle. All four model tests passed. This is a
bounded model check, not a proof of the driver, PGlite, or PostgreSQL and
not a frequency or production incident estimate. It assumes one migrator,
no out-of-band writes, no drift and valid initial ledger prefixes; concurrent
migrators and arbitrary schemas are out of scope. The reviewed SQL prefix
and journal are pinned so changes require conscious model extension.

## Reproduce on both actual locked versions

Use Node 24 and pnpm 11.25.0, matching CI. Apply this patch separately in
read-only checkout worktrees (local changes only); do not dispatch CI or run
`db:migrate`. The commands assume a local repository with both commits and
an already populated offline pnpm store for **both** lockfiles. If any
package is missing, stop and report the missing prerequisite; do not fall
back to an unpinned, online install.

```sh
# Run from the repository root; PATCH must be an absolute local path.
git worktree add --detach ../relationships-neon-old 0ea4f96dfc2293a292ecb9708c34d4d5793b4842
git worktree add --detach ../relationships-neon-new 5ed56fd628476772ef340210f3f70319b7994aac
for version in 0.10.4 1.2.2; do
  case "$version" in
    0.10.4) worktree=../relationships-neon-old ;;
    1.2.2) worktree=../relationships-neon-new ;;
  esac
  (
    set -eu
    cd "$worktree"
    git apply --check "$PATCH"
    git apply "$PATCH"
    pnpm install --offline --frozen-lockfile
    EXPECTED_NEON_VERSION="$version" EXPECTED_DRIZZLE_VERSION=0.45.4 \
      pnpm --filter api exec node --import tsx --test 'test/*.test.cjs'
    pnpm build:api
    pnpm build:web
  ) || exit 1
done
```

On Windows, use equivalent PowerShell commands and set the two expected
version environment variables for each worktree. Keep the actual output
from each run separate. Require zero failed/skipped tests and successful
builds; record the actual versions and commit SHAs. No additional CI
workflow is needed because the existing `test/*.test.cjs` glob discovers
both new test files. The container used to prepare this patch has no full
checkout, pnpm executable, package cache or network access; new integration
tests and builds have **not** been executed there. Passing the bounded
model and syntax checks is not a substitute for the two-version matrix.

## Follow-up (not implemented by this patch)

Decide separately whether to replace only the migration runner with a
non-interactive atomic batch that includes SQL and its ledger write, with
transaction-scoped serialization/reconciliation and an explicit strategy
for old partial schemas. An HTTP batch is not an interactive transaction.
Do not silently retry the initial migration on an inconsistent schema.
Do not change already-applied migration SQL or switch API queries to a
WebSocket driver merely to address this separate issue. Verify the actual
implementation, concurrency, recovery, migration sizes/statement support
and ambiguous commit outcomes before adopting a new runtime policy.
