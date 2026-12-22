"""Re-judge a dataset's pinned corporate actions with the current rules, offline, into a new snapshot.

The old snapshot and dataset stay untouched. The new snapshot goes to its own destination so the
shared source root never holds two snapshots for one scope (collection would pick by name).
Pass the result to `experiments.dataset.collect --action-snapshot` with a new dataset root.
"""
import argparse
import json
from argparse import Namespace
from datetime import date
from pathlib import Path

import requests
from shared.data.kind_market import KindMarket
from shared.io import sha256

from .census_actions import build_census
from .freeze_resolution_snapshot import freeze_resolution_snapshot


class OfflineSession(requests.Session):
    def request(self, *args, **kwargs):
        raise RuntimeError("Offline re-judgment must not issue HTTP requests")


def pinned_inputs(dataset, source_root):
    """Scope and KRX masters of the snapshot a dataset pinned, each byte-checked."""
    pin = json.loads((dataset / "collection_action_pin.json").read_text())["official_actions"]["sha256"]
    descriptor = source_root / "official_actions/snapshots" / f"{pin}.json"
    if sha256(descriptor) != pin:
        raise ValueError(f"Pinned snapshot descriptor changed: {descriptor}")
    manifest = json.loads((descriptor.with_suffix("") / "manifest.json").read_text())
    sources = manifest["sources"]
    wanted = (sources["active_master_sha256"], sources["delisted_master_sha256"])
    for saved in sorted((source_root / "listing_history/masters").glob("*/manifest.json")):
        if (json.loads(saved.read_text()).get("active"), json.loads(saved.read_text()).get("delisted")) == wanted:
            master = saved.parent
            if (sha256(master / "active.parquet"), sha256(master / "delisted.parquet")) == wanted:
                return pin, manifest["scope"], master
    raise ValueError("Pinned KRX listing master not found")


def rebuild(dataset, source_root, census_dir, destination):
    pin, scope, master = pinned_inputs(dataset, source_root)
    if census_dir.exists():
        raise FileExistsError(f"Census output exists; choose a new directory: {census_dir}")
    census_dir.mkdir(parents=True)
    kind = source_root / "kind"
    args = Namespace(
        start=date.fromisoformat(scope["start"]), end=date.fromisoformat(scope["end"]),
        published_start=date.fromisoformat(scope["published_start"]),
        published_end=date.fromisoformat(scope["published_end"]), krx_days=source_root / "krx_days",
        active_master=master / "active.parquet", delisted_master=master / "delisted.parquet",
        output=census_dir, kind_company_cache=None, review_confirmations=None, sample=None, code=[],
        markets=scope["markets"], action_snapshot=(), automated=True,
        universe_start=date.fromisoformat(scope["universe_start"]), include_delisted=scope["include_delisted"],
        correction_cutoff=date.fromisoformat(scope["correction_cutoff"]),
    )
    # Same cache layout as collection's own census; budget 0 and no network keep it read-only in effect.
    client = KindMarket(kind, budget=0, session=OfflineSession())
    report = build_census(args, client)
    if client.calls or not report["ledger_complete"]:
        raise ValueError(f"Offline census incomplete: calls={client.calls}, see {census_dir / 'coverage.json'}")
    path = freeze_resolution_snapshot(census_dir, destination, krx_days=source_root / "krx_days",
                                      active_master=args.active_master, delisted_master=args.delisted_master,
                                      evidence_archives=(kind,))
    return {"previous_snapshot": pin, "snapshot": str(path), "training_reviews": report["training_review_count"]}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    for field in ("dataset", "source-root", "census-dir", "destination"):
        cli.add_argument(f"--{field}", required=True, type=Path)
    args = cli.parse_args()
    print(json.dumps(rebuild(args.dataset, args.source_root, args.census_dir, args.destination), indent=2))


if __name__ == "__main__":
    main()
