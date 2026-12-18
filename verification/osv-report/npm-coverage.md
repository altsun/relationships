# Manual pnpm OSV tuple reconciliation

## Scope and risk (L3)

A complete package inventory can coexist with silently dropped advisory records.
The material invariant is: do not present an incomplete or mismatched report as
verified. This is high-risk verification logic (L3), not a new required security
gate. Only the existing same-repository, main-only workflow_dispatch remains;
the report runs networkless, read-only and non-root after the existing public
archive download and pinned-image pull. No package installation or new runtime
dependency. Matching nonempty advisory sets and matching empty sets both exit
0. Operationally incomplete evidence (including tuple disagreement) exits 2.
This is deliberately stricter than the original Agent Ops companion, which kept
its companion failure separate from the report exit. No automatic remediation,
blocking on vulnerability count, deployment or raw report upload.

The previous Relationships `receipt` subcommand remains as an inventory-only
legacy diagnostic; the manual workflow no longer uses its `NO KNOWN FINDINGS`
label. The new label for verified zero tuples is `NO MATCHES IN VERIFIED
SNAPSHOT`, not a guarantee of no vulnerabilities. For unverified results the
workflow prints NOT SCANNED and exits 2, even if the scanner claimed findings;
the aggregate mismatch counts are retained when available.

## Sources / adaptation provenance

- Agent Ops PR #81: https://github.com/altsun/agent-ops/pull/81
  merged at `f6a7b4c3482334a3f45196df59d1bb55b56aa744`.
  Ported `verification/osv-report/npm-coverage.py` Git blob
  `19fff6c876a217aaf1a893fc88dda81823b10305` and adapted its tests
  (blob `08bc8c0c65f0db2969ad74e067e51b6fde4dbb98`).
  Supported applicability semantics are deliberately narrow as in #81.
- Relationships baseline `6be6e24c2582f72f34c35895b834da2a94af4a44`;
  workflow blob `d4575f3e487896cdb83ef0c72509c83029ef68f3`; previous
  check.py blob `d400644dcedbad19a4d71ef01993045a28793b8a`.
- Manga-reader baseline `4ab21149e91b222cb139b732d1a37c4778c4c88c`;
  workflow blob `b28aca6f409a6642fc9531cf3c9e84e5f811db1e`, verifier blob
  `f29bde8f29d850ffd2dae64d057b850c7ac5ab34`. Assessment only.
- Agent Ops shared rules `catalog/rules/core/git.md` and
  `catalog/rules/core/verification.md` at the above main revision.

The candidate retains the upstream comparator and oracle derivation, but uses
Relationships' existing strict-layout pnpm inventory and duplicate-aware JSON
decoder, its database freshness gate, and its one-lockfile receipt shape.
The standalone runner now requires provenance inputs and emits only safe
aggregate evidence.

## Specification and assumptions

Let D be one or two supported generated pnpm v9 YAML documents. Let P be the
union of the (case-sensitive name, exact version) pairs from each document's
`packages:` mapping, not importer aliases, peer-qualified snapshot keys,
or dependency specifiers. Within-document duplicate package keys are rejected;
the same pin across documents contributes one pair. The entire original lock
blob (including all YAML docs and snapshot keys) is hashed and scanned, not a
rewritten or concatenated lock. Scope is registry pins, not an install/reachability
analysis.

For a fresh, shape-validated, frozen npm ZIP S, define
E = {(npm,n,v,id) | (n,v) in P and a non-withdrawn record id in S for exact
package n explicitly lists v or contains v in a supported SEMVER interval}.
A supported interval has a single introduced event and one fixed (exclusive)
or last_affected (inclusive) event; the introduced sentinel 0 is unbounded
below. Strict SemVer without build metadata, including prerelease order, is
supported. Unsupported relevant applicability makes the result unknown (not
merely absent from E). No alias expansion, GIT-repository identity inference,
ECOSYSTEM range guesses or inferred publisher completeness.

Let A be the canonical tuple set from the same scanner invocation. Its receipt
must have exactly one lockfile result with the allowed path, exact P (one row
per pair), npm ecosystem, valid unique advisory IDs and no duplicate JSON keys,
reported errors or scanner stderr. Exit must be 0 iff A is empty or 1 iff A
is nonempty. An operational failure cannot be a successful comparison.

Define B as valid provenance: correct checkout SHA and Git blob, reviewed
immutable image pin, same verified lock/ZIP/header/config bytes, fresh header
(0 to 7 days), isolated invocation, and its directly captured receipt. Runtime
checks compare pre/post SHA-256; lock Git blob is also verified. Headers and
blank config are sealed along with lock and ZIP before archive validation and
scanner pull. The archive is hashed and decoded from the same open descriptor.
The summary records commit, blob, image digest, four staged SHA-256 hashes,
receipt SHA-256, normalized Last-Modified and freshness check time, and counts.
This binds host-local observations, not a signed publisher attestation, remote
archive identity proof or a defense against an adversarial host or SHA collisions.
The scanner and host-local process must be trusted to provide their actual
receipt, and scratch files must not be concurrently rewritten by another host
process.

Agreement iff B and valid receipt and no unresolved relevant entry and E=A.
Set equality is bidirectional inclusion: if an expected tuple is absent,
E is not a subset of A, so equality fails; if an extra/swapped tuple is present,
A is not a subset of E, so equality fails. Equal counts do not imply equality.
If equality holds and E is nonempty, the output can be FINDINGS without
failing the advisory-only workflow. If equality holds and E is empty, only
zero matches in the supplied snapshot is justified. This is a mathematical
argument for the finite-set contract; it is not a machine proof of arbitrary
YAML extraction, SemVer/OSV completeness or the Python implementation.

## Reproduce offline

From the repository root, using Python 3.11+ standard library (except the
explicit optional YAML oracle), Git, Bash and common Linux shell utilities:

```sh
python3 -B verification/osv-report/check.py
python3 -B verification/osv-report/test-npm-coverage.py
python3 -B verification/osv-report/test-runner.py
python3 -B verification/osv-report/test-mutations.py
# Optional, already-installed PyYAML; no new dependency in the workflow:
python3 -B verification/osv-report/lock-oracle.py pnpm-lock.yaml
# For read-only manga-reader checkout at the recorded baseline:
python3 -B verification/osv-report/lock-oracle.py /path/to/manga-reader/pnpm-lock.yaml \
  --manga-verifier /path/to/manga-reader/verification/osv-report.py
```

| Invariant / verification method | Evidence |
|---|---|
| Original policy, malformed receipt, freshness, restricted GSD record exception | Existing check.py, 448 receipt states, 9 extraction cases, 52 database and 38 scoped record controls |
| Exact tuple equality, both YAML docs, exit and uncertainty | 15 unittest methods, including 192 bounded tuple model states (8 accepted), literal expected advisory sets, false-clean and same-count wrong-ID controls |
| SemVer boundary semantics | 1,512 bounded membership checks against independent set slices, 8 endpoint witnesses including prerelease ordering |
| Same-run binding, CLI and workflow shell integration | test-runner.py: real local Git, Bash and Python, inert curl/Docker, 17 replay scenarios (2 accepted, 15 rejected); check exact scanner argv and SHA-256s observed by adapter; dirty checkout differs from exported Git blob |
| Targeted source mutation | 4 mutants: equal counts only, drop first document, ignore ZIP digest, ignore header digest. Each killed by its single exact named `FAIL:` header; no survivors. Attribution itself passes one positive and six negative controls, including unrelated FAIL plus named ERROR. The two-document witness asserts the literal package union before parsing any scanner receipt. |
| Actual generated lock inventory | Optional PyYAML mapping parser (duplicate keys rejected), independent final-@ split, exact equality with line-oriented reader; all actual pins strict SemVer. Also inspect actual resolution keys and snapshot base keys. |
| Manual-only / advisory-only | Compare workflow trigger/permissions/concurrency/job guard/checkout with baseline; replay finding/no-match both exit 0; mismatches and operational errors exit 2 |

Non-vacuity: the 192-state model enumerates all subsets of a three-tuple
universe on both sides and each exit in {0,1,2}. An unrelated active record
keeps the archive valid in the empty expected-set case. Exactly eight states
satisfy equality and aligned exit, including the empty state and all nonempty
matching sets. Toolchain-only, shared and application-only pins exercise both
YAML documents. False-clean with full inventory, wrong ID with equal count,
and missing pin are reachable counterexamples. The runner also witnesses
valid zero/nonzero verdicts, stale download, wrong checkout, missing image,
stderr, unsupported evidence, and four changes between seal and comparison.
This is exhaustive only for the stated small state space. No full interpreter
or OSV model was proved; unit tests and shell replay do not establish that.

## Manga-reader reuse assessment (no changes)

At the pinned baselines, the separately parsed actual pnpm locks give:

| Repository | YAML documents | Package keys per doc | Snapshot keys per doc | Union pairs |
|---|---:|---|---|---:|
| relationships | 1 | 364 | 364 | 364 |
| manga-reader | 2 | 16 / 479 | 16 / 479 | 495 |

All exact pairs in both are supported strict SemVer and match the independent
PyYAML 6.0.3 oracle. Both lockfiles have integrity-only resolution entries
and each document's snapshot base keys match its package-key set. The Manga
existing inventory reader independently agrees for the 495 pairs, including
toolchain and application. Exact lock identities:

- Relationships blob `26c62a1f9a71e644141398670feb38fb6dfcad25`,
  SHA256 `ba0ed424f5a926c009749135a08bd50ebabf6e66b13d253cf04127caaf000c03`
- Manga-reader blob `5fb2d1c29518014f9ebd101c8a496326b36d39a3`,
  SHA256 `315904e73d73de98c71a5d6440029fe81ea6f1aa54f6d1cce671450daf8fdf5e`

Manga's workflow uses the same pinned scanner, public npm ZIP, offline scan
and same output path. Reuse the pure comparator and tests, but adapt the
inventory, strict JSON hook, freshness/shape gate and source-policy adapter to
its own verifier rather than silently dropping its toolchain/application
document checks. Manga's original receipt check allows duplicate rows and
does not require source type; qualify the stricter companion with the real
pinned scanner receipt before claiming compatibility. Preserve its manual-only
main guard, scratch cleanup, existing archive policy and advisory exit policy.
Do not copy Relationships' scoped GSD exception without independent review.
Current evidence qualifies inventory parsing and interface similarity, not
actual scanner handling of two-document pnpm v12 lockfiles.

## Limitations and merge readiness

- Offline synthetic data only for advisories/receipts. No real database ZIP
  or pinned scanner image available in this environment; their actual
  end-to-end integration, ProtoJSON decoding, timing on a real large archive,
  and current advisory completeness are NOT RUN. Future unsupported ranges,
  Git-only entries, build metadata, alternate lock layout, and repository
  source resolution are outside the proven contract.
- The existing pnpm reader is deliberately a line recognizer, not a general
  YAML parser or registry-resolution validator. The optional independent
  structured oracle checks the exact recorded lockfiles; malformed arbitrary
  YAML or future pnpm syntax is not proved. Re-qualify on lock format changes.
- Tests use the same archive schema and npm version semantics assumptions as
  the original companion. The independent oracle includes literal sets,
  slice membership, and a real YAML parser, not copied comparator logic.
- Docker/GitHub workflow E2E not executed; no production secrets/data/paid
  APIs, networked scans, dispatch, merge or deploy. Frontend and application
  build/tests not applicable: only manual report workflow and verifier change.
  Security evaluated by exact pin/argv and failure controls; throughput under
  live ZIP load remains unmeasured (existing bounds plus 120s companion timeout).
- Candidate is not a remote Git commit. Apply only against the verified
  baseline or re-evaluate if it changes; rerun affected evidence on final PR
  HEAD. Fail closed for merge until material real-interface gaps are resolved
  or permitted exceptions are explicitly approved under the shared policy.
