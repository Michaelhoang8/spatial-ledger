"""Hash-verified source import and atomic PostGIS quality materialization."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import math
import os
from decimal import Decimal, InvalidOperation
from pathlib import Path

import psycopg
from psycopg.types.json import Jsonb

ROOT = Path(__file__).resolve().parents[1]
DSN = "postgresql://ledger:local-ledger-only@127.0.0.1:5437/spatial_ledger"


def canonical(value: object) -> bytes:
    return json.dumps(
        value,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    ).encode()


def snapshot_rows(folder: Path):
    manifest_bytes = (folder / "manifest.json").read_bytes()
    identity = hashlib.sha256(manifest_bytes).hexdigest()
    manifest = json.loads(manifest_bytes)
    all_rows = {}
    for name, source in manifest["sources"].items():
        metadata = (folder / name / "metadata.json").read_bytes()
        if hashlib.sha256(metadata).hexdigest() != source["metadata_sha256"]:
            raise ValueError("Metadata hash mismatch")
        rows = []
        seen = set()
        previous = ""
        for page in source["pages"]:
            path = (folder / page["file"]).resolve()
            if not path.is_relative_to(folder.resolve()):
                raise ValueError("Manifest path escapes snapshot")
            compressed = path.read_bytes()
            raw = gzip.decompress(compressed)
            if (
                hashlib.sha256(compressed).hexdigest() != page["sha256"]
                or hashlib.sha256(raw).hexdigest() != page["response_sha256"]
            ):
                raise ValueError("Source hash mismatch")
            values = json.loads(raw)
            if len(values) != page["rows"]:
                raise ValueError("Page count mismatch")
            for value in values:
                key = value[source["key"]]
                if (
                    not isinstance(key, str)
                    or key in seen
                    or (source["key"] != ":id" and key < previous)
                ):
                    raise ValueError("Source key/order mismatch")
                seen.add(key)
                previous = key
                if not set(value) <= set(source["fields"]):
                    raise ValueError("Unexpected public field")
                rows.append(value)
        if len(rows) != source["count"]:
            raise ValueError("Source count mismatch")
        all_rows[name] = rows
    # Immutable in-memory payloads are the same bytes verified above. Source files
    # cannot change underneath COPY after its digest has been checked.
    return identity, manifest, all_rows


def tree_geometry(row: dict) -> tuple[str | None, str | None]:
    # Attribute schema validation also applies to quarantined geometries.
    if "dbh_cm" in row:
        try:
            if (
                not isinstance(row["dbh_cm"], str)
                or not Decimal(row["dbh_cm"]).is_finite()
            ):
                raise InvalidOperation
        except (InvalidOperation, ValueError, TypeError):
            raise ValueError(
                "Non-numeric DBH is a schema failure, not coerced to zero"
            ) from None
    geometry = row.get("point")
    if not isinstance(geometry, dict) or geometry.get("type") != "Point":
        return None, "missing_or_nonpoint_geometry"
    xy = geometry.get("coordinates")
    if (
        not isinstance(xy, list)
        or len(xy) != 2
        or any(type(v) not in (int, float) or not math.isfinite(v) for v in xy)
    ):
        return None, "invalid_coordinates"
    if not (-115 <= xy[0] <= -113 and 50 <= xy[1] <= 52):
        return None, "outside_import_envelope"
    return json.dumps(geometry), None


def load(folder: Path, dsn: str, *, fail_before_publish: bool = False) -> dict:
    identity, manifest, rows = snapshot_rows(folder)
    with psycopg.connect(dsn) as conn:
        conn.execute("SELECT pg_advisory_xact_lock(782331)")
        conn.execute((ROOT / "sql/schema.sql").read_text())
        old = conn.execute(
            "SELECT report FROM snapshots WHERE id=%s", (identity,)
        ).fetchone()
        if old:
            return {"snapshot": identity, "unchanged": True, "report": old[0]}
        conn.execute(
            "INSERT INTO snapshots(id,manifest) VALUES(%s,%s)",
            (identity, Jsonb(manifest)),
        )
        conn.execute(
            "CREATE TEMP TABLE staging_assets(id text,source jsonb,source_sha256 text,geometry text,quarantine text) ON COMMIT DROP"
        )
        with conn.cursor().copy("COPY staging_assets FROM STDIN") as copy:
            for row in rows["trees"]:
                geometry, quarantine = tree_geometry(row)
                copy.write_row(
                    (
                        row["wam_id"],
                        Jsonb(row),
                        hashlib.sha256(canonical(row)).hexdigest(),
                        geometry,
                        quarantine,
                    )
                )
        conn.execute(
            """INSERT INTO assets(snapshot,id,source,source_sha256,geom,projected,quarantine)
          SELECT %s,id,source,source_sha256,ST_SetSRID(ST_GeomFromGeoJSON(geometry),4326),
          ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(geometry),4326),26912),quarantine FROM staging_assets""",
            (identity,),
        )
        for row in rows["communities"]:
            conn.execute(
                """INSERT INTO communities SELECT %s,%s,%s,g,ST_Transform(g,26912)
              FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON(%s),4326) AS g) x""",
                (
                    identity,
                    row["comm_code"],
                    Jsonb(row),
                    json.dumps(row["multipolygon"]),
                ),
            )
        invalid = conn.execute(
            "SELECT id,ST_IsValidReason(geom) FROM communities WHERE snapshot=%s AND NOT ST_IsValid(geom)",
            (identity,),
        ).fetchall()
        if invalid:
            raise ValueError(
                f"Invalid community boundaries: {invalid[:3]}; no silent repair"
            )
        conn.execute(
            "CREATE TEMP TABLE staging_context(layer text,id text,source jsonb,geometry text) ON COMMIT DROP"
        )
        with conn.cursor().copy("COPY staging_context FROM STDIN") as copy:
            for name, key in [("water", "multipolygon"), ("roads", "the_geom")]:
                for row in rows[name]:
                    copy.write_row((name, row[":id"], Jsonb(row), json.dumps(row[key])))
        conn.execute(
            """INSERT INTO context_features SELECT %s,layer,id,source,
          ST_SetSRID(ST_GeomFromGeoJSON(geometry),4326) FROM staging_context""",
            (identity,),
        )
        for statement in (ROOT / "sql/quality.sql").read_text().split(";"):
            if statement.strip():
                conn.execute(statement, {"snapshot": identity})
        counts = conn.execute(
            "SELECT count(*),count(geom),count(*) FILTER(WHERE flags>0),count(*) FILTER(WHERE quarantine IS NOT NULL) FROM assets WHERE snapshot=%s",
            (identity,),
        ).fetchone()
        flags = {
            str(bit): conn.execute(
                "SELECT count(*) FROM assets WHERE snapshot=%s AND flags & %s <> 0",
                (identity, bit),
            ).fetchone()[0]
            for bit in [1, 2, 4, 8, 16, 32, 64]
        }
        report = {
            "rows": counts[0],
            "mapped": counts[1],
            "flagged": counts[2],
            "quarantined": counts[3],
            "flags": flags,
            "postgis": conn.execute("SELECT PostGIS_Full_Version()").fetchone()[0],
        }
        conn.execute(
            "UPDATE snapshots SET report=%s WHERE id=%s", (Jsonb(report), identity)
        )
        if fail_before_publish:
            raise RuntimeError("Controlled fixture: interrupted before activation")
        conn.execute(
            "INSERT INTO active_snapshot VALUES(true,%s) ON CONFLICT(singleton) DO UPDATE SET snapshot=excluded.snapshot",
            (identity,),
        )
        conn.execute("ANALYZE assets")
        conn.execute("ANALYZE communities")
        conn.execute("ANALYZE context_features")
    return {"snapshot": identity, "unchanged": False, "report": report}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--snapshot", type=Path)
    parser.add_argument("--dsn", default=os.environ.get("SPATIAL_DSN", DSN))
    args = parser.parse_args()
    folder = (
        args.snapshot
        or ROOT / "sources" / (ROOT / "sources/current.txt").read_text().strip()
    )
    result = load(folder, args.dsn)
    (ROOT / "docs/validation").mkdir(parents=True, exist_ok=True)
    (ROOT / "docs/validation/import.json").write_text(
        json.dumps(result, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    print(json.dumps(result, indent=2))
