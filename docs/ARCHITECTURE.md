# Architecture

The current application is a Go HTTP service, a TypeScript/MapLibre map and an actual PostgreSQL 17 / PostGIS 3.5 database. Python handles reproducible source acquisition, import and independent reconciliation. The original Python/SQLite R\*Tree ledger remains runnable with `python run.py`; its engine and 13 original test cases are preserved. The legacy interface now also uses a dark palette and locally bundled IBM Plex fonts.

## Source to accepted snapshot

`scripts/acquire.py` selects public inventory/cartographic fields from four official Calgary datasets. It excludes street-address fields, personal names and maintenance contact information. Pages are ordered by the publisher's unique WAM ID or community code; hydrology and roads use Socrata's native opaque row-ID order. Opaque IDs are not assumed to sort like their external strings. Exact compressed and uncompressed response hashes, metadata hashes, URLs, row counts and publisher update markers are retained in the manifest.

All pages go into a distinct temporary directory. Duplicate/missing IDs, wrong page counts or changed source update/count markers reject the attempt. Only a reconciled set is copied into a content-addressed directory and published through an atomic `current.txt` replacement. A source that changes and reverts without changing its published marker cannot be detected by this API contract; Socrata does not expose a transactional multi-page snapshot here.

`scripts/load.py` rechecks every hash and source count before opening its database transaction. Verified records are retained in memory, so a later disk change cannot alter the payload being copied. One advisory transaction lock serializes imports. The transaction inserts immutable source rows, geometry, projected geometry, community joins and QA flags, and changes the active-snapshot pointer only after all work succeeds. A failed import rolls everything back. Replaying an already loaded snapshot is a no-op and does not reactivate an older generation. Source refresh does not carry local reviews onto different source snapshots.

## Spatial representation

The analytical point geometry retains source longitude/latitude in EPSG:4326. PostGIS really transforms coordinates to EPSG:26912 for metre queries; assigning an SRID alone would not be a transformation. Source attributes and geometry are never overwritten by a review. Every WAM ID is unique in this snapshot; `tree_asset_cd` is not unique and is not used as the primary key.

Community polygons must be valid, or the complete import fails. No analytical polygon repair is silent. Points with missing/wrong geometry, nonfinite coordinates or locations outside the broad Calgary import envelope are quarantined and remain in the source table. The accepted source has zero quarantined assets. Non-numeric diameter values are schema failures rather than zero measurements.

`ST_Covers` retains every covering community, including boundary membership. Exact duplicate coordinates are counted without interpreting whether co-location is an error. Source-derived flags are materialized once per accepted snapshot. The raw record, canonical selected-record SHA-256 and analysis result remain inspectable together.

## Map and query path

The Go service uses parameterized pgx queries and a bounded connection pool. PostGIS generates real vector tiles for community polygons, hydrology, roads and assets. Below zoom 14, assets are grouped on a Web Mercator display grid; at zoom 14 and above the map uses individual source points. These tile coordinates are a rendering representation, not an export or analytical result. Community labels are positioned at PostGIS points on polygon surfaces. Polygon clipping and MVT precision may change rendered outlines; analysis uses the original geometry.

The list and map share community and flag filters. Text search affects the list only. Nearby queries deliberately search the complete snapshot and clearly state their radius/count; only the nearest 200 are listed if there are more. Radius membership uses projected coordinates, then distance and stable ID order. GeoJSON exports retain original geometry and separate review properties, reject more than 10,000 matches, and run count/data reads in one repeatable-read transaction.

Every request includes its source snapshot. If the active snapshot differs, it fails with HTTP 409 rather than mixing source generations. In-flight read requests may complete on their explicitly requested immutable generation. The map is local and does not call an external tile or geocoding service.

## Review writes and concurrency

A review contains the source snapshot, WAM ID and expected review version. The transaction locks the active snapshot for sharing, then the asset row for update. It checks the latest version after acquiring the row lock. Two simultaneous saves with the same version produce one success and one conflict. Reviews append; there is no API to mutate their history or the source geometry.

A proposed position needs both finite coordinates and must be within 100 projected metres of the source point. It is stored separately and exported separately. It is not a correction submitted to the City. A rejected save leaves the note visible in the browser. Selection and queue fetches use cancellation/sequence fences; save completion only reloads the asset if it is still the selected record.

The server binds to loopback, checks Host/Origin, limits body size and request time, rejects unknown/duplicate JSON fields and trailing documents, and allowlists static build assets. This is a local single-user review tool. It does not claim remote authentication, organizational authorization or tamper-resistant audit storage against a database administrator.
