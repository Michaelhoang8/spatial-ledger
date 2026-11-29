# Interview guide

## Conversational explanation

“I rebuilt a small coordinate ledger into a municipal GIS review workbench. It uses Calgary's actual public-tree inventory—about 581,000 assets—plus official community boundaries, roads and water features. I wanted the map to support an investigation: pick a candidate, inspect its original record, compare the recorded community with the geometry, look at nearby assets and record a local review. PostGIS does the spatial queries; a Go API serves vector tiles and versioned reviews, and TypeScript/MapLibre renders the map. I also wrote a separate source-to-result verifier. It checks every imported record and quality flag, with additional independent polygon and distance checks. The flags are review prompts, not claims that a tree is unhealthy or the City is wrong.”

## Why this fits the role

The official [CRGL/DWB Junior GIS Developer PDF](https://crgl.ca/wp-content/uploads/2026/01/Junior_GIS_Developer-Jan2026.pdf) describes web mapping, field-data import/conversion, SQL/Python scripting, data integrity checks and GIS troubleshooting; PostGIS is an asset. Its filename indicates January 2026. The document is still accessible, but current vacancy status was not verified. This project demonstrates those responsibilities with an open-source implementation. It does not claim Esri deployment or professional field-survey experience.

## Questions worth preparing for

**Why WAM IDs?** The source's short tree asset codes repeat. Treating those as unique would silently discard or merge real assets. The import verifies the actual source key and full count.

**What is a community mismatch?** A source record's community code differs from every polygon covering its point. A boundary change, administrative convention, date difference or measurement uncertainty can explain it. I retain all covers and make uncertainty visible rather than automatically correcting the source.

**Why project coordinates?** Latitude/longitude degrees are not metres. I transform to NAD83 / UTM zone 12N for local distances, while preserving original longitude/latitude for provenance and exports. The selected datum operation declares 4 m accuracy. Nanometre-scale numerical agreement between two implementations does not mean survey accuracy.

**What happens at a polygon edge?** Covers includes the boundary; overlapping covers remain explicit. Hole interiors are excluded. I test exact boundary cases and compare sampled membership with a separate ray-casting implementation.

**How are edits safe?** A review is append-only and carries a source snapshot and expected version. A transaction locks the asset before checking its latest version. Two concurrent submissions cannot overwrite each other. A proposed position is stored separately, bounded to 100 m and never submitted to the City.

**How do you know a refresh is complete?** I retain every request URL and page hash, validate counts and unique keys, and compare update markers before and after acquisition. Only an accepted manifest is published. A failed database load rolls back before activation. The public API still does not promise a transactional multi-page snapshot, and I document that limit.

**What did you independently verify?** Every source asset/flag through a separate Python pipeline, plus ray-parity polygon checks and Euclidean radius checks. Python and PostGIS share the GEOS family of geometry kernels, so I do not label that entire check as an independent geometry algorithm. The additional ray and arithmetic checks are separate implementations.

**What would production need?** Organizational identities/authorization, tamper-resistant audit retention, deployment operations, approved field-data workflows and source-specific reconciliation rules. This is an executed local portfolio project, not a municipal production deployment.
