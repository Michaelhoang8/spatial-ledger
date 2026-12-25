# Spatial Ledger

Two tools for looking after what a city owns. One works out which water mains to replace first. The other checks 580,938 records of Calgary’s public trees.

## Which pipe breaks next?

<p align="center"><img src="docs/screenshots/water-mains.webp" alt="A map of Kitchener’s water mains. Pipes chosen for replacement turn white, then fifteen years of breaks appear, and choosing by break history prevents far more than choosing the oldest pipes" width="100%"></p>

Kitchener, Ontario has 938 km of water main and can only dig up a little at a time. **Download the repo and open [`mains/index.html`](mains/index.html) in a browser.** Nothing to install. Go back to 2010, choose which pipes to replace, then fast-forward and see what bursts.

- **Oldest first is a poor plan.** Replacing the oldest 5% of pipe in 2010 would have prevented **9%** of the breaks up to 2025. Choosing by past breaks and the kind of pipe prevents **27%**.
- **Older isn’t worse.** Cast iron from the 1960s breaks about three times as often as cast iron from the 1920s.
- **Saved repairs rarely pay for a new pipe.** Even the worst 5% breaks about once every two years per kilometre, so replacement usually needs another reason, like flooding or a road that’s being rebuilt anyway.

<details>
<summary>How it works, and its limits</summary>

- [`mains/renew.js`](mains/renew.js) ranks pipes using only what was known at the time. A short pipe with one break is judged mostly by its kind, and a long pipe with many breaks mostly by itself. How far to lean was settled on 2002 to 2005, before any of the years used for scoring.
- Most of the gain comes from simply counting past breaks (25%). Adding the kind of pipe helps a little at larger budgets, and counting alone does slightly better at the smallest ones.
- With perfect hindsight, the same length of pipe would have prevented 65%.
- `tests/test_mains.py` repeats every rule at every budget in Python, separately from the JavaScript behind the page. Rebuild with `node mains/build.mjs`.
- The city’s list holds only pipes in the ground today. Another 508 breaks belong to pipes that are gone, and 311 happened before the current pipe was laid, so neither group is counted. That hides some of the worst old pipe. “Prevented” assumes the new pipe holds.
- Data: water mains and water main breaks. Contains information licensed under the [Open Government Licence – The Corporation of the City of Kitchener](https://www.kitchener.ca/en/council-and-city-administration/open-data-licence.aspx). The September 2026 copy came through [js3lliott/water-main-break-prediction-KW](https://github.com/js3lliott/water-main-break-prediction-KW), which studies the same network in more depth and also found that age is the wrong way to rank it. Pipe shapes are simplified for drawing. Font: Gabarito, SIL Open Font License.

</details>

## Tree records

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

## Documentation

- [Architecture and concurrency](docs/ARCHITECTURE.md)
- [Source/licence and exact acquisition manifest](docs/DATA.md)

Contains information licensed under the [Open Government Licence – City of Calgary](https://data.calgary.ca/stories/s/u45n-7awa/). Original application code: [MIT](LICENSE). Bundled typography and MapLibre licences: [third-party notices](docs/licenses).
