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

The local invocation without a canonical profile verifies the pin and local
profile presence only. Full subscription, required-job and workflow-digest
verification is performed with the canonical Agent Ops profile at the pinned
commit.

The gate is workflow-ready, not a claim that live GitHub rulesets have been
activated. Native ruleset activation is a separate owner-approved change. If
the bridge or pin must be rolled back, use a normal pull request and follow the
Agent Ops rollback runbook; never force-push or bypass required checks.
