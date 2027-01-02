# Phase 1 merge and cleanup governance adoption

Risk L1: immutable policy-text identity. Add only canonical merge and post-merge
governance; no operational cleanup, settings/ruleset change, hook/workflow,
scanner code, application code, deployment or actual deletion in this patch.

Exact Relationships base 4ebfa22cd37d537b4ccdbc3e6089da1bd9017847, tree 59cf8aae8e4d48508ead78206cd0d80680360b9d, prior AGENTS Git blob
6ec8211acb8be8a4835e52374f1efa2f35cdedfe. Canonical Agent Ops merged revision
320b1385ca3cde6140c07b17b60bebab3d491efb, tree
94807cef25676eba5d5a0988a5def1d8804041d7, Git blob
d7c3cc5ebf3db68f9d466c8846d085e8c331758b, SHA-256
ad552438bec7f1661040a639dfbf916ac9dcbb29dc763d37a4eb8e6f9c490212.
The byte-exact 4,446-byte excerpt SHA-256
d854889acd1f950a5a92544c06860fb3f37f5723a807c17528c554b3b6b932ed
Git blob 3d56cd44ffcb3ba3b1b69d471dfd4b238d7f5049 adopts exactly the two
sections through their final content-line LF, excluding the inter-section
blank before Source code provenance. Full canonical source is verification
input only. Relative links inside excerpt refer to canonical repository;
follow immutable canonical links in AGENTS.md.

The accepted RPC #26 V2 verifier was adapted only for exact consumer base and
prior AGENTS blob (and fixture directory prefix). It proves exact five-path
scope, prior AGENTS bytes plus strict append, canonical source/excerpt hashes,
historical path preservation; actual Git index/tree entries must be ordinary
100644 blobs at stage zero and committed candidate must have exactly one
parent equal to BASE. Actual disposable Git fixtures with read-only alternate
object source model symlink/executable modes, nonzero stage, missing entry,
wrong/extra/no parent without real checkout/remote/refs mutation. Source
predicate omission tests reproduce false acceptance; rigorous identity
evidence, not live ruleset/cleanup proof.

Replay after staging:

    python -I -B verification/shared-rule-merge-cleanup-adoption/check.py --staged
    python -I -B -O verification/shared-rule-merge-cleanup-adoption/check.py --staged

For exact single-parent candidate commit replace --staged with full SHA.
BASE and its first-parent object must be available locally.

Preflight public active owner nonfork main, active ruleset 30976196
(PR/deletion/non-fast-forward), strict required quality gate 31045788
integration15368, zero bypass actors, no linear-history rule observed.
Merge/squash/rebase and automatic deletion currently enabled. Later owner
authorized normal settings must disable squash/rebase/auto-delete and narrow
allowed merge methods to merge, preserving other rules; not done here.
Open contributor/dependency PRs #183, #150, #144 all disjoint exact paths; recheck
prior to publishing, never touch their refs. Cloudflare Pages and Vercel existing auto-CD is existing,
owner-approved separately; no manual dispatch/deploy or workflow edit.

Phase 1 only; retain all real refs/worktrees and no operational cleanup even
if dry-run eligible. Phase 2 #309 remains HOLD. No paid CI, provider, credential,
scanner, deployment or mutation in this verification. Existing hosted CI is
a separate gate.

## Actual staged verification

Windows CPython 3.12.0 and native WSL Ubuntu-22.04 CPython3.10.12
(unshare -Urn, synthetic Git repository in native temporary filesystem),
normal and optimized, all four exit 0. Each: 64 finite identity worlds,
1 admitted, FP/FN=0/0; 7 independent literal safety witnesses, 15
reason-specific negatives, 6 content omission mutants killed; 2 actual
Git positive staged/committed, 25 actual metadata negatives (including
symlink/executable modes for every path, extra parent, nonzero stage,
missing path), 4 Git metadata omission mutants killed. Authority NONE.
Resulting AGENTS blob 52c01aec031ad944aeb58c2607509a574b553eb2. Canonical exact main
applicable ordinary 4/4 and CodeQL 3/3 success verified; fixture expected
skip. Native baseline allowed merge/squash/rebase, auto-merge disabled,
zero bypass. No settings, hooks, actual cleanup or deployment invoked.
