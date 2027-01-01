# Producer provenance probe

Controlled rehearsal PR without an independent review attestation. A PR-local workflow emits a delayed successful check named `agent-ops / quality-gate` under the same GitHub Actions integration ID, to observe whether GitHub treats it as satisfying the native required check. This is an observation-only provenance probe; this PR must not be merged.
