"""Reconcile every materialized tree against raw fields and independent Python GIS work.

Shapely/GEOS shares the geometry kernel with PostGIS; this is an independent
pipeline, not an independent geometry implementation. A separate ray-casting
oracle below checks sampled polygon membership without either spatial predicate.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import math
import os
import time
from collections import Counter
from pathlib import Path

import numpy as np
import psycopg
import pyproj
import shapely
from shapely import STRtree
from shapely.geometry import shape
from shapely.ops import transform

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DSN = "postgresql://ledger:local-ledger-only@127.0.0.1:5437/spatial_ledger"


def raw_rows(folder, manifest, name):
    for page in manifest["sources"][name]["pages"]:
        compressed = (folder / page["file"]).read_bytes()
        raw = gzip.decompress(compressed)
        assert hashlib.sha256(compressed).hexdigest() == page["sha256"]
        assert hashlib.sha256(raw).hexdigest() == page["response_sha256"]
        yield from json.loads(raw)


def ring_contains(point, ring):
    """Parity ray crossing; explicit closed-segment boundary membership."""
    x, y = point
    inside = False
    for a, b in zip(ring, ring[1:]):
        ax, ay = a
        bx, by = b
        cross = (x - ax) * (by - ay) - (y - ay) * (bx - ax)
        if (
            cross == 0
            and min(ax, bx) <= x <= max(ax, bx)
            and min(ay, by) <= y <= max(ay, by)
        ):
            return 2
        if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
            inside = not inside
    return int(inside)


def covers_raw(point, multipolygon):
    for polygon in multipolygon:
        outer = ring_contains(point, polygon[0])
        if outer == 2:
            return True
        if outer == 1:
            holes = [ring_contains(point, ring) for ring in polygon[1:]]
            if 2 in holes or 1 not in holes:
                return True
    return False


def verify(dsn):
    start = time.monotonic()
    folder = ROOT / "sources" / (ROOT / "sources/current.txt").read_text().strip()
    manifest_bytes = (folder / "manifest.json").read_bytes()
    snapshot = hashlib.sha256(manifest_bytes).hexdigest()
    manifest = json.loads(manifest_bytes)
    communities = list(raw_rows(folder, manifest, "communities"))
    geometries = np.array(
        [shape(row["multipolygon"]) for row in communities], dtype=object
    )
    assert all(shapely.is_valid(geometries))
    tree = STRtree(geometries)
    projector = pyproj.Transformer.from_crs(4326, 26912, always_xy=True)
    boundaries = [transform(projector.transform, g).boundary for g in geometries]
    raw = {r["wam_id"]: r for r in raw_rows(folder, manifest, "trees")}
    assert len(raw) == manifest["sources"]["trees"]["count"]
    repeated = Counter(tuple(r["point"]["coordinates"]) for r in raw.values())
    counts = Counter()
    max_xy_error = max_boundary_error = 0.0
    samples = []
    with psycopg.connect(dsn) as conn:
        conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        assert (
            conn.execute("SELECT snapshot FROM active_snapshot").fetchone()[0]
            == snapshot
        )
        context_counts = {}
        for layer, table, geometry_key, key in [
            ("communities", "communities", "multipolygon", "comm_code"),
            ("roads", "context_features", "the_geom", ":id"),
            ("water", "context_features", "multipolygon", ":id"),
        ]:
            expected_context = {r[key]: r for r in raw_rows(folder, manifest, layer)}
            assert len(expected_context) == manifest["sources"][layer]["count"]
            query = f"SELECT id,source,ST_AsBinary(geom) FROM {table} WHERE snapshot=%s"
            parameters = [snapshot]
            if table == "context_features":
                query += " AND layer=%s"
                parameters.append(layer)
            for identifier, source, geometry in conn.execute(query, parameters):
                expected = expected_context.pop(identifier)
                assert source == expected, (
                    f"Context source mismatch {layer}/{identifier}"
                )
                assert shape(expected[geometry_key]).equals_exact(
                    shapely.from_wkb(bytes(geometry)), 0
                ), f"Context geometry mismatch {layer}/{identifier}"
            assert not expected_context
            context_counts[layer] = manifest["sources"][layer]["count"]
        with conn.cursor(name="full_source_comparison") as cursor:
            cursor.execute(
                "SELECT id,source,source_sha256,ST_X(projected),ST_Y(projected),covered_by,boundary_m,duplicate_count,flags,quarantine FROM assets WHERE snapshot=%s ORDER BY id",
                (snapshot,),
            )
            for row in cursor:
                (
                    identifier,
                    source,
                    digest,
                    e,
                    n,
                    covers,
                    boundary_m,
                    duplicates,
                    flags,
                    quarantine,
                ) = row
                expected = raw.pop(identifier)
                assert source == expected, f"Source field mismatch {identifier}"
                canonical = json.dumps(
                    expected,
                    sort_keys=True,
                    separators=(",", ":"),
                    ensure_ascii=False,
                    allow_nan=False,
                ).encode()
                assert hashlib.sha256(canonical).hexdigest() == digest
                xy = expected["point"]["coordinates"]
                point = shapely.Point(xy)
                ids = tree.query(point, predicate="covered_by")
                expected_codes = sorted(communities[i]["comm_code"] for i in ids)
                assert covers == expected_codes, f"Community mismatch {identifier}"
                pe, pn = projector.transform(*xy)
                max_xy_error = max(max_xy_error, abs(pe - e), abs(pn - n))
                distance = min(
                    (boundaries[i].distance(shapely.Point(pe, pn)) for i in ids),
                    default=None,
                )
                if distance is not None:
                    assert boundary_m is not None
                    max_boundary_error = max(
                        max_boundary_error, abs(distance - boundary_m)
                    )
                else:
                    assert boundary_m is None
                assert duplicates == repeated[tuple(xy)]
                bits = 0
                if source.get("asset_type") == "TREE":
                    if not source.get("genus") or not source.get("species"):
                        bits |= 1
                    if "dbh_cm" not in source or float(source["dbh_cm"]) <= 0:
                        bits |= 2
                if expected_codes and source.get("comm_code", "") not in expected_codes:
                    bits |= 4
                if not expected_codes:
                    bits |= 8
                if len(expected_codes) > 1:
                    bits |= 16
                if duplicates > 1:
                    bits |= 32
                if distance is not None and distance <= 2:
                    bits |= 64
                assert flags == bits and quarantine is None, (
                    f"Quality flags mismatch {identifier}"
                )
                counts["rows"] += 1
                counts["flagged"] += bool(flags)
                for bit in [1, 2, 4, 8, 16, 32, 64]:
                    counts[str(bit)] += bool(flags & bit)
                if counts["rows"] % 4093 == 1:
                    samples.append((identifier, xy, expected_codes))
        assert not raw, "Some source assets were not imported"
        assert max_xy_error < 1e-6 and max_boundary_error < 1e-6
        # Brute-force independent planar parity across every raw community polygon,
        # sampled deterministically by ordered source position (not DB memberships).
        for identifier, xy, expected in samples:
            actual = sorted(
                c["comm_code"]
                for c in communities
                if covers_raw(xy, c["multipolygon"]["coordinates"])
            )
            assert actual == expected, f"Ray-casting mismatch {identifier}"
        nearby_cases = []
        for identifier, xy, _ in samples[:12]:
            e, n = projector.transform(*xy)
            for radius in [0, 25, 100, 250]:
                matches = conn.execute(
                    "SELECT id,ST_Distance(projected,ST_Transform(ST_SetSRID(ST_MakePoint(%s,%s),4326),26912)) d FROM assets WHERE snapshot=%s AND ST_DWithin(projected,ST_Transform(ST_SetSRID(ST_MakePoint(%s,%s),4326),26912),%s) ORDER BY d,id",
                    (xy[0], xy[1], snapshot, xy[0], xy[1], radius),
                ).fetchall()
                # Separate query uses source lon/lat + pyproj and brute Euclidean distance.
                # The SQL bounding envelope only retrieves a generous superset.
                candidates = conn.execute(
                    "SELECT id,ST_X(geom),ST_Y(geom) FROM assets WHERE snapshot=%s AND geom && ST_MakeEnvelope(%s,%s,%s,%s,4326)",
                    (snapshot, xy[0] - 0.02, xy[1] - 0.02, xy[0] + 0.02, xy[1] + 0.02),
                ).fetchall()
                reference = []
                for ident, lon, lat in candidates:
                    a, b = projector.transform(lon, lat)
                    d = math.hypot(a - e, b - n)
                    if d <= radius:
                        reference.append((ident, d))
                reference.sort(key=lambda pair: (pair[1], pair[0]))
                assert [m[0] for m in matches] == [m[0] for m in reference]
                assert all(abs(a[1] - b[1]) < 1e-6 for a, b in zip(matches, reference))
                nearby_cases.append(
                    {"asset": identifier, "radius_m": radius, "matches": len(matches)}
                )
        server = conn.execute("SELECT PostGIS_Full_Version()").fetchone()[0]
    return {
        "passed": True,
        "snapshot": snapshot,
        "rows": dict(counts),
        "all_source_fields_compared": True,
        "all_flags_compared": True,
        "all_context_fields_and_geometries_compared": context_counts,
        "max_projected_coordinate_error_m": max_xy_error,
        "max_boundary_distance_error_m": max_boundary_error,
        "independent_ray_cases": len(samples),
        "nearby_cases": nearby_cases,
        "python_geometry_kernel": shapely.geos_version_string,
        "postgis": server,
        "proj": pyproj.proj_version_str,
        "transform_description": projector.description,
        "transform_accuracy_m": projector.accuracy,
        "elapsed_seconds": time.monotonic() - start,
        "scope": "Every stored asset and flag reconciled through a separate raw-source Python pipeline. Shared GEOS kernel is disclosed. Planar ray parity and Euclidean radius checks are separate arithmetic; these are not survey-accuracy claims.",
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--dsn", default=os.environ.get("SPATIAL_DSN", DEFAULT_DSN))
    args = parser.parse_args()
    result = verify(args.dsn)
    path = ROOT / "docs/validation/spatial-reference.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(
        json.dumps({k: v for k, v in result.items() if k != "nearby_cases"}, indent=2)
    )
