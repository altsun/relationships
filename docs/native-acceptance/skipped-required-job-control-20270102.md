# Skipped required-job control

Controlled rehearsal PR that sets the required `verify` job condition to false, so GitHub reports the mandatory job as skipped. The trusted gate must fail closed because the required workflow digest no longer matches the canonical profile, and must never merge. This rehearsal PR must not be merged.
