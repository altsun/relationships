# Native quality-gate enforcement

On 2027-01-02 the repository owner approved and activated the additive
ruleset `agent-ops-quality-gate-relationships` on `main`. It requires the
`agent-ops / quality-gate` check from GitHub Actions integration `15368`,
enforces strict required status checks, targets only `refs/heads/main`, and has
no bypass actors. The existing baseline ruleset is preserved unchanged.

The gate remains fail-closed and is never disabled to work around a CI
failure. This controlled acceptance change is a documentation-only PR.
