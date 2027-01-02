# Merge-gate integration

This repository uses the canonical Agent Ops fail-closed merge gate:

- reusable workflow:
  `altsun/agent-ops/.github/workflows/merge-gate.yml@25893dba9c1b96b43274e85026f6cef52ae2fbec`
- bridge: `.github/workflows/merge-gate-trigger.yml`
- local inventory: `.github/merge-gate/profile.v1.json`
- offline integrity check: `.github/merge-gate/check.py`

The canonical check is `agent-ops / quality-gate`. It is published for the
exact pull-request HEAD after GitHub-observed evidence is evaluated. The
mandatory workflow is `Relationships checks`, job `verify`; advisory scanners
cannot satisfy it.

The public bridge triggers on completion of the required workflow and on
trusted review-attestation comment changes. GitHub's default public Actions
policy rejects `pull_request_target` at startup, so immediate PR-open or
draft/readiness lifecycle evaluation is not claimed unless the owner separately
approves that Actions event policy.

Run the local partial check from a checkout:

```sh
python .github/merge-gate/check.py --repo-root .
```

The local invocation without a canonical profile validates the local profile
schema version, repository and non-empty inventory, the bridge's full-SHA
reusable-workflow pin and matching `policy-revision`, the resolved `head-sha`
wiring, and the `workflow_run.workflows` list shape. It reports
`"canonical_profile_sha256": null` and does not verify canonical
required-workflow subscription, required-job coverage or the workflow file
digest. Those checks require the canonical Agent Ops profile at the pinned
commit. See [VERIFICATION.md](VERIFICATION.md) for the exact scope of each mode.

The gate is natively enforced on `main` by the additive ruleset
`agent-ops-quality-gate-relationships`. It requires the
`agent-ops / quality-gate` check from GitHub Actions integration `15368`,
enforces strict required status checks, targets only `refs/heads/main`, and has
no bypass actors. The existing baseline ruleset is preserved unchanged; see
[NATIVE-ENFORCEMENT.md](NATIVE-ENFORCEMENT.md). The gate remains fail-closed
and is never disabled to work around a CI failure.

If the bridge or pin must be rolled back, use a normal pull request and follow
the Agent Ops rollback runbook; never force-push or bypass required checks.
