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
     "test-npm-coverage.py", "test_wrong_advisory_even_when_count_unchanged_fails"),
    ("discard-toolchain-document", "check.py",
     "for doc in docs:", "for doc in docs[-1:]:",
     "test-npm-coverage.py", "test_expected_identity_and_exact_tuples"),
    ("ignore-archive-digest", "npm-coverage.py",
     "if observed != expected_sha:", "if False:",
     "test-npm-coverage.py", "test_unattested_archive_or_missing_receipt_does_not_pass"),
    ("ignore-header-digest", "npm-coverage.py",
     "if file_sha(header) != args.headers_sha256:", "if False:",
     "test-runner.py", "case='mutate-header'"),
)


def main():
    for name, file, old, new, test, witness in MUTANTS:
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
            proc = subprocess.run([sys.executable, "-B", str(target/test)],
                capture_output=True, text=True, env={**os.environ, "PYTHONDONTWRITEBYTECODE":"1"},
                timeout=60)
            report = proc.stdout+proc.stderr
            # unittest labels a failed case (assertion) distinctly from ERROR
            # for an unexpected exception. Require the specific witness.
            assert proc.returncode == 1 and "FAIL:" in report and witness in report, (name, report)
            print(f"KILLED {name}: {witness}")
    print(f"{len(MUTANTS)} targeted source mutants killed; no survivors")


if __name__ == "__main__":
    main()
