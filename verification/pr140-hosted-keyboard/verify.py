"""Offline admission proof/model and immutable source closure stage."""
import hashlib
import itertools
from pathlib import Path
import re
import subprocess
import sys

BASE = "0670836526a5503bbcd5500cf4b039cbc25c20d5"
HEAD = "f89f184ade5087cb22de29cb03a551f8fe3260f0"
TREE = "50a7ed593e318f2d30f42787b72cd5cb49bfa1be"
BRANCH = "mana/rel140-keyboard-witness-f89f184"
REF = "refs/heads/" + BRANCH
WORKFLOW = ".github/workflows/pr140-keyboard-witness.yml"
ADDITIONS = [".github/workflows/pr140-keyboard-witness.yml","verification/pr140-hosted-keyboard/README.md","verification/pr140-hosted-keyboard/requirements.txt","verification/pr140-hosted-keyboard/run.sh","verification/pr140-hosted-keyboard/verify.py"]
CLOSURE = {
    "apps/web/package.json": "ff9fa3918ca1affdcab84e9cc0771837871cee8a",
    "package.json": "fe4cdd33bfeeba34807101166b570eb4520ddcd6",
    "pnpm-workspace.yaml": "5dc5173bde629b6f4fc082e20e33d58c0173422e",
    "apps/api/package.json": "c7aa9c97349356f86955052c76fe10337e2b8a48",
    "apps/web/src/pages/CategoriesPage.tsx": "f3f9e158204d8d4e394a3d925bebcaa8eb2a176d",
    "apps/web/src/components/CategoryBadge.tsx": "8ed7901c7e55bcbd99fbaab9f936f9b794c442bc",
    "apps/web/src/components/ui/button.tsx": "09df753676cbb937c76c080deaea440a4345a28f",
    "apps/web/src/components/ui/input.tsx": "7d21babba91655ac1cd6a5ea630eb2ec18d2b52b",
    "apps/web/src/components/ui/card.tsx": "9bd5a2544be1d872eae1206faf587cfdd32001c7",
    "apps/web/src/lib/utils.ts": "bd0c391ddd1088e9067844c48835bf4abcd61783",
    "verification/category-swatches/fixture.jsx": "2f0642555a874e261b63e1dca844395c04c9fd0f",
    "verification/category-swatches/keyboard.py": "08776a5a01070cc8754a1d676bb17b5f74fd485d",
    "verification/category-swatches/test.mjs": "95185df55a998aea133373c0ab36b1777ade57bc",
    "pnpm-lock.yaml": "90d7ef065e28b9585f914178ce2aa00b4d0aaa86",
}
KEYBOARD = "verification/category-swatches/keyboard.py"
HARNESS = "verification/category-swatches/test.mjs"
ORIGINAL_KEYBOARD = "08776a5a01070cc8754a1d676bb17b5f74fd485d"
ADAPTED_KEYBOARD = "263d0a21278f1bed44761a1cca7d3d17ab87c879"
LAUNCH = b"    browser = driver.chromium.launch(\n"
SANDBOX_LINE = b"        chromium_sandbox=True,\n"
PINS = (
    "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
    "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce",
    "actions/setup-python@a309ff8b426b58ec0e2a45f0f869d46889d02405",
    "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
)

class Hold(Exception):
    pass

def need(ok, reason):
    if not ok:
        raise Hold(reason)

def blob(raw):
    return hashlib.sha1(f"blob {len(raw)}\0".encode() + raw, usedforsecurity=False).hexdigest()

def git(root, *args):
    return subprocess.check_output(["git", "-C", str(root), *args])

def check_admission(text):
    need(re.search(r"^on:\n  push:\n    branches: \['" + re.escape(BRANCH) + r"'\]\npermissions:\n  contents: read\n", text, re.M) is not None, "trigger-permission")
    need(len(re.findall(r"^  [a-zA-Z0-9_-]+:\n    if:", text, re.M)) == 1, "job-count")
    need(not re.search(r"\b(?:secrets|pull_request_target|workflow_dispatch|repository_dispatch|id-token|write-all|upload-artifact)\b", text), "authority")
    need(tuple(re.findall(r"^      - uses: ([^\s]+)", text, re.M)) == PINS, "action-pin")
    need(text.count("persist-credentials: false") == 2, "credential-persistence")
    need(text.count("runs-on: ubuntu-22.04") == 1 and text.count("timeout-minutes: 12") == 1, "runner-bound")
    m = re.search(r"^    if: github.repository == '([^']+)' && github.event_name == '([^']+)' && github.ref == '([^']+)' && github.run_attempt == (\d+)$", text, re.M)
    need(m is not None, "guard-shape")
    repo, event, ref, attempt = m.groups()
    need(f"ref: '{HEAD}'" in text and "repository: altsun/relationships" in text, "candidate-pin")
    need(text.count("run:") == 1 and "verification/pr140-hosted-keyboard/run.sh" in text, "one-entrypoint")
    # Independent literal oracle derived from owner one-run policy, not from parsed guard.
    allowed = {("altsun/relationships", "push", REF, "1")}
    worlds = itertools.product(("altsun/relationships", "other/repo"), ("push", "pull_request", "pull_request_target", "workflow_dispatch", "schedule"), (REF, "refs/heads/main", "refs/heads/preview/test", "refs/pull/140/merge"), ("1", "2"))
    count = accepted = 0
    for row in worlds:
        actual = row == (repo, event, ref, attempt)
        need(actual == (row in allowed), "admission")
        count += 1
        accepted += actual
    need(accepted == 1, "non-vacuity")
    return count

def check_runner(text):
    # Explicit source-bound constraints; this is a static consistency check,
    # not proof of Linux isolation or of the behavior of external toolchains.
    need(text.count("unshare --user --map-current-user --net -- env -i") == 2, "namespace-invocation")
    need('[[ "$(readlink /proc/self/ns/net)" != "$outside" && "$(id -u)" != 0 ]]' in text, "namespace-identity")
    need('ip link set dev lo up' in text and '/proc/net/dev' in text and '/proc/net/route' in text and '/proc/net/ipv6_route' in text and 'witness.invalid' in text, "network-preflight")
    need(text.index('outside preflight') < text.index('npm install') if 'outside preflight' in text else
         text.index('"$outside" preflight') < text.index('npm install'), "preflight-order")
    need(not re.search(r"\b(?:sudo|setcap|cap-add|--privileged|--no-sandbox)\b", text), "privilege")
    need("--frozen-lockfile --ignore-scripts" in text and "pnpm@11.25.0" in text, "frozen-install")
    need("--only-binary=:all: --require-hashes --no-deps" in text, "wheel-hashes")
    need(text.count('--enable-sandbox "$source"') == 1 and
         text.count('--check-sandbox-copy "$source"') == 1 and
         text.index('--enable-sandbox "$source"') < text.index('--check-sandbox-copy "$source"') <
         text.index("node verification/category-swatches/test.mjs --keyboard"), "browser-sandbox-stage")
    need(text.count("node verification/category-swatches/test.mjs --keyboard") == 1 and
         "timeout --kill-after=10s 120s" in text, "one-harness")
    need(text.count("0b20b130e7edd9dd51873be867761295fe0cfad490c2b9a64f95bd3cfc08fa71") == 2,
         "browser-pin")


def runner_controls(root):
    text = (root / "verification/pr140-hosted-keyboard/run.sh").read_text(encoding="utf-8")
    check_runner(text)
    mutations = [
        ("unshare --user --map-current-user --net -- env -i", "env -i", "namespace-invocation"),
        ('[[ "$(readlink /proc/self/ns/net)" != "$outside" && "$(id -u)" != 0 ]]', "true", "namespace-identity"),
        ("ip link set dev lo up", "true", "network-preflight"),
        ("--frozen-lockfile --ignore-scripts", "--frozen-lockfile", "frozen-install"),
        ("--only-binary=:all: --require-hashes --no-deps", "--only-binary=:all: --no-deps", "wheel-hashes"),
        ("timeout --kill-after=10s 120s", "timeout 9999s", "one-harness"),
        ('--enable-sandbox "$source"', '--check-copy "$source"', "browser-sandbox-stage"),
        ('--check-sandbox-copy "$source"', '--check-copy "$source"', "browser-sandbox-stage"),
        ("0b20b130e7edd9dd51873be867761295fe0cfad490c2b9a64f95bd3cfc08fa71", "0"*64, "browser-pin"),
    ]
    for old, new, reason in mutations:
        mutant = text.replace(old, new, 1)
        need(mutant != text, "vacuous-runner-control")
        try:
            check_runner(mutant)
        except Hold as exc:
            need(str(exc) == reason, "wrong-runner-control-reason: "+reason)
        else:
            raise Hold("runner-negative-control-accepted")
    print(f"RUNNER STATIC PASS: one bounded entrypoint, {len(mutations)} reason-specific source controls")

def offline(root):
    text = (root / WORKFLOW).read_text(encoding="utf-8")
    n = check_admission(text)
    controls = [
        ("branches: ['"+BRANCH+"']", "branches: ['main']", "trigger-permission"),
        ("contents: read", "contents: write", "trigger-permission"),
        ("github.repository == 'altsun/relationships'", "github.repository == 'other/repo'", "admission"),
        ("github.event_name == 'push'", "github.event_name == 'pull_request'", "admission"),
        ("github.ref == '"+REF+"'", "github.ref == 'refs/heads/main'", "admission"),
        ("github.run_attempt == 1", "github.run_attempt == 2", "admission"),
        ("persist-credentials: false", "persist-credentials: true", "credential-persistence"),
        (PINS[0], "actions/checkout@v7", "action-pin"),
        ("ref: '"+HEAD+"'", "ref: 'main'", "candidate-pin"),
        ("timeout-minutes: 12", "timeout-minutes: 90", "runner-bound"),
        ("run: bash", "run: ${{ secrets.TOKEN }} bash", "authority"),
    ]
    for old, new, reason in controls:
        mutant = text.replace(old, new, 1)
        need(mutant != text, "vacuous-control")
        try:
            check_admission(mutant)
        except Hold as exc:
            need(str(exc) == reason, "wrong-control-reason: "+reason)
        else:
            raise Hold("negative-control-accepted")
    print(f"OFFLINE POLICY PASS: {n} admission worlds, 1 reachable acceptance, {len(controls)} rejected reason-specific controls")
    runner_controls(root)
    # Runtime-only trusted tree source check (offline proposal can be uncommitted).
    if (root / ".git").exists():
        changed = git(root, "diff", "--name-status", BASE, "HEAD").decode().splitlines()
        need(sorted(changed) == sorted("A\t"+p for p in ADDITIONS), "trusted-diff")
        print("TRUSTED DIFF PASS: only five additions")

def stage(candidate, dest):
    need(git(candidate, "rev-parse", "HEAD").decode().strip() == HEAD, "candidate-head")
    need(git(candidate, "rev-parse", "HEAD^{tree}").decode().strip() == TREE, "candidate-tree")
    print("EXACT CANDIDATE TREE PASS:", TREE)
    dest.mkdir(mode=0o700)
    for path, oid in CLOSURE.items():
        want = f"100644 blob {oid}\t{path}\n".encode()
        need(git(candidate, "ls-tree", "HEAD", "--", path) == want, "candidate-blob")
        raw = git(candidate, "show", "HEAD:"+path)
        need(blob(raw) == oid, "candidate-bytes")
        out = dest / path
        out.parent.mkdir(parents=True,exist_ok=True)
        out.write_bytes(raw)
    check_copy(dest)

def check_copy(dest, sandbox=False):
    for path, oid in CLOSURE.items():
        target = dest / path
        need(target.is_file() and not target.is_symlink() and target.resolve().is_relative_to(dest.resolve()), "ordinary-file")
        expected = ADAPTED_KEYBOARD if sandbox and path == KEYBOARD else oid
        need(blob(target.read_bytes()) == expected, "copy-blob")
    if sandbox:
        check_sandbox_bytes((dest / KEYBOARD).read_bytes(), (dest / HARNESS).read_bytes())
        print(f"SANDBOX COPY PASS: 13 original blobs + exact adapted keyboard {ADAPTED_KEYBOARD}")
    else:
        print(f"EXACT COPY PASS: {len(CLOSURE)} reviewed original blobs (copy check only)")


def sandbox_transform(original):
    need(blob(original) == ORIGINAL_KEYBOARD, "original-keyboard-blob")
    need(original.count(LAUNCH) == 1 and b"chromium_sandbox" not in original,
         "original-launch-shape")
    changed = original.replace(LAUNCH, LAUNCH + SANDBOX_LINE, 1)
    need(blob(changed) == ADAPTED_KEYBOARD and changed.replace(SANDBOX_LINE, b"", 1) == original,
         "sandbox-only-diff")
    return changed


def check_sandbox_bytes(changed, harness):
    # The reviewed shell-free direct Chromium invocation has no disabling flag;
    # the Playwright launch explicitly opts into its Chromium sandbox.
    joined = changed + b"\n" + harness
    forbidden = (b"--no-sandbox", b"--disable-setuid-sandbox", b"--disable-namespace-sandbox",
                 b"--disable-seccomp-filter-sandbox", b"chromium_sandbox=False",
                 b"chromium_sandbox = False")
    need(not any(flag in joined for flag in forbidden), "sandbox-bypass")
    need(changed.count(SANDBOX_LINE) == 1, "missing-browser-sandbox")
    need(blob(changed) == ADAPTED_KEYBOARD, "adapted-keyboard-blob")
    need(blob(harness) == CLOSURE[HARNESS], "original-harness-blob")


def sandbox_controls(original, harness):
    changed = sandbox_transform(original)
    check_sandbox_bytes(changed, harness)
    cases = [
        (changed.replace(SANDBOX_LINE,b"",1), harness, "missing-browser-sandbox"),
        (changed.replace(b"chromium_sandbox=True", b"chromium_sandbox=False",1), harness, "sandbox-bypass"),
        (changed, harness.replace(b'"--headless"',b'"--headless", "--no-sandbox"',1), "sandbox-bypass"),
        (changed.replace(b"expect(button).to_be_focused()",b"expect(button).to_be_hidden()",1), harness, "adapted-keyboard-blob"),
    ]
    for a,b,reason in cases:
        need(a != changed or b != harness, "vacuous-sandbox-control")
        try:
            check_sandbox_bytes(a,b)
        except Hold as exc:
            need(str(exc)==reason, "wrong-sandbox-control-reason")
        else:
            raise Hold("sandbox-negative-control-accepted")
    try:
        sandbox_transform(original + b" ")
    except Hold as exc:
        need(str(exc) == "original-keyboard-blob", "wrong-original-control-reason")
    else:
        raise Hold("original-negative-control-accepted")
    print("BROWSER SANDBOX ADAPTATION PASS: exact original/derived blob, 1 insertion, 5 reason-specific negative controls")
    return changed


def enable_sandbox(dest):
    need(dest.name == "source" and dest.parent.name.startswith("pr140-witness.") and not (dest / ".git").exists(),
         "scratch-only")
    check_copy(dest)
    path = dest / KEYBOARD
    changed = sandbox_controls(path.read_bytes(), (dest / HARNESS).read_bytes())
    # Only this disposable source copy changes; the contributor Git object and
    # original working branch never do. All other functional text is identical.
    path.write_bytes(changed)
    check_copy(dest, sandbox=True)

if __name__ == "__main__":
    try:
        mode, *args = sys.argv[1:]
        if mode == "--offline" and len(args)==1:
            offline(Path(args[0]))
        elif mode == "--stage" and len(args)==2:
            stage(Path(args[0]), Path(args[1]))
        elif mode == "--check-copy" and len(args)==1:
            check_copy(Path(args[0]))
        elif mode == "--enable-sandbox" and len(args)==1:
            enable_sandbox(Path(args[0]))
        elif mode == "--check-sandbox-copy" and len(args)==1:
            check_copy(Path(args[0]), sandbox=True)
        elif mode == "--sandbox-controls" and len(args)==2:
            sandbox_controls(Path(args[0]).read_bytes(), Path(args[1]).read_bytes())
        else:
            raise Hold("invalid-arguments")
    except (Hold, OSError, subprocess.CalledProcessError) as exc:
        print("HOLD:", exc, file=sys.stderr)
        sys.exit(1)
