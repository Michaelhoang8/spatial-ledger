-- All covers are retained, including exact boundaries and overlaps. A mismatch is
-- a review candidate, not a finding that the publisher is wrong.
WITH joined AS (
 SELECT a.id, coalesce(array_agg(c.id ORDER BY c.id) FILTER(WHERE c.id IS NOT NULL),'{}') AS ids,
   min(ST_Distance(a.projected, ST_Boundary(c.projected))) AS boundary_m
 FROM assets a LEFT JOIN communities c ON c.snapshot=a.snapshot AND ST_Covers(c.geom,a.geom)
 WHERE a.snapshot=%(snapshot)s GROUP BY a.id
)
UPDATE assets a SET covered_by=j.ids, boundary_m=j.boundary_m
FROM joined j WHERE a.snapshot=%(snapshot)s AND a.id=j.id;

WITH duplicated AS (
 SELECT ST_AsEWKB(geom) AS key, count(*) AS n FROM assets
 WHERE snapshot=%(snapshot)s AND geom IS NOT NULL GROUP BY ST_AsEWKB(geom) HAVING count(*)>1
)
UPDATE assets a SET duplicate_count=d.n FROM duplicated d
WHERE a.snapshot=%(snapshot)s AND ST_AsEWKB(a.geom)=d.key;

UPDATE assets SET flags=
 CASE WHEN source->>'asset_type'='TREE' AND (coalesce(source->>'genus','')='' OR coalesce(source->>'species','')='') THEN 1 ELSE 0 END +
 CASE WHEN source->>'asset_type'='TREE' AND (source->>'dbh_cm' IS NULL OR (source->>'dbh_cm')::numeric<=0) THEN 2 ELSE 0 END +
 CASE WHEN cardinality(covered_by)>0 AND NOT coalesce(source->>'comm_code','')=ANY(covered_by) THEN 4 ELSE 0 END +
 CASE WHEN cardinality(covered_by)=0 AND geom IS NOT NULL THEN 8 ELSE 0 END +
 CASE WHEN cardinality(covered_by)>1 THEN 16 ELSE 0 END +
 CASE WHEN duplicate_count>1 THEN 32 ELSE 0 END +
 CASE WHEN boundary_m<=2 THEN 64 ELSE 0 END
WHERE snapshot=%(snapshot)s;
