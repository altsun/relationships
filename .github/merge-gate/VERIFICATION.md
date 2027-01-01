# Merge-gate checker verification scope

`.github/merge-gate/check.py` has two distinct modes. Verification evidence in
pull requests and reviews must attribute each check to the mode that actually
performed it.

## Partial local check

```sh
python .github/merge-gate/check.py --repo-root .
```

Without `--canonical-profile` (and without a bundled
`.github/merge-gate/canonical-profile.v1.json`), this invocation reports
`"canonical_profile_sha256": null` and validates:

- the local profile schema version, repository and non-empty inventory;
- the bridge's full-SHA reusable-workflow pin and matching `policy-revision`;
- the bridge's resolved `head-sha` wiring; and
- the bridge's non-empty `workflow_run.workflows` list shape.

It does not verify the canonical required-workflow subscription, canonical
required-job coverage or the required workflow file digest.

## Canonical-profile integrity check

```sh
python .github/merge-gate/check.py --repo-root . \
  --canonical-profile /path/to/agent-ops/merge-gate/profiles/relationships.json
```

The canonical profile must come from the Agent Ops revision pinned by the
bridge. This invocation verifies the local profile as above and additionally
checks the canonical required-workflow subscription, that the local profile
keeps every canonical required job, and that the required workflow file digest
matches. It reports the non-null `canonical_profile_sha256`.

## Evidence wording

Attribute workflow-subscription, required-job coverage and workflow-digest
validation to the canonical-profile invocation. Describe the default local
invocation only as local-profile and bridge-shape validation.
