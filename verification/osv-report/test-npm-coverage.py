"""Independent known answers and hostile/missing receipt and archive controls."""
import importlib.util
from itertools import product
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location("npm_coverage", Path(__file__).with_name("npm-coverage.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
VERSION = "1.5.0"
NAME = "dot-fixture-alpha"
EXPECTED = {("npm", NAME, VERSION, "SYNTH-RANGE"), ("npm", NAME, VERSION, "SYNTH-EXPLICIT")}
PIN = { (NAME, VERSION), ("dot-fixture-beta", "2.0.0"), ("dot-fixture-tool", "3.0.0") }
# Literal two-document fixture: overlap is a set union, not a second copy.
LOCK = b"""---
lockfileVersion: '9.0'
packages:
  dot-fixture-alpha@1.5.0: {}
  dot-fixture-tool@3.0.0: {}
snapshots:
  dot-fixture-alpha@1.5.0: {}
  dot-fixture-tool@3.0.0: {}
---
lockfileVersion: '9.0'
packages:
  dot-fixture-alpha@1.5.0: {}
  dot-fixture-beta@2.0.0: {}
snapshots:
  dot-fixture-alpha@1.5.0(dot-fixture-beta@2.0.0): {}
  dot-fixture-beta@2.0.0: {}
"""
MOD = "2026-01-01T00:00:00Z"


def entry(name=NAME, **evidence):
    return {"package": {"name": name, "ecosystem": "npm"}, **evidence}


def record(identifier, *affected, **fields):
    return {"id": identifier, "modified": MOD, "affected": list(affected), **fields}


def span(i, stop, end):
    return {"type": "SEMVER", "events": [{"introduced": i}, {stop: end}]}


def enc(value):
    return json.dumps(value).encode()


BASE = [
    record("SYNTH-RANGE", entry(ranges=[span("1.0.0", "last_affected", "1.5.0")])),
    record("SYNTH-EXPLICIT", entry(versions=[VERSION]), aliases=["SYNTH-ALIAS"]),
    record("SYNTH-FIXED", entry(ranges=[span("0", "fixed", VERSION)])),
    record("SYNTH-NEIGHBOR", entry("dot-fixture-unlocked", versions=[VERSION])),
    record("SYNTH-WITHDRAWN", entry(versions=[VERSION]), withdrawn=MOD),
    record("SYNTH-FOREIGN", {"package": {"ecosystem": "PyPI", "name": NAME}, "versions": [VERSION]}),
]


def receipt(tuples=EXPECTED):
    return {"results": [{"source": {"path": "/locks/pnpm-lock.yaml", "type": "lockfile"},
                        "packages": [{"package": {"name": n, "version": v, "ecosystem": "npm"},
                                      "vulnerabilities": [{"id": aid} for eco, x, y, aid in sorted(tuples)
                                                          if eco == "npm" and (x, y) == (n, v)]}
                                     for n, v in sorted(PIN)]}]}


class Coverage(unittest.TestCase):
    def setUp(self):
        self.scratch = tempfile.TemporaryDirectory()
        self.addCleanup(self.scratch.cleanup)
        self.path = Path(self.scratch.name) / "all.zip"

    def make(self, records):
        with zipfile.ZipFile(self.path, "w", zipfile.ZIP_DEFLATED) as z:
            for i, item in enumerate(records):
                z.writestr(f"{i}.json", item if isinstance(item, bytes) else enc(item))
        self.sha = module.file_sha(self.path.read_bytes())

    def match(self, r, engine_exit=1):
        return module.verify(LOCK, self.path, self.sha, enc(r), engine_exit)

    def test_two_document_inventory_is_exact_union(self):
        # PIN is literal: tool is first-document-only, beta is second-only,
        # and shared alpha must occur once. No receipt or scanner is needed.
        self.assertSetEqual(module.report.registry_inventory(LOCK.decode("utf-8")), PIN)

    def test_expected_identity_and_exact_tuples(self):
        self.make(BASE)
        result, code = self.match(receipt())
        self.assertEqual(code, 0)
        self.assertEqual({tuple(t) for t in result["expected_tuples"]}, EXPECTED)
        self.assertEqual(result["counts"]["relevant_withdrawn_ids"], 1)
        self.assertEqual(result["counts"]["relevant_active_ids"], 3)
        self.assertEqual(result["archive_sha256"], self.sha)
        self.assertEqual(result["receipt_provenance"], "UNATTESTED BY THIS TOOL")

    def test_zero_with_no_true_match_is_only_agreement(self):
        self.make(BASE[2:])
        result, code = self.match(receipt(set()), 0)
        self.assertEqual(code, 0)
        self.assertEqual(result["comparison"], "TUPLE AGREEMENT FOR SUPPLIED SNAPSHOT")
        self.assertEqual(result["expected_tuples"], [])

    def test_false_clean_full_inventory_fails(self):
        self.make(BASE)
        result, code = self.match(receipt(set()), 0)
        self.assertEqual(code, 2)
        self.assertEqual({tuple(t) for t in result["missing_from_scanner"]}, EXPECTED)

    def test_wrong_advisory_even_when_count_unchanged_fails(self):
        self.make(BASE)
        mutant = {("npm", NAME, VERSION, "SYNTH-ALIAS"), ("npm", NAME, VERSION, "SYNTH-RANGE")}
        result, code = self.match(receipt(mutant))
        self.assertEqual(code, 2)
        self.assertEqual(result["unexpected_in_scanner"], [("npm", NAME, VERSION, "SYNTH-ALIAS")])

    def test_partial_inventory_and_null_source_fail(self):
        self.make(BASE)
        partial = receipt()
        partial["results"][0]["packages"] = partial["results"][0]["packages"][:1]
        with self.assertRaisesRegex(ValueError, "inventory"):
            self.match(partial)
        wrong = receipt()
        wrong["results"][0]["source"]["path"] = None
        with self.assertRaisesRegex(ValueError, "receipt source"):
            self.match(wrong)

    def test_wrong_exit_is_not_receipt_agreement(self):
        self.make(BASE)
        with self.assertRaisesRegex(ValueError, "exit inconsistent"):
            self.match(receipt(), 0)

    def test_opaque_missing_casefold_and_git_only_relevant_never_pass(self):
        for candidate in (entry(versions=["1.5"]), entry(versions=["1.5.0+build"]),
                          entry(), entry(NAME.upper(), versions=[VERSION]),
                          entry(ranges=[{"type": "GIT", "repo": "https://invalid.example/project",
                                         "events": [{"introduced": "0"}]}])):
            with self.subTest(candidate=candidate):
                self.make(BASE + [record("SYNTH-UNKNOWN", candidate)])
                result, code = self.match(receipt())
                self.assertEqual(code, 2)
                self.assertEqual(result["counts"]["unresolved_entries"], 1)

    def test_archive_and_receipt_duplicate_json_keys_rejected(self):
        self.make(BASE + [b'{"id":"one","id":"two","affected":[]}'])
        with self.assertRaisesRegex(ValueError, "duplicate advisory field"):
            self.match(receipt())
        self.make(BASE)
        with self.assertRaisesRegex(ValueError, "duplicate advisory field"):
            module.verify(LOCK, self.path, self.sha, b'{"results":[],"results":[]}', 0)

    def test_archive_duplicate_ids_and_empty_identity_only(self):
        self.make(BASE + [BASE[0]])
        with self.assertRaisesRegex(ValueError, "duplicate advisory identity"):
            self.match(receipt())
        self.make([record("SYNTH-EMPTY")])
        with self.assertRaisesRegex(ValueError, "no active npm"):
            self.match(receipt())

    def test_unattested_archive_or_missing_receipt_does_not_pass(self):
        self.make(BASE)
        with self.assertRaisesRegex(ValueError, "SHA256"):
            module.verify(LOCK, self.path, "0" * 64)
        result, code = module.verify(LOCK, self.path, self.sha)
        self.assertEqual(code, 2)
        self.assertEqual(result["comparison"], "NOT RUN (NO SCANNER RECEIPT)")

    def test_bounded_interval_membership_against_literal_set_oracle(self):
        universe = [f"1.0.{i}" for i in range(6)]
        checked = 0
        for lower in range(len(universe)):
            for upper in range(lower, len(universe)):
                for stop in ("fixed", "last_affected"):
                    if lower == upper and stop == "fixed":
                        continue
                    limits = span(universe[lower], stop, universe[upper])
                    for explicit_index in range(-1, len(universe)):
                        # Oracle uses explicit slicing/union from case indices;
                        # no calls into the comparator or event code.
                        explicit = universe[explicit_index:explicit_index + 1] if explicit_index >= 0 else []
                        wanted = set(universe[lower:upper + (stop == "last_affected")]) | set(explicit)
                        actual = set(module.applicability({"versions": explicit, "ranges": [limits]}, universe))
                        self.assertEqual(actual, wanted)
                        checked += len(universe)
        self.assertEqual(checked, 1512)

    def test_bounded_tuple_model(self):
        # Literal powerset oracle. Each advisory affects exactly one pin, no
        # computed ranges. Distinct tool/app entries witness both documents.
        universe = [("npm", "dot-fixture-alpha", "1.5.0", "SYNTH-A"),
                    ("npm", "dot-fixture-beta", "2.0.0", "SYNTH-B"),
                    ("npm", "dot-fixture-tool", "3.0.0", "SYNTH-C")]
        sets = [{t for i, t in enumerate(universe) if mask & (1 << i)}
                for mask in range(8)]
        # Unrelated active record makes the empty expected set non-vacuous.
        anchor = record("SYNTH-ANCHOR", entry("not-locked", versions=["1.0.0"]))
        count, accepted = 0, 0
        for expected in sets:
            self.make([anchor] + [record(a, entry(n, versions=[v])) for _, n, v, a in expected])
            for actual, status in product(sets, (0, 1, 2)):
                want = expected == actual and status == int(bool(actual))
                try:
                    result, code = self.match(receipt(actual), status)
                    got = code == 0
                    if got:
                        self.assertEqual(set(map(tuple, result["expected_tuples"])), expected)
                except ValueError as exc:
                    self.assertIn("exit inconsistent", str(exc))
                    got = False
                self.assertEqual(got, want, (expected, actual, status))
                count += 1
                accepted += got
        self.assertEqual((count, accepted), (192, 8))

    def test_source_type_duplicate_rows_and_duplicate_advisory_rejected(self):
        self.make(BASE)
        for kind in ("source", "row", "advisory"):
            data = receipt()
            row = data["results"][0]
            if kind == "source":
                row["source"]["type"] = "artifact"
            elif kind == "row":
                row["packages"].append(row["packages"][0])
            else:
                row["packages"][0]["vulnerabilities"].append(
                    row["packages"][0]["vulnerabilities"][0])
            with self.subTest(kind=kind), self.assertRaisesRegex(
                    ValueError, "receipt source|duplicate or conflicting"):
                self.match(data)

    def test_oracle_edge_literals(self):
        oracle = [
            (span("1.0.0", "fixed", "2.0.0"), "1.0.0", True),
            (span("1.0.0", "fixed", "2.0.0"), "2.0.0", False),
            (span("1.0.0", "last_affected", "2.0.0"), "2.0.0", True),
            (span("1.0.0", "last_affected", "2.0.0"), "0.9.9", False),
            (span("0", "fixed", "2.0.0"), "0.0.0-alpha", True),
            (span("0", "fixed", "2.0.0"), "2.0.0-rc.2", True),
            (span("0", "fixed", "2.0.0-rc.10"), "2.0.0-rc.2", True),
            (span("0", "fixed", "2.0.0-rc.2"), "2.0.0-rc.10", False),
        ]
        for interval, pin, affected in oracle:
            with self.subTest(pin=pin, interval=interval):
                self.assertEqual(bool(list(module.applicability({"ranges":[interval]}, [pin]))), affected)
        with self.assertRaises(module.Unsupported):
            list(module.applicability({"ranges":[span("2.0.0", "fixed", "2.0.0")]}, ["2.0.0"]))


if __name__ == "__main__":
    unittest.main(verbosity=2)
