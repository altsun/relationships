"""Targeted source mutants; expected tests must fail on the relevant assertion."""
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]

# Each mutant has a specifically expected failing control. An import error or
# other crash isn't a killed mutant.
MUTANTS = (
    ("equal-count-instead-of-equal-tuples", "npm-coverage.py",
     "if unknown or actual != expected:", "if unknown or len(actual) != len(expected):",
     "test-npm-coverage.py", "Coverage.test_wrong_advisory_even_when_count_unchanged_fails", ""),
    ("discard-toolchain-document", "check.py",
     "for doc in docs:", "for doc in docs[-1:]:",
     "test-npm-coverage.py", "Coverage.test_two_document_inventory_is_exact_union", ""),
    ("ignore-archive-digest", "npm-coverage.py",
     "if observed != expected_sha:", "if False:",
     "test-npm-coverage.py", "Coverage.test_unattested_archive_or_missing_receipt_does_not_pass", ""),
    ("ignore-header-digest", "npm-coverage.py",
     "if file_sha(header) != args.headers_sha256:", "if False:",
     "test-runner.py", "Runner.test_replay", " (case='mutate-header')"),
)


def named_assertion_failed(status, stderr, test_name, suffix=""):
    method = test_name.rsplit(".", 1)[1]
    wanted = f"FAIL: {method} (__main__.{test_name}){suffix}"
    outcomes = [line for line in stderr.splitlines()
                if line.startswith(("FAIL: ", "ERROR: ", "UNEXPECTED SUCCESS: "))]
    return status == 1 and outcomes == [wanted]


def check_attribution():
    test, suffix = "Runner.test_replay", " (case='mutate-header')"
    fail = "FAIL: test_replay (__main__.Runner.test_replay)"
    exact = fail + suffix
    error = "ERROR: test_replay (__main__.Runner.test_replay)" + suffix
    unrelated = "FAIL: test_elsewhere (__main__.Fixture.test_elsewhere)"
    cases = (
        (1, f"witness log\n{exact}\nAssertionError: expected\n", True),
        (1, f"{error}\n{unrelated}\n", False),
        (1, f"{unrelated}\nTraceback: {test}{suffix}\n", False),
        (1, f"{fail} (case='mutate-config')\n", False),
        (1, f"{exact}\n{exact}\n", False),
        (1, f"{exact}\n{error}\n", False),
        (0, f"{exact}\n", False),
    )
    for status, stderr, expected in cases:
        if named_assertion_failed(status, stderr, test, suffix) != expected:
            raise AssertionError((status, stderr, expected))
    print("Assertion attribution: one positive and six negative controls passed")


def main():
    check_attribution()
    for name, file, old, new, test, witness, suffix in MUTANTS:
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp)/"verification/osv-report"
            shutil.copytree(HERE, target, ignore=shutil.ignore_patterns("__pycache__"))
            workflow = Path(tmp)/".github/workflows/osv-dependency-report.yml"
            workflow.parent.mkdir(parents=True)
            shutil.copyfile(ROOT/".github/workflows/osv-dependency-report.yml", workflow)
            path = target/file
            original = path.read_text()
            assert original.count(old) == 1
            path.write_text(original.replace(old, new))
            proc = subprocess.run([sys.executable, "-B", str(target/test), witness],
                capture_output=True, text=True, env={**os.environ, "PYTHONDONTWRITEBYTECODE":"1"},
                timeout=60)
            if not named_assertion_failed(proc.returncode, proc.stderr, witness, suffix):
                raise AssertionError((name, proc.stderr))
            print(f"KILLED {name}: {witness}{suffix}")
    print(f"{len(MUTANTS)} targeted source mutants killed; no survivors")


if __name__ == "__main__":
    main()
