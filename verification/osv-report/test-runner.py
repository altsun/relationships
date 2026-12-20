"""Replay the actual report shell using real local Git and inert adapters.

No Docker daemon, registry, HTTP call, GitHub event or network is used.
"""
import datetime as dt
import email.utils
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
import zipfile

HERE = Path(__file__).resolve().parent
WORKFLOW = HERE.parents[1] / ".github/workflows/osv-dependency-report.yml"
spec = importlib.util.spec_from_file_location("fixtures", HERE / "test-npm-coverage.py")
fx = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fx)

# Independent literal retained pin; do not import IMAGE from implementation.
IMAGE = "ghcr.io/google/osv-scanner:v2.8.0@sha256:50fc3820dc8119bb4475c8d2ae4a0c9483b66335595a9e0efa4dad230faa5b90"
ADAPTER = r'''
import hashlib, json, os, pathlib, sys
P = pathlib.Path
tool = P(sys.argv[0]).name
args = sys.argv[1:]
case = os.environ["CASE"]
root = P(os.environ["FIXTURE"])
image = os.environ["EXPECTED_IMAGE"]
def get(flag):
    return args[args.index(flag)+1]
def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()
def log(event, **fields):
    with (root/"events").open("a") as fd:
        fd.write(json.dumps({"event":event, **fields})+"\n")
def mutate(path, payload):
    path.chmod(0o600)
    path.write_bytes(payload)
if tool == "curl":
    log("download")
    assert args == ["--silent","--fail","--proto","=https","--max-time","180",
        "--max-filesize","536870912","--dump-header",get("--dump-header"),
        "--output",get("--output"),"--write-out","%{http_code}",
        "https://osv-vulnerabilities.storage.googleapis.com/npm/all.zip"]
    if case == "no-download":
        sys.exit(22)
    P(get("--output")).write_bytes((root/"archive").read_bytes())
    P(get("--dump-header")).write_bytes((root/("stale" if case == "stale" else "header")).read_bytes())
    print("200",end="")
elif tool == "docker":
    if args[0] == "pull":
        log("pull")
        assert args == ["pull","--platform=linux/amd64",image]
        sys.exit(1 if case == "no-pull" else 0)
    mounts = [args[i+1] for i,x in enumerate(args) if x=="--mount"]
    locks, dbdir = (P(m.split(",")[1].removeprefix("src=")) for m in mounts)
    # Compare whole argv, not just substrings or scanner exit.
    assert args == ["run","--rm","--platform=linux/amd64","--network=none",
        "--cap-drop=ALL","--read-only","--security-opt=no-new-privileges",
        "--user","65534:65534","--tmpfs","/tmp:rw,nosuid,nodev",
        "--env","HOME=/tmp","--env","OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY=/db",
        "--mount",f"type=bind,src={locks},dst=/locks,readonly",
        "--mount",f"type=bind,src={dbdir},dst=/db,readonly",
        "--workdir","/locks",image,"scan","source","--offline","--all-packages",
        "--format=json","--verbosity=warn","--config","/locks/osv-scanner.toml",
        "--lockfile","/locks/pnpm-lock.yaml"]
    lock, config, db, headers = (locks/"pnpm-lock.yaml", locks/"osv-scanner.toml",
        dbdir/"osv-scalibr/npm/all.zip", locks.parent/"npm.headers")
    assert lock.read_bytes() == (root/"lock").read_bytes()
    assert config.read_bytes() == b"\n"
    for path in (lock, config, db, headers):
        assert not path.stat().st_mode & 0o222
    log("scan", lock=sha(lock), archive=sha(db), headers=sha(headers), config=sha(config))
    if case == "mutate-lock":
        mutate(lock, lock.read_bytes()+b"\n")
    if case == "mutate-archive":
        mutate(db, db.read_bytes()+b"\n")
    if case == "mutate-header":
        mutate(headers, headers.read_bytes()+b"\n")
    if case == "mutate-config":
        mutate(config, b"forged\n")
    if case == "diagnostics":
        print("SYNTH-PRIVATE diagnostic", file=sys.stderr)
    mode = {"false-clean":"empty", "wrong-id":"wrong", "source":"source", "missing-pin":"partial",
            "empty":"empty"}.get(case,"findings")
    sys.stdout.buffer.write((root/mode).read_bytes())
    sys.exit(2 if case == "bad-status" else 0 if mode == "empty" else 1)
else:
    sys.exit(99)
'''


def shell_from_workflow():
    # The actual embedded run body, no duplicate shell implementation.
    text = WORKFLOW.read_text()
    marker = "      - name: Report advisories for the committed pnpm lockfile\n"
    block = text.split(marker, 1)[1].split("        run: |\n", 1)[1]
    assert all(not line.strip() or line.startswith("          ") for line in block.splitlines())
    return "\n".join(line[10:] for line in block.splitlines()) + "\n"


class Runner(unittest.TestCase):
    def replay(self, case):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            repo, binpath, home = (root/name for name in ("repo", "bin", "home"))
            for path in (repo, binpath, home):
                path.mkdir()
            # Isolate Git configuration and do not inherit credentials/proxies.
            env = {"PATH": str(binpath)+os.pathsep+os.defpath, "HOME": str(home),
                   "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": "/dev/null",
                   "FIXTURE": str(root), "CASE": case, "EXPECTED_IMAGE": IMAGE,
                   "PYTHONDONTWRITEBYTECODE": "1"}
            def git(*args):
                return subprocess.check_output(["git", *args], cwd=repo, env=env).decode().strip()
            git("init", "-q")
            lock = repo/"pnpm-lock.yaml"
            lock.write_bytes(fx.LOCK)
            git("add", "pnpm-lock.yaml")
            git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
                "commit", "-qm", "synthetic tracked lock")
            head = git("rev-parse", "HEAD")
            blob = git("rev-parse", "HEAD:pnpm-lock.yaml")
            env["GITHUB_SHA"] = "0"*40 if case == "wrong-commit" else head
            lock.write_bytes(b"dirty workspace input, must never be scanned\n")
            target = repo/"verification/osv-report"
            target.mkdir(parents=True)
            for name in ("check.py", "npm-coverage.py"):
                shutil.copyfile(HERE/name, target/name)
            (root/"lock").write_bytes(fx.LOCK)
            records = fx.BASE[2:] if case == "empty" else fx.BASE
            if case == "unsupported":
                records = records + [fx.record("SYNTH-OPAQUE", fx.entry(versions=["1.5"]))]
            with zipfile.ZipFile(root/"archive", "w") as z:
                for i, record in enumerate(records):
                    z.writestr(f"{i}.json", fx.enc(record))
            for name, age in (("header", 0), ("stale", 8)):
                stamp = dt.datetime.now(dt.timezone.utc)-dt.timedelta(days=age)
                (root/name).write_text("Last-Modified: "+email.utils.format_datetime(stamp, usegmt=True)+"\n")
            for name, tuples in (("findings", fx.EXPECTED), ("empty", set()),
                ("wrong", {("npm", fx.NAME, fx.VERSION, "SYNTH-WRONG"),
                           ("npm", fx.NAME, fx.VERSION, "SYNTH-RANGE")})):
                (root/name).write_bytes(fx.enc(fx.receipt(tuples)))
            partial = fx.receipt()
            partial["results"][0]["packages"].pop()
            (root/"partial").write_bytes(fx.enc(partial))
            wrong_source = fx.receipt()
            wrong_source["results"][0]["source"]["path"] = "/locks/wrong"
            (root/"source").write_bytes(fx.enc(wrong_source))
            for name in ("curl", "docker"):
                wrapper = binpath/name
                wrapper.write_text("#!/usr/bin/python3\n"+ADAPTER)
                wrapper.chmod(0o700)
            proc = subprocess.run(["bash", "-c", shell_from_workflow()], env=env, cwd=repo,
                                  text=True, capture_output=True, timeout=30)
            self.assertTrue((root/"events").exists(), (case, proc))
            logs = [json.loads(line) for line in (root/"events").read_text().splitlines()]
            self.assertNotIn("SYNTH-", proc.stdout+proc.stderr)
            self.assertNotIn(fx.NAME, proc.stdout+proc.stderr)
            if case in ("findings", "empty"):
                self.assertEqual(proc.returncode, 0, proc)
                self.assertIn("TUPLE AGREEMENT FOR SUPPLIED SNAPSHOT", proc.stdout)
                self.assertIn("FINDINGS;" if case == "findings" else "NO MATCHES IN VERIFIED SNAPSHOT;", proc.stdout)
                self.assertIn("commit="+head, proc.stdout)
                self.assertIn("lock-blob="+blob, proc.stdout)
                self.assertIn("image="+IMAGE, proc.stdout)
                self.assertIn("last-modified=", proc.stdout)
                self.assertEqual([r["event"] for r in logs], ["download", "pull", "scan"])
                scan = logs[-1]
                for label in ("lock", "archive", "headers", "config"):
                    self.assertIn(label+"-sha256="+scan[label], proc.stdout)
                digest = hashlib.sha256((root/case).read_bytes()).hexdigest()
                self.assertIn("receipt-sha256="+digest, proc.stdout)
                self.assertIn("locked-pairs=3", proc.stdout)
                self.assertIn("expected-tuples="+("2" if case=="findings" else "0"), proc.stdout)
            else:
                self.assertEqual(proc.returncode, 2, (case, proc))
                self.assertIn("NOT SCANNED", proc.stdout)
                self.assertNotIn("TUPLE AGREEMENT FOR SUPPLIED SNAPSHOT", proc.stdout)
                self.assertNotIn("NO MATCHES IN VERIFIED SNAPSHOT", proc.stdout)
                reasons = {"false-clean":"missing=2", "wrong-id":"missing=1",
                           "unsupported":"unresolved=1", "diagnostics":"scanner diagnostics",
                           "mutate-lock":"tracked lock changed",
                           "mutate-header":"staged headers changed",
                           "mutate-config":"staged config changed",
                           "mutate-archive":"invalid or changed companion input",
                           "bad-status":"invalid or changed companion input",
                           "source":"invalid or changed companion input",
                           "missing-pin":"invalid or changed companion input"}
                if case in reasons:
                    self.assertIn(reasons[case], proc.stdout)
                    self.assertEqual(logs[-1]["event"], "scan")
                else:
                    self.assertNotIn("scan", [r["event"] for r in logs])

    def test_replay(self):
        for case in ("findings", "empty", "false-clean", "wrong-id", "missing-pin",
                     "source", "bad-status", "diagnostics", "unsupported", "mutate-lock",
                     "mutate-archive", "mutate-header", "mutate-config", "wrong-commit",
                     "no-download", "stale", "no-pull"):
            with self.subTest(case=case):
                self.replay(case)


if __name__ == "__main__":
    unittest.main(verbosity=2)
