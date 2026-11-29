"""Controlled fixtures are separate from the published municipal snapshot."""

import copy
import gzip
import hashlib
import json
import os
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch

from scripts import acquire, load


def fixture(folder, variant="first", invalid_polygon=False):
    square = {
        "type": "MultiPolygon",
        "coordinates": [
            [[[-114.1, 51], [-114, 51], [-114, 51.1], [-114.1, 51.1], [-114.1, 51]]]
        ],
    }
    if invalid_polygon:
        square["coordinates"] = [
            [[[-114.1, 51], [-114, 51.1], [-114.1, 51.1], [-114, 51], [-114.1, 51]]]
        ]
    tree = {
        "wam_id": "T-1",
        "asset_type": "TREE",
        "common_name": "Fixture only",
        "genus": "ULMUS",
        "species": "AMERICANA",
        "dbh_cm": "20",
        "comm_code": "AAA",
        "point": {"type": "Point", "coordinates": [-114.05, 51.05]},
    }
    rows = {
        "trees": [
            tree,
            {**tree, "wam_id": "T-2", "comm_code": "WRONG"},
            {
                **tree,
                "wam_id": "T-3",
                "point": {"type": "Point", "coordinates": [-114, 51.05]},
            },
            {**tree, "wam_id": "T-4", "point": None},
            {
                **tree,
                "wam_id": "T-5",
                "point": {"type": "Point", "coordinates": [-120, 51]},
            },
        ],
        "communities": [
            {"comm_code": "AAA", "name": "Fixture A", "multipolygon": square},
            {
                "comm_code": "BBB",
                "name": "Fixture B",
                "multipolygon": copy.deepcopy(square),
            },
        ],
        "roads": [],
        "water": [],
    }
    manifest = {"version": 1, "fixture": variant, "sources": {}}
    for name, values in rows.items():
        d = folder / name
        d.mkdir(parents=True)
        metadata = b'{"fixture":true}\n'
        (d / "metadata.json").write_bytes(metadata)
        payload = json.dumps(values).encode()
        compressed = gzip.compress(payload, mtime=0)
        (d / "page.json.gz").write_bytes(compressed)
        manifest["sources"][name] = {
            "key": "wam_id"
            if name == "trees"
            else "comm_code"
            if name == "communities"
            else ":id",
            "fields": sorted(set().union(*(r.keys() for r in values)))
            if values
            else [],
            "count": len(values),
            "metadata_sha256": hashlib.sha256(metadata).hexdigest(),
            "pages": [
                {
                    "file": name + "/page.json.gz",
                    "rows": len(values),
                    "sha256": hashlib.sha256(compressed).hexdigest(),
                    "response_sha256": hashlib.sha256(payload).hexdigest(),
                }
            ],
        }
    (folder / "manifest.json").write_text(
        json.dumps(manifest, indent=2) + "\n", newline="\n"
    )
    return manifest


class SourceContractTests(unittest.TestCase):
    def test_hash_and_path_fail_closed(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            manifest = fixture(folder)
            identity, _, rows = load.snapshot_rows(folder)
            self.assertEqual(len(identity), 64)
            self.assertEqual(len(rows["trees"]), 5)
            path = folder / "trees/page.json.gz"
            path.write_bytes(path.read_bytes() + b"x")
            with self.assertRaises((ValueError, gzip.BadGzipFile, EOFError)):
                load.snapshot_rows(folder)
            manifest["sources"]["trees"]["pages"][0]["file"] = "../escape.json.gz"
            (folder / "manifest.json").write_text(json.dumps(manifest))
            with self.assertRaisesRegex(ValueError, "escapes"):
                load.snapshot_rows(folder)

    def test_geometry_contract(self):
        for point in [
            None,
            {"type": "LineString", "coordinates": []},
            {"type": "Point", "coordinates": [float("nan"), 51]},
            {"type": "Point", "coordinates": [True, 51]},
            {"type": "Point", "coordinates": [-120, 51]},
        ]:
            self.assertIsNone(load.tree_geometry({"point": point})[0])
        with self.assertRaisesRegex(ValueError, "Non-numeric"):
            load.tree_geometry(
                {"point": {"type": "Point", "coordinates": [-114, 51]}, "dbh_cm": "NaN"}
            )

    def test_bad_attribute_is_not_hidden_by_quarantine(self):
        for value in ["NaN", "Infinity", "", True, 20]:
            with self.assertRaisesRegex(ValueError, "Non-numeric"):
                load.tree_geometry({"point": None, "dbh_cm": value})

    def test_failed_refresh_preserves_accepted_pointer(self):
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp)
            (output / "current.txt").write_text("accepted\n")
            old = output / "accepted"
            old.mkdir()
            (old / "page").write_bytes(b"untouched")
            with (
                patch("sys.argv", ["acquire", "--output", str(output)]),
                patch.object(
                    acquire,
                    "acquire_one",
                    side_effect=RuntimeError("controlled interrupted download"),
                ),
            ):
                with self.assertRaises(RuntimeError):
                    acquire.main()
            self.assertEqual((output / "current.txt").read_text(), "accepted\n")
            self.assertEqual((old / "page").read_bytes(), b"untouched")


@unittest.skipUnless(
    os.environ.get("SPATIAL_TEST_DSN"),
    "Actual PostGIS integration requires SPATIAL_TEST_DSN",
)
class ImportTransactionTests(unittest.TestCase):
    def setUp(self):
        import psycopg

        self.admin = psycopg.connect(os.environ["SPATIAL_TEST_DSN"], autocommit=True)
        self.schema = "test_import_" + uuid.uuid4().hex
        self.admin.execute("CREATE SCHEMA " + self.schema)
        self.dsn = psycopg.conninfo.make_conninfo(
            os.environ["SPATIAL_TEST_DSN"],
            options="-c search_path=" + self.schema + ",public",
        )
        self.temp = tempfile.TemporaryDirectory()
        self.folder = Path(self.temp.name) / "one"
        fixture(self.folder)

    def tearDown(self):
        self.admin.execute("DROP SCHEMA " + self.schema + " CASCADE")
        self.admin.close()
        self.temp.cleanup()

    def test_geometry_flags_quarantine_and_idempotence(self):
        import psycopg

        first = load.load(self.folder, self.dsn)
        self.assertFalse(first["unchanged"])
        self.assertEqual(first["report"]["rows"], 5)
        self.assertEqual(first["report"]["quarantined"], 2)
        second = load.load(self.folder, self.dsn)
        self.assertTrue(second["unchanged"])
        with psycopg.connect(self.dsn) as conn:
            rows = dict(conn.execute("SELECT id,flags FROM assets").fetchall())
            self.assertEqual(rows["T-1"], 16 | 32)
            self.assertEqual(rows["T-2"], 4 | 16 | 32)
            self.assertEqual(rows["T-3"], 16 | 64)
            self.assertEqual(
                conn.execute("SELECT count(*) FROM snapshots").fetchone()[0], 1
            )

    def test_failed_import_retains_old_snapshot(self):
        import psycopg

        first = load.load(self.folder, self.dsn)
        second = Path(self.temp.name) / "two"
        fixture(second, "second")
        with self.assertRaisesRegex(RuntimeError, "Controlled fixture"):
            load.load(second, self.dsn, fail_before_publish=True)
        with psycopg.connect(self.dsn) as conn:
            self.assertEqual(
                conn.execute("SELECT snapshot FROM active_snapshot").fetchone()[0],
                first["snapshot"],
            )
            self.assertEqual(
                conn.execute("SELECT count(*) FROM snapshots").fetchone()[0], 1
            )

    def test_invalid_polygon_not_silently_repaired(self):
        second = Path(self.temp.name) / "invalid"
        fixture(second, "invalid", invalid_polygon=True)
        with self.assertRaisesRegex(ValueError, "Invalid community"):
            load.load(second, self.dsn)


if __name__ == "__main__":
    unittest.main()
