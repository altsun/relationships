# Merge-gate integration

This repository uses the canonical Agent Ops fail-closed merge gate:

- reusable workflow:
  `altsun/agent-ops/.github/workflows/merge-gate.yml@7851d84ca50e9a00c44d6b78b60d619a58ed0b5b`
- bridge: `.github/workflows/merge-gate-trigger.yml`
- local inventory: `.github/merge-gate/profile.v1.json`
- offline integrity check: `.github/merge-gate/check.py`

The canonical check is `agent-ops / quality-gate`. It is published for the
exact pull-request HEAD after GitHub-observed evidence is evaluated. The
mandatory workflow is `Relationships checks`, job `verify`; advisory scanners
cannot satisfy it.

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
