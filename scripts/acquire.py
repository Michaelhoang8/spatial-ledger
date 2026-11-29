"""Freeze selected public Calgary fields; publish only a fully reconciled snapshot."""

from __future__ import annotations

import argparse
import concurrent.futures
import gzip
import hashlib
import json
import os
import shutil
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCES = {
    "trees": (
        "tfs4-3wwa",
        "wam_id",
        "wam_id,tree_asset_cd,asset_type,asset_subtype,common_name,genus,species,dbh_cm,comm_code,modified_dt,point",
    ),
    "communities": (
        "surr-xmvs",
        "comm_code",
        "comm_code,name,class,sector,multipolygon",
    ),
    "water": ("47bt-eefd", ":id", ":id,feature_type,lake_name,multipolygon"),
    "roads": (
        "tqjs-vnhy",
        ":id",
        ":id,segment_id,full_name,ctp_class,built_status,the_geom",
    ),
}


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def fetch(url: str) -> bytes:
    req = urllib.request.Request(
        url, headers={"User-Agent": "SpatialLedger/2 public-data-research"}
    )
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=120) as response:
                return response.read()
        except (OSError, urllib.error.URLError):
            if attempt == 3:
                raise
            time.sleep(2**attempt)
    raise AssertionError("unreachable")


def query(dataset: str, **params: str) -> tuple[str, bytes]:
    url = f"https://data.calgary.ca/resource/{dataset}.json?" + urllib.parse.urlencode(
        params
    )
    return url, fetch(url)


def acquire_one(name: str, stage: Path) -> dict:
    dataset, key, fields = SOURCES[name]
    meta_url = f"https://data.calgary.ca/api/views/{dataset}.json"
    before = fetch(meta_url)
    metadata = json.loads(before)
    _, count_raw = query(dataset, **{"$select": "count(*)"})
    count = int(json.loads(count_raw)[0]["count"])
    folder = stage / name
    folder.mkdir()
    (folder / "metadata.json").write_bytes(before)
    pages = []
    seen: set[str] = set()
    previous = ""
    page_size = 25000 if name == "trees" else 500
    for offset in range(0, count, page_size):
        url, payload = query(
            dataset,
            **{
                "$select": fields,
                "$order": key,
                "$limit": str(page_size),
                "$offset": str(offset),
            },
        )
        rows = json.loads(payload)
        expected = min(page_size, count - offset)
        if len(rows) != expected:
            raise ValueError(f"{name}: page count changed")
        for row in rows:
            value = row[key]
            # Socrata's opaque :id order is native row-ID order, not lexical order
            # of its external row-xxxx spelling. Ordinary text keys are lexical.
            if (
                not isinstance(value, str)
                or value in seen
                or (key != ":id" and value < previous)
            ):
                raise ValueError(f"{name}: missing, duplicate or out-of-order key")
            seen.add(value)
            previous = value
        compressed = gzip.compress(payload, mtime=0)
        path = folder / f"{offset:07d}.json.gz"
        path.write_bytes(compressed)
        pages.append(
            {
                "file": f"{name}/{path.name}",
                "url": url,
                "rows": len(rows),
                "sha256": sha(compressed),
                "response_sha256": sha(payload),
                "bytes": len(compressed),
            }
        )
        print(f"{name}: {offset + len(rows):,}/{count:,}", flush=True)
    after = fetch(meta_url)
    _, count_after = query(dataset, **{"$select": "count(*)"})
    if json.loads(after).get("rowsUpdatedAt") != metadata.get(
        "rowsUpdatedAt"
    ) or json.loads(count_after) != json.loads(count_raw):
        raise ValueError(
            f"{name}: source changed during extraction; no snapshot accepted"
        )
    if len(seen) != count:
        raise ValueError("Source count did not reconcile")
    return {
        "dataset": dataset,
        "name": metadata["name"],
        "key": key,
        "fields": fields.split(","),
        "count": count,
        "rows_updated_at": metadata.get("rowsUpdatedAt"),
        "metadata_sha256": sha(before),
        "metadata_url": meta_url,
        "pages": pages,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=ROOT / "sources")
    args = parser.parse_args()
    args.output.mkdir(exist_ok=True)
    # Staging is distinct from every accepted snapshot. A failed refresh never edits
    # an old page or manifest; rename is on the same volume.
    with tempfile.TemporaryDirectory(prefix=".acquire-", dir=args.output) as temp:
        stage = Path(temp)
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            futures = {name: pool.submit(acquire_one, name, stage) for name in SOURCES}
            sources = {name: future.result() for name, future in futures.items()}
        manifest = {
            "version": 1,
            "retrieved_utc": datetime.now(timezone.utc).isoformat(),
            "licence": "Open Government Licence – City of Calgary",
            "licence_url": "https://data.calgary.ca/stories/s/u45n-7awa/",
            "attribution": "Contains information licensed under the Open Government Licence – City of Calgary.",
            "sources": sources,
        }
        encoded = (json.dumps(manifest, indent=2, ensure_ascii=False) + "\n").encode()
        identity = sha(encoded)
        destination = args.output / identity[:16]
        if not destination.exists():
            shutil.copytree(stage, destination)
        (destination / "manifest.json").write_bytes(encoded)
        temporary = args.output / "current.tmp"
        temporary.write_text(identity[:16] + "\n", encoding="utf-8", newline="\n")
        os.replace(temporary, args.output / "current.txt")
        print(f"Accepted snapshot {identity}")


if __name__ == "__main__":
    main()
