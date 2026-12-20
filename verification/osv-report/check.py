"""Verify Relationships' offline OSV receipts without exposing package names."""
import datetime as dt
import email.utils
from hashlib import sha256
from copy import deepcopy
from io import BytesIO
from itertools import product
import json
from pathlib import Path
import re
import sys
import zipfile
import zlib

LOCK = "pnpm-lock.yaml"
SIZE_LIMIT = 16 * 1024 * 1024
COMPONENT = r"[a-z0-9][a-z0-9._~-]*"
PACKAGE = rf"(?:@{COMPONENT}/)?{COMPONENT}"
VERSION = r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?"
ID = rf"({PACKAGE})@({VERSION})"
KEY = re.compile(rf"^  (?:'{ID}'|{ID}):(?: \{{\}})?$")
NOT_SCANNED, CLEAN, FINDINGS = "NOT SCANNED", "NO KNOWN FINDINGS", "FINDINGS"


def registry_inventory(content):
    """Count the supported pnpm 9 registry identities, not importer aliases or snapshots."""
    if "\t" in content or "\0" in content:
        raise ValueError("unsupported YAML")
    docs = re.split(r"(?m)^---[ ]*$", content)
    if docs and not docs[0].strip():
        docs.pop(0)
    if not 1 <= len(docs) <= 2:
        raise ValueError("unsupported document layout")
    inventory = set()
    for doc in docs:
        version, packages, seen_packages = False, False, False
        block = set()
        package_record = False
        for line in doc.splitlines():
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            if not line.startswith(" "):
                packages = False
                if line.startswith("lockfileVersion:"):
                    if version or line not in ("lockfileVersion: '9.0'", 'lockfileVersion: "9.0"', "lockfileVersion: 9.0"):
                        raise ValueError("unsupported lockfile version")
                    version = True
                elif line.startswith("packages:"):
                    if seen_packages or line not in ("packages:", "packages: {}"):
                        raise ValueError("unsupported packages mapping")
                    seen_packages = True
                    packages = line == "packages:"
                elif not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]*:(?: .*)?", line):
                    raise ValueError("unsupported top-level YAML")
                package_record = False
                continue
            if not packages:
                continue
            if line.startswith("    "):
                if not package_record:
                    raise ValueError("nested YAML without a package")
                continue
            entry = KEY.fullmatch(line)
            if entry is None:
                raise ValueError("non-registry or unsupported package identity")
            first_name, first_version, second_name, second_version = entry.groups()
            identity = (first_name or second_name, first_version or second_version)
            if identity in block:
                raise ValueError("duplicate identity")
            block.add(identity)
            package_record = True
        if not version:
            raise ValueError("missing lockfile version")
        inventory |= block
    if not inventory:
        raise ValueError("empty registry inventory")
    return inventory


def classify(code, payload, expected):
    """Only exact complete coverage and aligned exit status are successful states."""
    if code not in (0, 1) or not expected or not isinstance(payload, dict) or payload.get("errors"):
        return NOT_SCANNED
    rows = payload.get("results")
    if not isinstance(rows, list) or len(rows) != 1 or not isinstance(rows[0], dict):
        return NOT_SCANNED
    row = rows[0]
    source = row.get("source")
    if (
        not isinstance(source, dict)
        or source.get("type") != "lockfile"
        or source.get("path") not in (LOCK, "./" + LOCK, "/locks/" + LOCK)
    ):
        return NOT_SCANNED
    packages = row.get("packages")
    if not isinstance(packages, list) or not packages:
        return NOT_SCANNED
    received = set()
    found = False
    for item in packages:
        package = item.get("package") if isinstance(item, dict) else None
        if not isinstance(package, dict) or package.get("ecosystem") != "npm":
            return NOT_SCANNED
        identity = (package.get("name"), package.get("version"))
        if not all(isinstance(part, str) for part in identity) or identity in received:
            return NOT_SCANNED
        received.add(identity)
        findings = item.get("vulnerabilities", [])
        if not isinstance(findings, list) or any(
            not isinstance(advisory, dict) or not isinstance(advisory.get("id"), str) or not advisory["id"].strip()
            for advisory in findings
        ):
            return NOT_SCANNED
        found |= bool(findings)
    if received != expected:
        return NOT_SCANNED
    return {(0, False): CLEAN, (1, True): FINDINGS}.get((code, found), NOT_SCANNED)


def unique_json_keys(items):
    result = {}
    for key, value in items:
        if key in result:
            raise ValueError("duplicate advisory field")
        result[key] = value
    return result


def invalid_json_constant(_):
    raise ValueError("invalid JSON constant")


def timestamp(value):
    if not isinstance(value, str) or not re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?(?:Z|[+-][0-9]{2}:[0-9]{2})",
        value,
    ):
        raise ValueError("invalid advisory timestamp")
    dt.datetime.fromisoformat(value)


GSD_RECORD = "GSD-2022-1000008"
GSD_NPM_NAME = "faker.js"
GSD_SHA256 = "9e0ee2d4b16a78a94c0260eecc478588daa3bb22c0b5bd6c614cd6e719a2d63c"


def permit_reviewed_no_range(member, content, expected, digest):
    """Exclude only this exact unusable record when it cannot affect the lock."""
    return (
        bool(expected)
        and member == GSD_RECORD + ".json"
        and all(name != GSD_NPM_NAME for name, _ in expected)
        and sha256(content).hexdigest() == digest
    )


def advisory_has_active_npm(content, *, reviewed_no_range=False):
    """Conservative OSV shape check, not a complete schema or match validator."""
    record = json.loads(
        content.decode("utf-8"), object_pairs_hook=unique_json_keys, parse_constant=invalid_json_constant
    )
    if not isinstance(record, dict) or not isinstance(record.get("id"), str) or not record["id"].strip():
        raise ValueError("missing advisory identity")
    timestamp(record.get("modified"))
    withdrawn = "withdrawn" in record
    if withdrawn:
        timestamp(record["withdrawn"])
    affected = record.get("affected", [])
    if not isinstance(affected, list) or (not affected and not withdrawn):
        raise ValueError("missing affected data")
    active_npm = False
    for entry in affected:
        if not isinstance(entry, dict):
            raise ValueError("malformed affected entry")
        if "package" not in entry:
            continue  # Cross-ecosystem OSV entries can be GIT-only.
        package = entry["package"]
        if not isinstance(package, dict) or not all(
            isinstance(package.get(key), str) and package[key].strip() for key in ("ecosystem", "name")
        ):
            raise ValueError("malformed affected package")
        if package["ecosystem"] != "npm":
            continue
        versions, ranges = entry.get("versions", []), entry.get("ranges", [])
        if not isinstance(versions, list) or not all(isinstance(v, str) and v for v in versions):
            raise ValueError("malformed npm versions")
        if not isinstance(ranges, list) or any(
            not isinstance(r, dict)
            or r.get("type") not in ("SEMVER", "ECOSYSTEM", "GIT")
            or not isinstance(r.get("events"), list)
            or not r["events"]
            or any(
                not isinstance(event, dict)
                or len(event) != 1
                or not all(
                    name in ("introduced", "fixed", "last_affected", "limit")
                    and isinstance(value, str) and value.strip()
                    and (r["type"] != "SEMVER" or (name == "introduced" and value == "0")
                         or re.fullmatch(VERSION, value) is not None)
                    for name, value in event.items()
                )
                for event in r["events"]
            )
            for r in ranges
        ):
            raise ValueError("malformed npm ranges")
        if not withdrawn:
            if not versions and not ranges:
                if reviewed_no_range and (
                    record["id"] == GSD_RECORD
                    and len(affected) == 1
                    and package["name"] == GSD_NPM_NAME
                    and package.get("purl") == "pkg:npm/faker.js"
                    and "versions" not in entry
                    and "ranges" not in entry
                ):
                    continue  # The identified npm package is absent from the exact lock.
                raise ValueError("npm advisory has no affected versions or ranges")
            active_npm = True
    return active_npm


def recent_database(headers, now):
    values = [
        line.partition(":")[2].strip()
        for line in headers.splitlines()
        if line.lower().startswith("last-modified:")
    ]
    if len(values) != 1:
        return False
    try:
        stamp = email.utils.parsedate_to_datetime(values[0])
        return stamp.tzinfo is not None and dt.timedelta() <= now - stamp <= dt.timedelta(days=7)
    except (ValueError, TypeError, OverflowError):
        return False


def database_accepted(headers, now, archive, expected=None, *, reviewed_digest=GSD_SHA256):
    if not recent_database(headers, now):
        return False
    try:
        with zipfile.ZipFile(archive) as db:
            members = db.infolist()
            if (
                not 0 < len(members) <= 250_000
                or len({member.filename for member in members}) != len(members)
                or sum(member.file_size for member in members) > 2 * 1024**3
            ):
                return False
            active_npm = False
            for member in members:
                with db.open(member) as data:
                    if not member.is_dir() and member.filename.endswith(".json"):
                        if member.file_size > 8 * 1024 * 1024:
                            return False
                        content = data.read()
                        active_npm |= advisory_has_active_npm(
                            content,
                            reviewed_no_range=permit_reviewed_no_range(
                                member.filename, content, expected, reviewed_digest
                            ),
                        )
                    else:
                        while data.read(65536):
                            pass  # Verify CRC without extracting or buffering other members.
            return active_npm
    except (OSError, ValueError, TypeError, OverflowError, RuntimeError, EOFError,
            RecursionError, zipfile.BadZipFile, zlib.error):
        return False


def read_text(path):
    path = Path(path)
    if not 0 < path.stat().st_size <= SIZE_LIMIT:
        raise ValueError("invalid size")
    return path.read_text(encoding="utf-8")



def verify_workflow_routing(workflow):
    """Bound the actual workflow's report routing; no scanner or network."""
    from subprocess import run

    # Guard the YAML subset consumed here and the ordering. Only a grammar-
    # checked shell suffix/alternation is ever executed from the input.
    before_paths = """name: Relationships OSV dependency report (advisory)
on:
  workflow_dispatch:
  push:
    branches: [main]
    paths:
"""
    after_paths = """
permissions:
  contents: read

concurrency:
  group: osv-dependency-report-${{ github.event_name }}
  cancel-in-progress: false

jobs:
  report:
    if: github.repository == 'altsun/relationships' && github.ref == 'refs/heads/main' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - name: Require exact main event
        shell: bash
        run: |
"""
    after_guard = """      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7
        with:
          persist-credentials: false
          ref: ${{ github.sha }}
      - name: Check offline report policy with synthetic receipts
        run: |
          python3 -B verification/osv-report/check.py
          python3 -B verification/osv-report/test-npm-coverage.py
          python3 -B verification/osv-report/test-runner.py
      - name: Report advisories for the committed pnpm lockfile
        shell: bash
        run: |
"""
    if not workflow.startswith(before_paths) or workflow.count(after_paths) != 1:
        raise AssertionError("unexpected trigger, privilege, or report job")
    path_block, rest = workflow[len(before_paths):].split(after_paths, 1)
    if not re.fullmatch(r"(?:      - '[A-Za-z0-9_./-]+'\n)+", path_block):
        raise AssertionError("unexpected path filter grammar")
    configured_paths = re.findall(r"'([^']+)'", path_block)
    if len(set(configured_paths)) != len(configured_paths):
        raise AssertionError("duplicate path filter")
    if rest.count(after_guard) != 1:
        raise AssertionError("unexpected checkout or report step")
    guard, scanner = rest.split(after_guard, 1)
    guard_pattern = r'''          case "\$GITHUB_REPOSITORY:\$GITHUB_REF:\$GITHUB_EVENT_NAME" in
            [A-Za-z0-9/|:_-]+\) ;;
            \*\) printf '%s\\n' 'NOT SCANNED \(out-of-scope event\)'; exit 2 ;;
          esac
'''
    if not re.fullmatch(guard_pattern, guard) or any(
        line.strip() and not line.startswith("          ") for line in scanner.splitlines()
    ):
        raise AssertionError("unexpected runner guard or extra executable step")

    # Independent policy oracle. These are the lock, workflow, and every
    # verifier file executed by the report job. Docs and case aliases must not
    # count, and a new executed verifier must be added to both lists.
    watched, unrelated = (
        (
            "pnpm-lock.yaml",
            ".github/workflows/osv-dependency-report.yml",
            "verification/osv-report/check.py",
            "verification/osv-report/npm-coverage.py",
            "verification/osv-report/test-npm-coverage.py",
            "verification/osv-report/test-runner.py",
        ),
        ("docs/README.md", "apps/web/src/index.ts", "PNPM-LOCK.YAML"),
    )
    witnesses = watched + unrelated
    if set(configured_paths) != set(watched):
        raise AssertionError("unintended scan paths")
    watched_mask = (1 << len(watched)) - 1

    def expected(repo, ref, event, mask):
        if (repo, ref) != ("altsun/relationships", "refs/heads/main"):
            return False
        if event == "workflow_dispatch":
            return True
        return event == "push" and bool(mask & watched_mask)

    cases = admitted = 0
    for repo, ref, event in product(
        ("altsun/relationships", "altsun/Relationships", "fork/relationships"),
        ("refs/heads/main", "refs/heads/MAIN", "refs/heads/feature", "refs/tags/main", "refs/pull/1/merge"),
        ("push", "workflow_dispatch", "pull_request", "pull_request_target", "schedule"),
    ):
        runner = run(
            ["bash", "--noprofile", "--norc", "-c", guard],
            env={"GITHUB_REPOSITORY": repo, "GITHUB_REF": ref, "GITHUB_EVENT_NAME": event},
            capture_output=True, text=True, check=False, timeout=3,
        )
        if runner.stderr or (runner.returncode, runner.stdout) not in (
            (0, ""), (2, "NOT SCANNED (out-of-scope event)\n"),
        ):
            raise AssertionError("guard did not return an intentional verdict")
        # Denials are tested here even if GitHub would skip scheduling the job.
        if (runner.returncode == 0) != expected(repo, ref, event, 1):
            raise AssertionError("runner guard changed exact event/repository/ref handling")
        for mask in range(1 << len(witnesses)):
            changes = {p for i, p in enumerate(witnesses) if mask & (1 << i)}
            triggered = event == "workflow_dispatch" or (
                event == "push" and ref == "refs/heads/main" and bool(changes.intersection(configured_paths))
            )
            # GitHub's string expression comparisons are case insensitive.
            job = repo.lower() == "altsun/relationships" and ref.lower() == "refs/heads/main" and event in (
                "push", "workflow_dispatch",
            )
            actual = triggered and job and runner.returncode == 0
            if actual != expected(repo, ref, event, mask):
                raise AssertionError((repo, ref, event, changes))
            admitted += int(actual)
            cases += 1
    if (cases, admitted) != (38400, 1016):
        raise AssertionError("route policy became vacuous or miscounted")
    return cases, admitted


def workflow_route_controls(workflow):
    cases, admitted = verify_workflow_routing(workflow)
    mutations = (
        ("    branches: [main]", "    branches: [main, feature]", "unexpected trigger"),
        ("      - 'pnpm-lock.yaml'\n", "", "unintended scan paths"),
        ("      - 'pnpm-lock.yaml'\n", "      - 'docs/README.md'\n", "unintended scan paths"),
        ("      - 'verification/osv-report/npm-coverage.py'\n", "", "unintended scan paths"),
        ("          python3 -B verification/osv-report/test-runner.py\n", "", "unexpected checkout or report step"),
        ("  contents: read", "  contents: write", "unexpected trigger"),
        ("            altsun/relationships:refs/heads/main:push|", "            ", "runner guard changed"),
        ("refs/heads/main:workflow_dispatch) ;;",
         "refs/heads/main:workflow_dispatch|altsun/relationships:refs/heads/MAIN:workflow_dispatch) ;;",
         "runner guard changed"),
        ("          ref: ${{ github.sha }}", "          ref: main", "unexpected checkout"),
    )
    for before, after, error in mutations:
        if workflow.count(before) != 1:
            raise AssertionError("negative-control anchor drift")
        try:
            verify_workflow_routing(workflow.replace(before, after, 1))
        except AssertionError as exc:
            if error not in str(exc):
                raise
        else:
            raise AssertionError("workflow mutant survived: " + before)
    print(f"{cases} bounded routing states, {admitted} positive cases, {len(mutations)} rejected controls")

def self_test():
    workflow = Path(__file__).resolve().parents[2] / ".github/workflows/osv-dependency-report.yml"
    workflow_route_controls(workflow.read_text(encoding="utf-8"))
    app = """lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      alias:
        version: alpha@1.0.0
packages:
  alpha@1.0.0:
    resolution: {integrity: test-only}
  '@scope/beta@2.0.0-rc.1': {}
snapshots:
  alpha@1.0.0(@scope/beta@2.0.0-rc.1): {}
"""
    boot = """lockfileVersion: '9.0'
packages:
  pnpm@11.25.0: {}
"""
    single = {("alpha", "1.0.0"), ("@scope/beta", "2.0.0-rc.1")}
    assert registry_inventory(app) == single
    assert registry_inventory(boot + "---\n" + app) == single | {("pnpm", "11.25.0")}
    assert registry_inventory("lockfileVersion: '9.0'\n---\n" + app) == single
    invalid = (
        app.replace("'9.0'", "'6.0'"),
        app.replace("alpha@1.0.0:", "alpha@file:t.tgz:"),
        app.replace("  '@scope/beta@2.0.0-rc.1': {}", "  alpha@1.0.0: {}"),
        boot + "---\n" + boot + "---\n" + app,
        "lockfileVersion: '9.0'\npackages: {}\n",
        app.replace("packages:", "packages: *external"),
    )
    for value in invalid:
        try:
            registry_inventory(value)
        except ValueError:
            pass
        else:
            raise AssertionError("unacceptable lock accepted")

    def entry(name, version):
        return {"package": {"name": name, "version": version, "ecosystem": "npm"}}

    entries = [entry("alpha", "1.0.0"), entry("@scope/beta", "2.0.0-rc.1")]
    coverages = ("exact", "subset", "extra", "wrong-version", "duplicate", "wrong-ecosystem", "empty")
    cases = 0
    for state in product((0, 1, 2, 124), coverages, (True, False), (True, False), (True, False), (True, False)):
        code, coverage, same_source, lock_source, errors, found = state
        scenarios = {
            "exact": deepcopy(entries),
            "subset": [deepcopy(entries[0])],
            "extra": deepcopy(entries) + [entry("wrong", "8.0.0")],
            "wrong-version": [entry("alpha", "1.0.1"), deepcopy(entries[1])],
            "duplicate": deepcopy(entries) + [deepcopy(entries[1])],
            "wrong-ecosystem": [{"package": {**entries[0]["package"], "ecosystem": "PyPI"}}, deepcopy(entries[1])],
            "empty": [],
        }
        packages = scenarios[coverage]
        if found and packages:
            packages[0]["vulnerabilities"] = [{"id": "SYNTHETIC-ONLY"}]
        source = "/locks/pnpm-lock.yaml" if same_source else "/locks/other"
        source_type = "lockfile" if lock_source else "artifact"
        receipt = {"results": [{"source": {"path": source, "type": source_type}, "packages": packages}]}
        if errors:
            receipt["errors"] = ["synthetic-partial"]
        accepted = {
            (0, "exact", True, True, False, False): CLEAN,
            (1, "exact", True, True, False, True): FINDINGS,
        }
        assert classify(code, receipt, single) == accepted.get(state, NOT_SCANNED), state
        cases += 1

    now = dt.datetime(2026, 12, 18, 12, tzinfo=dt.timezone.utc)

    def archive_with(*records):
        buffer = BytesIO()
        with zipfile.ZipFile(buffer, "w") as z:
            for index, raw in enumerate(records):
                z.writestr(f"record-{index}.json", raw)
        return buffer.getvalue()

    stamp = "2026-12-18T00:00:00Z"
    npm = {
        "package": {"ecosystem": "npm", "name": "example-only"},
        "ranges": [{"type": "SEMVER", "events": [{"introduced": "0"}, {"fixed": "1.0.0"}]}],
    }
    pypi = {"package": {"ecosystem": "PyPI", "name": "cross-ecosystem"}, "versions": ["1.0.0"]}
    active = {"id": "SYNTHETIC-ONLY", "modified": stamp, "affected": [pypi, npm]}
    withdrawn = {"id": "WITHDRAWN-ONLY", "modified": stamp, "withdrawn": stamp}
    valid = archive_with(json.dumps(active).encode(), json.dumps(withdrawn).encode())
    damaged = valid.replace(b"example-only", b"EXAMPLE-ONLY", 1)
    invalid_crc_ok = archive_with(json.dumps(active).encode(), b'{"unterminated":')
    npm_missing = archive_with(json.dumps({**active, "affected": [pypi]}).encode())
    empty_payload = archive_with(json.dumps({**active, "affected": []}).encode())
    withdrawn_npm_only = archive_with(json.dumps({**active, "withdrawn": stamp}).encode())
    shape_error = archive_with(json.dumps({
        **active, "affected": [pypi, {**npm, "ranges": ["not-a-range"]}],
    }).encode())
    missing_range = archive_with(json.dumps({
        **active, "affected": [pypi, {"package": npm["package"]}],
    }).encode())
    duplicate_json = archive_with(json.dumps(active).encode().replace(
        b'{"id":', b'{"id":"DUPLICATE","id":', 1
    ))
    for rejected in (invalid_crc_ok, npm_missing, empty_payload, withdrawn_npm_only,
                     shape_error, missing_range, duplicate_json):
        with zipfile.ZipFile(BytesIO(rejected)) as db:
            assert db.testzip() is None  # Prior CRC-only gate accepted these archives.
    assert valid != damaged
    archives = {
        "valid-mixed": valid, "crc-invalid": damaged, "malformed-json": invalid_crc_ok,
        "no-npm": npm_missing, "missing-affected": empty_payload, "withdrawn-only": withdrawn_npm_only,
        "malformed-npm-range": shape_error, "missing-npm-range": missing_range,
        "duplicate-advisory-field": duplicate_json, "empty": b"",
    }
    content_tools = {**npm, "package": {"ecosystem": "npm", "name": "ContentTools"}}
    old_next = {
        "package": {"ecosystem": "npm", "name": "next"},
        "ranges": [{"type": "ECOSYSTEM", "events": [{"introduced": "13.0"}, {"fixed": "14.2.30"}]}],
    }
    invalid_semver = {**old_next, "ranges": [{"type": "SEMVER", "events": [{"introduced": "13.0"}]}]}
    for label, item in (("case-preserved", content_tools), ("ecosystem-endpoint", old_next),
                        ("abbreviated-semver", invalid_semver)):
        archives[label] = archive_with(json.dumps({**active, "affected": [item]}).encode())
    accepted = set(product((0, 7), ("valid-mixed", "case-preserved", "ecosystem-endpoint")))
    for age, case in product((-1, 0, 7, 8), archives):
        modified = now - dt.timedelta(days=age)
        header = "Last-Modified: " + email.utils.format_datetime(modified, usegmt=True)
        assert database_accepted(header, now, BytesIO(archives[case])) is ((age, case) in accepted), (age, case)
    # A separate oracle expects acceptance only for the named, unchanged witness,
    # when unrelated to a nonempty lock and accompanied by a usable advisory.
    target = {"ecosystem": "npm", "name": "faker.js", "purl": "pkg:npm/faker.js"}
    witness = {"id": "GSD-2022-1000008", "modified": stamp, "affected": [{"package": target}]}
    reviewed = json.dumps(witness).encode()
    fixture_hash = sha256(reviewed).hexdigest()
    fresh = "Last-Modified: " + email.utils.format_datetime(now, usegmt=True)
    for right_path, exact_bytes, unrelated, present, usable in product((False, True), repeat=5):
        path = "GSD-2022-1000008.json" if right_path else "other/GSD-2022-1000008.json"
        data = reviewed if exact_bytes else reviewed + b" "
        expected = {("different", "1.0.0")} if unrelated else {("faker.js", "1.0.0")}
        if not present:
            expected = set()
        buffer = BytesIO()
        with zipfile.ZipFile(buffer, "w") as z:
            z.writestr(path, data)
            if usable:
                z.writestr("usable.json", json.dumps(active).encode())
        buffer.seek(0)
        assert database_accepted(
            fresh, now, buffer, expected, reviewed_digest=fixture_hash
        ) is all((right_path, exact_bytes, unrelated, present, usable))

    # Even a synthetic digest match cannot bypass canonical advisory structure.
    for mutated in (
        {**witness, "id": "OTHER"},
        {**witness, "affected": [{"package": {**target, "name": "elsewhere"}}]},
        {**witness, "affected": [{"package": {**target, "purl": "pkg:npm/other"}}]},
        {**witness, "affected": [{"package": target, "versions": []}]},
        {**witness, "affected": [{"package": target}, {"package": target}]},
        {**witness, "modified": "not-a-date"},
    ):
        data = json.dumps(mutated).encode()
        buffer = BytesIO()
        with zipfile.ZipFile(buffer, "w") as z:
            z.writestr("GSD-2022-1000008.json", data)
            z.writestr("usable.json", json.dumps(active).encode())
        buffer.seek(0)
        assert not database_accepted(
            fresh, now, buffer, single, reviewed_digest=sha256(data).hexdigest()
        )
    print(f"{cases} bounded receipt cases, 9 extraction cases, 52 database controls and 38 scoped record controls passed")


def main(args):
    if not args:
        self_test()
        return 0
    try:
        command, *paths = args
        if command == "db" and len(paths) == 3:
            expected = registry_inventory(read_text(paths[2]))
            accepted = database_accepted(
                read_text(paths[0]), dt.datetime.now(dt.timezone.utc), Path(paths[1]), expected
            )
            return 0 if accepted else 2
        if command == "inventory" and len(paths) == 1:
            print(f"{len(registry_inventory(read_text(paths[0])))} locked registry identities")
            return 0
        if command == "receipt" and len(paths) == 4:
            code, lock, report, stderr = paths
            if Path(stderr).stat().st_size:
                raise ValueError("scanner diagnostics")
            verdict = classify(int(code), json.loads(read_text(report)), registry_inventory(read_text(lock)))
            print(verdict)
            return 2 if verdict == NOT_SCANNED else 0
    except (OSError, UnicodeError, ValueError, RecursionError):
        pass
    if args[0] == "receipt":
        print(NOT_SCANNED)
    return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
