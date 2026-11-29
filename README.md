# Spatial Ledger

A municipal asset review workbench using **580,938 real Calgary public-tree inventory records**, actual PostGIS spatial queries and a dark, locally rendered map. Inspect community mismatches, compare original records with geometry, review nearby assets and retain versioned local annotations without changing the publisher’s data.

![Running Calgary inventory map](docs/screenshots/map-overview.jpg)

## What it does

- Loads the complete selected-field inventory, 313 community polygons, 4,702 hydrology features and 19,416 major-road segments from a hash-pinned public snapshot.
- Computes real point-in-polygon coverage, overlapping/no-coverage outcomes, projected boundary distances, duplicate coordinates and attribute-quality review candidates.
- Serves PostGIS vector tiles and exact projected-radius queries through a parameterized Go API. MapLibre renders the map with local IBM Plex Sans/Mono fonts and no external basemap service.
- Keeps original source records inspectable beside their spatial result. Local reviews append with expected-version checks; stale saves return conflicts. Proposed positions stay separate from source geometry.
- Exports the completed queue or radius query as QGIS-compatible GeoJSON, retaining original geometry, separate review properties and query scope. The explicit 10,000-feature limit prevents silent truncation.

**Flags are review prompts, not tree-health findings or confirmed publisher errors.** Source dates, administrative codes and coordinate uncertainty can explain apparent mismatches.

## Run

Requires Docker Compose, Python 3.13, Go 1.27.4 and Node.js 24. The complete frozen public source is included; no API key or paid service is needed.

```powershell
python -m venv .runtime/venv
.runtime/venv/Scripts/python.exe -m pip install -r requirements-gis.txt
docker compose up -d --wait
.runtime/venv/Scripts/python.exe scripts/load.py
npm --prefix web ci
npm --prefix web run build
go run ./cmd/atlas --port 8900
```

Open **http://127.0.0.1:8900**. On Linux/macOS use `.runtime/venv/bin/python`. [Runbook](docs/RUNBOOK.md) covers verification, refresh, recovery and shutdown. The database binds to loopback port 5437; the app is a local single-user demonstration.

The original Python/SQLite R\*Tree ledger and its 13 tests remain intact. Run it separately with `python run.py --port 8000`; [its original documentation](docs/legacy/README.md) is preserved.

## In practice

| Investigation                               | Actual running interface                                           |
| ------------------------------------------- | ------------------------------------------------------------------ |
| Review a source/community mismatch          | ![Selected asset review](docs/screenshots/asset-review.jpg)        |
| Inspect the original selected source fields | ![Source record](docs/screenshots/source-record.jpg)               |
| Record a separate position proposal         | ![Local position proposal](docs/screenshots/position-proposal.jpg) |
| Compare nearby source assets                | ![Radius query](docs/screenshots/radius-query.jpg)                 |
| Reject a stale review                       | ![Version conflict](docs/screenshots/conflict.jpg)                 |
| Use the map on a narrow screen              | ![Mobile workbench](docs/screenshots/mobile.jpg)                   |
| Inspect an asset on mobile                  | ![Mobile review drawer](docs/screenshots/mobile-review.jpg)        |

[Actual browser actions and downloaded GeoJSON](docs/validation/browser-qa.json) · [Screenshot hashes and dimensions](docs/screenshots/manifest.json).

## Verification

The full source-to-PostGIS comparison reconciles every one of the 580,938 assets and every configured QA flag. Separate ray-casting checks cover 142 sampled points against the raw polygons; 48 radius cases check membership and ordering. Actual PostGIS fixtures exercise rollback, overlap/boundary semantics, quarantine, replay and concurrent review conflicts. **20 Python tests and 6 Go tests pass**, along with TypeScript/build checks. [Validation details and retained evidence](docs/VALIDATION.md).

The accepted snapshot has 92,037 distinct flagged records: 81,663 incomplete-taxonomy records, 12,424 missing/non-positive diameters, 7,567 community mismatches, 109 points outside published communities, 1,476 assets sharing coordinates and 3,581 within 2 projected metres of a covering boundary. Categories overlap. No record has multiple covering communities in this snapshot; controlled fixtures test that case.

Metre calculations use EPSG:26912; original/export coordinates remain longitude/latitude. The selected WGS84-to-NAD83 operation declares **4 m transformation accuracy**. Numerical agreement between two implementations is not survey accuracy. The 2 m boundary flag marks uncertainty for review. [Spatial contract](docs/SPATIAL_CONTRACT.md).

## Role and documentation

Grounded in the official [CRGL/DWB Junior GIS Developer description](https://crgl.ca/wp-content/uploads/2026/01/Junior_GIS_Developer-Jan2026.pdf): web mapping, field-data conversion/import, SQL/Python tools, data integrity and spatial troubleshooting. January 2026 is inferred only from the employer PDF path; **current vacancy status is not claimed**. This project uses PostGIS and QGIS-compatible exports, not an asserted ArcGIS deployment.

- [Architecture and concurrency](docs/ARCHITECTURE.md)
- [Source/licence and exact acquisition manifest](docs/DATA.md)
- [Job-source verification](docs/job-source.json)
- [Conversational interview guide](docs/INTERVIEW.md)

Contains information licensed under the [Open Government Licence – City of Calgary](https://data.calgary.ca/stories/s/u45n-7awa/). Original application code: [MIT](LICENSE). Bundled typography and MapLibre licences: [third-party notices](docs/licenses).
