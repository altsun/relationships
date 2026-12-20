"""Offline qualification of generated pnpm v9 locks, optional PyYAML for the oracle.

Never used in the report workflow; no install or network. Use actual committed
lock bytes for qualification. JSON output contains aggregate counts and hashes.
"""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import runpy

import check

# The optional already-installed parser actually parses YAML mapping nodes;
# its expected identities do not depend on check.py's line regex.
import yaml


class UniqueLoader(yaml.BaseLoader):
    pass


def mapping(loader, node):
    pairs = loader.construct_pairs(node, deep=True)
    result = dict(pairs)
    if len(pairs) != len(result):
        raise ValueError("duplicate YAML key")
    return result


UniqueLoader.add_constructor("tag:yaml.org,2002:map", mapping)


def oracle(raw):
    docs = list(yaml.load_all(raw, Loader=UniqueLoader))
    assert 1 <= len(docs) <= 2
    wanted, count = set(), []
    for doc in docs:
        assert doc["lockfileVersion"] == "9.0"
        packages = doc.get("packages", {})
        snapshots = doc.get("snapshots", {})
        assert isinstance(packages, dict) and isinstance(snapshots, dict)
        # Split at the final @ (handles scoped names). Peer suffixes belong
        # only to snapshot identity, never create another registry tuple.
        assert set(k.split("(", 1)[0] for k in snapshots) == set(packages)
        assert all(set(v.get("resolution", {})) == {"integrity"}
                   for v in packages.values())
        pins = {tuple(k.rsplit("@", 1)) for k in packages}
        assert all(len(k) == 2 and all(k) for k in pins)
        wanted.update(pins)
        count.append({"package_keys": len(packages), "snapshot_keys": len(snapshots),
                      "registry_pairs": len(pins)})
    return wanted, count


def main():
    p = argparse.ArgumentParser()
    p.add_argument("lock", type=Path)
    p.add_argument("--manga-verifier", type=Path)
    args = p.parse_args()
    data = args.lock.read_bytes()
    wanted, docs = oracle(data)
    got = check.registry_inventory(data.decode("utf-8"))
    assert got == wanted and wanted
    spec = importlib.util.spec_from_file_location("npm_coverage", Path(__file__).with_name("npm-coverage.py"))
    companion = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(companion)
    for _, version in wanted:
        companion.semver(version)
    result = {"sha256": hashlib.sha256(data).hexdigest(), "git_blob_sha1": companion.git_blob_sha(data),
              "documents": docs, "union_pairs": len(wanted), "strict_semver_pairs": len(wanted),
              "yaml_oracle_equal": True, "pyyaml": yaml.__version__}
    if args.manga_verifier:
        manga = runpy.run_path(str(args.manga_verifier))["inventory"]
        assert manga(data.decode("utf-8")) == wanted
        result["manga_existing_inventory_equal"] = True
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    main()
