# One-time hosted keyboard witness for #140

Risk L3: scoped CI and isolation. This disposable non-main branch is **not**
a contributor PR or a release branch, and must not be merged. Only one
owner-approved ordinary signed push to `mana/rel140-keyboard-witness-f89f184`; no dispatch, rerun or
branch update. Existing branch previews may occur per owner-approved scope;
no deployment step, environment, write permission, secrets or artifacts
are introduced. Existing PR/CI gates are separate.

Trusted parent: `0670836526a5503bbcd5500cf4b039cbc25c20d5`. Reviewed contributor HEAD: `f89f184ade5087cb22de29cb03a551f8fe3260f0`, tree
`50a7ed593e318f2d30f42787b72cd5cb49bfa1be`. Verify trusted parent/diff, exact candidate commit/tree and
14 reviewed Git blobs independently before extracting just those public
sources to isolated scratch. No candidate .git/config, env template, API
implementation, real contacts or credentials are copied. Never execute
candidate code until all receipt and namespace preflights pass. Provision
frozen lock with pnpm11.25.0, no lifecycle, intact supply-chain checks,
Node24.24.0, Python3.10.12, official PyPI wheel hashes for Playwright1.62.0
and validated Chrome for Testing151.0.7922.34 rev1234 binary hash recorded
from the preceding WSL provisioning. Network is available only for trusted
official tool/dependency provisioning. Actual author harness runs with only
loopback in an isolated non-root Linux namespace, no external route or
successful reserved invalid-host lookup, fresh HOME and profile paths.
No sandbox bypass, sudo, capabilities, or retry. A preflight or runtime
failure is HOLD.

Independent admission oracle: only one tuple (own repo, push, exact
one-use branch, attempt1) may enter the one standard-hosted job. The
offline checker extracts the literal gate, compares against this independently
specified set over 80 bounded worlds, requires one reachable acceptance,
and exercises named negative controls. Run with Python normal and -O.
This is finite scoped policy evidence, not proof of GitHub's or namespace
implementation. Runtime evidence is still NOT RUN until the actual
hosted command exits0. A PASS means the author's unchanged functional assertions with the explicit
sandbox-only disposable adaptation completed DOM/selected-state and native Tab/Space/Enter focus, preview
paint, and stale negative controls. It does not prove live services,
production UI or security. Record run ID and tested full HEAD/base and
do not merge if they changed. Delete the ephemeral branch when safe
under separately approved cleanup; retain receipt in #140 review comment.

## Stronger browser isolation adaptation

Independent review found that Playwright's Chromium launch defaults to
disabling its Chromium sandbox. The one-time witness now binds the original
keyboard.py Git blob `08776a5a01070cc8754a1d676bb17b5f74fd485d` and exact unchanged
test.mjs, verifies all 14 original source blobs and the full contributor
tree first, then inserts exactly one `chromium_sandbox=True,` line at the
single launch point **only in the disposable source copy in the private
network namespace**. Derived keyboard Git blob `263d0a21278f1bed44761a1cca7d3d17ab87c879`
(SHA-256 `4c8755721a4e7117b44b28f37486afad02971c54ecda8b64123158f7c5c04a67`).
Byte-reversal of this insertion must equal the original. The other 13
source/lock blobs remain exact; no application or contributor branch changes.
The original direct Chromium launcher contains no sandbox-disabling flag;
require that it and the adapted Python launcher have none. No fallback if
Chromium sandbox or the network namespace is unavailable. In addition to
the two additional source-stage runner controls, the verifier accepts the
known-good sandbox insertion, refuses missing/false sandbox, a reintroduced
no-sandbox flag, an altered functional assertion and an altered original
keyboard blob. These are synthetic/static controls, not hosted execution.

Offline preparation on native Python 3.12.0: normal and optimized checks
both exited 0 (80 admission worlds, one reachable, 11/11 admission and 9/9
runner static controls; original keyboard and harness exact, 5/5 sandbox
adaptation controls). Separate disposable source-copy replay verified all
14 original blobs before the adaptation, then 13 unchanged plus the exact
derived keyboard, and rechecked all 14 originals after the copy change.
WSL `bash -n` passed. No functional source or contributor branch modified;
hosted runtime remains NOT RUN. No production data, secrets, or extra runs.
