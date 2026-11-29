# Spatial contract

The source is Calgary's **public asset inventory**, including trees, stumps and other asset types. It is not a census of every tree on public or private land, a field inspection, or a tree-health assessment.

| Bit | Review candidate        | Exact rule                                                                          |
| --- | ----------------------- | ----------------------------------------------------------------------------------- |
| 1   | Taxonomy incomplete     | `asset_type = TREE` and missing/empty genus or species                              |
| 2   | DBH not recorded        | `asset_type = TREE` and absent or non-positive diameter                             |
| 4   | Community mismatch      | At least one polygon covers the point, but none matches the recorded community code |
| 8   | Outside communities     | Valid mapped point covered by no community polygon                                  |
| 16  | Overlapping communities | More than one polygon covers the point                                              |
| 32  | Shared coordinates      | More than one asset has identical source point coordinates                          |
| 64  | Near a boundary         | Minimum projected distance to a covering community's boundary is at most 2 m        |

Flags can overlap. Their counts must not be added to infer a distinct record count. Missing species/diameter can be legitimate, and repeated points can represent separate assets. Different publisher update dates or administrative coding conventions can explain a community mismatch. No flag establishes a publisher error.

## Coordinate reference systems

Input/export: EPSG:4326 / GeoJSON CRS84 axis convention, **longitude then latitude**. Map display: Web Mercator. Metre calculations: NAD83 / UTM zone 12N, EPSG:26912.

The retained Python PROJ operation is `axis order change (2D) + Inverse of NAD83 to WGS 84 (1) + UTM zone 12N`, with declared **4 m** transformation accuracy. PostGIS and the separate Python projection agree to less than 0.000001 m numerically on the frozen corpus. That is computational agreement, not coordinate truth or survey accuracy. Dataset coordinate measurement accuracy is not established. The 2 m boundary flag deliberately identifies a sensitivity region; it does not imply the boundary relationship is known to 2 m.

No extra fuzzy buffer changes the point-in-polygon result. All exact covers are retained, and an exact polygon boundary belongs to the covering polygon. A hole interior is excluded; a hole boundary is included. Overlap and no-coverage are explicit outcomes. Community geometry must be valid; import fails otherwise.

Nearby distance is planar Euclidean distance in EPSG:26912, inclusive `distance <= radius`, with a radius restricted to 0–1000 m. Results sort by distance then WAM ID. A proposed correction is bounded by the same model at 100 m. These local inventory distances are not ellipsoidal geodesics, navigation instructions or cadastral measurements.

## Display vs analysis

At zooms 9–13 the map aggregates source assets into a fixed projected grid (240 m, 80 m or 40 m depending on zoom). Aggregation occurs after community/flag filtering. Clicking a group zooms to individual source points. At zoom 14+ each map feature represents an asset. Source search text filters the list, not the tile layer. A nearby query ignores queue filters and says so explicitly.

MVT quantization/clipping and cartographic hydrology/road rendering are not used for the analytical tests. Exports use original source geometry, and all proposed positions stay separate. GeoJSON can be opened as a vector layer in QGIS; this project does not claim a QGIS plugin or an executed ArcGIS deployment.

### Export query scope

The export follows the most recently completed list query, including a radius search. Radius exports use the same projected center, inclusive `ST_DWithin` membership and distance/ID ordering as the nearby endpoint; queue filters do not apply. The list shows at most 200 nearest records, while the export includes all matches up to the explicit 10,000-record limit. Larger exports fail without truncation. The GeoJSON `query_scope` records the center, radius, analysis CRS and ordering (or queue filters), and radius features retain `distance_m`. Changing a selected asset or editing controls does not silently change the completed query being exported.
