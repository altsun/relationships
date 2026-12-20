# Relationships offline dependency report

**Risk: L3** for scanner routing and isolation. An advisory scan supplements
existing Snyk and secret checks. It runs after pushes to `main` that change the
tracked lockfile, this report workflow, or the executable report verifier.
Manual dispatch on `main` remains available. There is no schedule, real
PR scan, new merge gate, SARIF upload, secret, paid service, or deploy step.
Ordinary PR CI runs only the synthetic policy check. Do not make this
path-filtered report a required PR check.

The job checks exact case-sensitive repository, event, and full branch ref
before checkout. It checks out the event SHA, not the moving branch. Push and
manual runs have separate concurrency groups. A newer event may supersede a
pending run of the same event kind; an already-running job is not canceled.
GitHub's event delivery and changed-file diff limits apply; if an expected
run is missing, check the exact commit and use manual dispatch on `main`
when appropriate.

The workflow follows the pinned [Agent Ops pilot](https://github.com/altsun/agent-ops/pull/75).
It validates the official public npm archive, exports only the committed
pnpm lockfile, and mounts the lock and database read-only in a nonroot scanner
container with networking disabled. It never mounts the repository or emits
scanner diagnostics. Public archive freshness uses the publisher's timestamp;
a fresh but malformed, CRC-valid archive cannot report clean. Every advisory JSON
must pass a conservative shape check, and the archive must include at least one
active npm record with an identity and affected versions or ranges. Cross-ecosystem
records are allowed. This is not full OSV schema validation or authentication
beyond the official HTTPS source; unsupported future schemas visibly fail closed.
The report finishes with `npm-coverage.py`: it reconciles the exact npm advisory
tuples from the archive with the pinned lock identifiers and the scanner receipt,
and binds the compared bytes to the checked-out commit, lock Git blob, immutable
scanner image, and fresh archive headers. Missing, partial, stale, or unsupported
evidence is not treated as a clean scan.

One reviewed OSV mirror record (`GSD-2022-1000008`, npm `faker.js`) lacks affected
versions and ranges. The exact canonical ZIP entry and SHA-256 are recognized only
when the nonempty committed inventory excludes `faker.js`. It cannot supply the
required usable advisory. A changed, renamed, or potentially applicable record
still blocks the report. The legacy two-argument `db` verifier form is rejected.
The 38 new controls cover missing/affected inventory, mutated bytes, wrong path,
only unusable witness, and malformed advisory structure even with a matching digest.
For exact public snapshot verification, use OSV npm mirror `1.0.0-20261217` ZIP
SHA-256 `e645798f0b91db0568982d05ef7d1d165c0441cebba88cb086eb15fb7ea2584b`.
Use the exact archive with a synthetic fresh Last-Modified header to exercise
schema compatibility without claiming the actual publisher response was validated.
Run `python3 verification/osv-report/check.py db HEADERS ZIP pnpm-lock.yaml`.

- **FINDINGS:** verified tuple agreement and the scanner reported advisories;
  advisory only, exit 0.
- **NO MATCHES IN VERIFIED SNAPSHOT:** verified tuple agreement with no matching
  advisories in the supplied snapshot; exit 0. This does not guarantee that the
  dependencies are vulnerability-free.
- **NOT SCANNED:** unavailable or invalid database/tool, unsupported/empty lock,
  diagnostics, incomplete inventory, tuple disagreement, or inconsistent output;
  exits nonzero. The legacy `receipt` subcommand remains an inventory-only
  diagnostic and can still print `NO KNOWN FINDINGS`; the report workflow does
  not use that label.

Run from the root with Python 3.12+ and Bash:
`python3 verification/osv-report/check.py`.
The verifier binds the actual workflow's route/permissions and executes its
guard in Bash. An independent event/ref and changed-path truth table
enumerates 38,400 bounded states (1,016 positive) and rejects nine targeted
mutants, including an added uppercase branch exception, drifting checkout ref,
and omissions of an executed verifier from the push path filters or policy step.
The watched paths cover the lock, workflow, and every verifier/test file the
report job executes. This is a bounded routing result, not a proof of GitHub
event delivery or a new live scan of the repository.
To check the selected lock shape: python3 verification/osv-report/check.py inventory pnpm-lock.yaml.
The lockfile validation only covers registry identities in pnpm v9, including
its boot/project two-document form. The exact admitted inventory must equal
the received inventory; zero, partial, extra, or wrong-version matches cannot
produce a success state. Source, installed artifacts and the OS are not scanned.

The bounded policy check uses synthetic receipts and an independent table of
exactly two accepted states (complete clean and complete findings). It covers
448 receipt cases, 9 extraction fixtures and 52 archive cases. Controls include
CRC-valid malformed advisories, no active npm record, withdrawn-only archives,
stale publisher timestamps, version drift and missing packages. Compatibility
fixtures preserve the [ContentTools](https://osv.dev/vulnerability/GHSA-4f2v-2gpq-qhjg)
name and accept the [abbreviated ECOSYSTEM endpoint](https://github.com/advisories/GHSA-3h52-269p-cp9r)
without accepting abbreviated SEMVER. Local policy checks passed. This is a
bounded claim about the verifier, not about scanner accuracy, reachability or
all YAML / OSV schemas. Tuple reconciliation has additional offline coverage:
15 unit methods including the bounded tuple and interval oracles, 17 real-shell
replay scenarios (2 accepted and 15 rejected), and four killed source mutants.
The pinned scanner and official public archive were also exercised once on
2026-12-20 in the integrated worktree; see
[`npm-coverage.md`](npm-coverage.md#real-interface-check-2026-12-20).
