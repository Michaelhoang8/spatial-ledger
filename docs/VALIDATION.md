# Validation

The executed import and full reference reconciliation use the committed Calgary snapshot. Controlled malformed geometry, overlaps, interrupted refreshes and concurrent writes are test fixtures, not alleged defects in municipal records.

| Executed check                                        | Result                                                                            |
| ----------------------------------------------------- | --------------------------------------------------------------------------------- |
| Source import                                         | 580,938 assets; 313 communities; 4,702 water features; 19,416 major-road segments |
| Every imported asset / original selected field        | Matches the frozen raw responses                                                  |
| Every covering-community set / duplicate count / flag | Matches separate Python processing                                                |
| Projected coordinate comparison                       | Maximum absolute difference 1.862645149230957e-9 m                                |
| Boundary-distance comparison                          | Maximum absolute difference 2.779302121780347e-9 m                                |
| Independent planar ray parity                         | 142 sampled points against all raw community polygons                             |
| Radius membership/order                               | 48 cases, including radius zero                                                   |
| Python tests                                          | 20: 13 preserved legacy tests plus 7 source/import tests                          |
| Go tests                                              | 6, including actual PostGIS concurrent reviews and API/export/tile queries        |
| Frontend                                              | Strict TypeScript check and actual Vite build                                     |

The sub-nanometre/nanometre numerical comparisons above describe floating-point agreement only. The selected datum operation declares 4 m accuracy, and source measurement accuracy is unknown. See [the full spatial contract](SPATIAL_CONTRACT.md).

The separate Python pipeline uses Shapely/GEOS 3.13.1 and PROJ 9.5.1; the pinned container reports PostGIS 3.5.2, GEOS 3.9.0 and PROJ 7.2.1. They share the GEOS algorithm family. The ray-casting and Euclidean radius arithmetic are separate implementations. Neither comparison establishes geographic truth independently of the published source.

Retained machine-readable evidence:

- [Import report](validation/import.json)
- [Full source/spatial reference](validation/spatial-reference.json)
- [Executed check logs and source hashes](validation/checks.json)
- [Read-only peer review and its limits](validation/independent-review.json)

CI executes the full frozen-data import/reference suite in Ubuntu 24.04 with the pinned PostGIS image, plus Go and Python boundary tests. The original Python/RTree tests also run on Linux and Windows. Network access is needed for tool dependencies/container pulls; no live dataset retrieval is part of CI.

The main map/renderer entry is approximately 1.1 MB uncompressed (about 307 KB gzip), with a separate 557 KB module worker, before font/CSS assets. The build reports its chunk-size warning honestly; MapLibre is the substantive renderer dependency. No rendering-performance or browser-memory benchmark is claimed.

The build contract verifies that the worker is emitted, that its exact SHA-256 matches the pinned MapLibre package, that the main entry references it and that all four font files are local. Actual browser QA is still required to establish renderer execution; successful TypeScript compilation alone does not prove that a worker loads.

## Actual browser review

Eight [running screenshots](screenshots/manifest.json) cover the map, source record, asset review, a separate position proposal, radius query, stale-write conflict and two mobile views. Root-agent CUA review verified actual map-worker execution, locally loaded IBM Plex Sans, disabled controls during startup and a 390 px mobile document with no horizontal overflow.

The [downloaded radius GeoJSON](validation/browser-radius.geojson) contains exactly the eight displayed assets, in the same order, with explicit 100 m/EPSG:26912 query scope. Two accepted local reviews remain after a separate browser's stale revision is rejected. Proposed coordinates are clearly labelled workflow-test fixtures; the source point remains unchanged. [Actions, resolved browser findings and source bindings](validation/browser-qa.json).

The added radius-export integration test covers distance ties, more than the 200 visible list rows, ignored queue filters, invalid parameters and rejection above 10,000 matches. The earlier read-only peer review predates this export extension; its boundaries remain recorded separately.
