# Relationships offline dependency report

**Risk: L2.** An advisory scan supplements existing Snyk and secret checks.
It is opt-in on main only, with no schedule, new merge gate, SARIF upload,
secrets, paid service, or deploy step. Ordinary CI runs only the synthetic
policy check, not a scan of the real repository.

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

- **FINDINGS:** complete receipt containing known advisories; advisory only.
- **NO KNOWN FINDINGS:** complete receipt with none known in the accepted database.
- **NOT SCANNED:** unavailable or invalid database/tool, unsupported/empty lock,
  diagnostics, incomplete inventory, or inconsistent output; exits nonzero.

Run from the root with Python 3.12+: python3 verification/osv-report/check.py.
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
all YAML / OSV schemas. The real scanner and official database were not run.
