# Data provenance

Contains information licensed under the [Open Government Licence – City of Calgary](https://data.calgary.ca/stories/s/u45n-7awa/).

| Official source                                                                                                        | Frozen rows | Identity / use                                                |
| ---------------------------------------------------------------------------------------------------------------------- | ----------: | ------------------------------------------------------------- |
| [Public Trees — tfs4-3wwa](https://data.calgary.ca/Environment/Public-Trees/tfs4-3wwa)                                 |     580,938 | Unique WAM ID; public asset inventory and original attributes |
| [Community District Boundaries — surr-xmvs](https://data.calgary.ca/Base-Maps/Community-District-Boundaries/surr-xmvs) |         313 | Community code; analytical covering polygons                  |
| [Hydrology — 47bt-eefd](https://data.calgary.ca/Environment/Hydrology/47bt-eefd)                                       |       4,702 | Socrata row ID; river/water cartography                       |
| [Major Road Network — tqjs-vnhy](https://data.calgary.ca/Transportation-Transit/Major-Road-Network/tqjs-vnhy)          |      19,416 | Socrata row ID; road cartography, no address fields           |

The Community Boundaries map `ab7m-fwn6` points to the underlying Community District Boundaries dataset. The latter's actual polygon records are frozen here. No external satellite images, commercial basemap, API keys or private-address search is used.

Snapshot SHA-256: `14a66fd7503cbd95bd89ea1688beb8598660ba44ac2b61982daba86475d3fbe3`.

[The exact manifest](../sources/14a66fd7503cbd95/manifest.json) records UTC retrieval time, each source's update marker, fields, count, request URL, page response/compressed hashes and original metadata hashes. The 80 source/manifest files total approximately 23.5 MB; gzip is lossless and each response's exact uncompressed bytes can be recovered. The complete official datasets are included for the selected fields, without sampling or size padding. The short `tree_asset_cd` is not unique; WAM IDs are used throughout.

The selected source fields omit address ranges, personal/contact fields and unrelated asset valuation/maintenance columns. Missing publisher fields stay missing rather than being filled with invented values. Source features are real; automated-test fixture polygons, points, failed imports and concurrent review notes are explicitly controlled fixtures, stored outside the accepted source tables.

## Refresh

`python scripts/acquire.py` downloads a new set from the official APIs and validates complete paging. A different response snapshot gets a different manifest hash. `python scripts/load.py` verifies the chosen files and atomically activates a new database snapshot. Old source rows and snapshot-bound local reviews remain intact. A refresh is an explicit network operation; ordinary tests and the UI use only the committed frozen data.

The four datasets are independently published. Their dates are not a single simultaneous field survey. Retrieval detects changed row counts/update markers while paging but cannot manufacture transactional consistency absent from the public API.

The application code uses the repository's MIT licence. Municipal data stays under the City's licence and attribution; no City endorsement is implied. MapLibre GL JS is BSD-3-Clause, pgx is MIT; dependency versions and integrity records are in the npm lockfile and `go.sum`.
