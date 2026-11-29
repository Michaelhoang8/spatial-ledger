package atlas

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
)

func (s *Server) tile(w http.ResponseWriter, r *http.Request, snapshot string) error {
	pieces := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/tiles/"), "/")
	if len(pieces) != 4 {
		return bad("Invalid tile path")
	}
	layer := pieces[0]
	z, e1 := strconv.Atoi(pieces[1])
	x, e2 := strconv.Atoi(pieces[2])
	y, e3 := strconv.Atoi(strings.TrimSuffix(pieces[3], ".pbf"))
	if e1 != nil || e2 != nil || e3 != nil || z < 9 || z > 19 || x < 0 || y < 0 || x >= 1<<z || y >= 1<<z {
		return bad("Tile coordinate outside supported range")
	}
	var data []byte
	var err error
	if layer == "assets" {
		community, bit, _, e := filter(r)
		if e != nil {
			return e
		}
		if z < 14 {
			grid := 240.0
			if z >= 12 {
				grid = 80
			}
			if z == 13 {
				grid = 40
			}
			err = s.db.QueryRow(r.Context(), `WITH bounds AS(SELECT ST_TileEnvelope($2,$3,$4) g), grouped AS(
    SELECT ST_SnapToGrid(ST_Transform(a.geom,3857),$7) p,count(*)::int count,count(*) FILTER(WHERE a.flags>0)::int flagged
    FROM assets a,bounds b WHERE a.snapshot=$1 AND a.geom && ST_Transform(ST_Expand(b.g,$7),4326)
    AND ($5='' OR a.source->>'comm_code'=$5) AND ($6::int=0 OR ($6=-1 AND a.flags>0) OR ($6>0 AND a.flags & $6<>0))
    GROUP BY p), tile AS(SELECT count,flagged,ST_AsMVTGeom(p,b.g,4096,64,true) geom FROM grouped,bounds b)
    SELECT coalesce(ST_AsMVT(tile,'assets',4096,'geom'),'') FROM tile`, snapshot, z, x, y, community, bit, grid).Scan(&data)
		} else {
			err = s.db.QueryRow(r.Context(), `WITH bounds AS(SELECT ST_TileEnvelope($2,$3,$4) g), tile AS(
    SELECT a.id,a.flags,1::int count,ST_AsMVTGeom(ST_Transform(a.geom,3857),b.g,4096,64,true) geom
    FROM assets a,bounds b WHERE a.snapshot=$1 AND a.geom && ST_Transform(ST_Expand(b.g,(ST_XMax(b.g)-ST_XMin(b.g))/64),4326)
    AND ($5='' OR a.source->>'comm_code'=$5) AND ($6::int=0 OR ($6=-1 AND a.flags>0) OR ($6>0 AND a.flags & $6<>0)))
    SELECT coalesce(ST_AsMVT(tile,'assets',4096,'geom'),'') FROM tile`, snapshot, z, x, y, community, bit).Scan(&data)
		}
	} else if layer == "communities" {
		err = s.db.QueryRow(r.Context(), `WITH bounds AS(SELECT ST_TileEnvelope($2,$3,$4) g),tile AS(
   SELECT c.id,c.source->>'name' name,ST_AsMVTGeom(ST_Transform(c.geom,3857),b.g,4096,64,true) geom FROM communities c,bounds b WHERE c.snapshot=$1 AND c.geom && ST_Transform(b.g,4326))
   SELECT coalesce(ST_AsMVT(tile,'communities',4096,'geom'),'') FROM tile`, snapshot, z, x, y).Scan(&data)
	} else if layer == "water" || layer == "roads" {
		err = s.db.QueryRow(r.Context(), `WITH bounds AS(SELECT ST_TileEnvelope($2,$3,$4) g),tile AS(
   SELECT c.id,coalesce(c.source->>'full_name',c.source->>'lake_name') name,ST_AsMVTGeom(ST_Transform(c.geom,3857),b.g,4096,64,true) geom FROM context_features c,bounds b WHERE c.snapshot=$1 AND c.layer=$5 AND c.geom && ST_Transform(b.g,4326))
   SELECT coalesce(ST_AsMVT(tile,$5,4096,'geom'),'') FROM tile`, snapshot, z, x, y, layer).Scan(&data)
	} else {
		return bad("Unknown map layer")
	}
	if err != nil {
		return err
	}
	w.Header().Set("Content-Type", "application/vnd.mapbox-vector-tile")
	w.Header().Set("Cache-Control", "private,max-age=3600,immutable")
	w.WriteHeader(200)
	_, err = w.Write(data)
	return err
}

func (s *Server) export(r *http.Request, snapshot string) (any, error) {
	var selection string
	var args []any
	var scope any
	switch r.URL.Query().Get("scope") {
	case "radius":
		lon, lat, radius, err := radiusParameters(r)
		if err != nil {
			return nil, err
		}
		selection = radiusSelection
		args = []any{snapshot, lon, lat, radius}
		scope = map[string]any{"kind": "radius", "longitude": lon, "latitude": lat, "radius_m": radius, "analysis_crs": "EPSG:26912", "queue_filters_applied": false, "order": "distance_m,id"}
	case "", "queue":
		if r.URL.Query().Has("lon") || r.URL.Query().Has("lat") || r.URL.Query().Has("radius") {
			return nil, bad("Radius exports require scope=radius")
		}
		community, bit, text, err := filter(r)
		if err != nil {
			return nil, err
		}
		selection = "WITH matches AS(SELECT a.*,NULL::float8 distance_m FROM assets a WHERE " + predicate + ") "
		args = []any{snapshot, community, bit, text}
		scope = map[string]any{"kind": "queue", "community": community, "flag": bit, "text": text, "order": "id"}
	default:
		return nil, bad("Export scope must be queue or radius")
	}
	// Read-only repeatable snapshot keeps count, geometry and review history in the
	// same export. A 10k bound is explicit; we never silently truncate a GIS file.
	tx, err := s.db.BeginTx(r.Context(), pgxReadOnly())
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(r.Context())
	var count int
	if err = tx.QueryRow(r.Context(), selection+"SELECT count(*) FROM matches", args...).Scan(&count); err != nil {
		return nil, err
	}
	if count > 10000 {
		return nil, apiError{413, fmt.Sprintf("%d assets match. Narrow the queue or radius to export at most 10,000.", count)}
	}
	queryScope, err := json.Marshal(scope)
	if err != nil {
		return nil, err
	}
	args = append(args, json.RawMessage(queryScope))
	var result []byte
	err = tx.QueryRow(r.Context(), selection+`SELECT jsonb_build_object('type','FeatureCollection','name','Calgary public-tree review','source_snapshot',$1::text,'attribution','Contains information licensed under the Open Government Licence – City of Calgary.','coordinate_reference','OGC:CRS84 longitude,latitude','query_scope',$5::jsonb,'features',coalesce(jsonb_agg(jsonb_build_object('type','Feature','id',a.id,'geometry',ST_AsGeoJSON(a.geom,15)::jsonb,'properties',jsonb_build_object('wam_id',a.id,'distance_m',a.distance_m,'common_name',a.source->>'common_name','asset_type',a.source->>'asset_type','source_community',a.source->>'comm_code','spatial_communities',array_to_string(a.covered_by,','),'flags',a.flags,'source_sha256',a.source_sha256,'review',(SELECT to_jsonb(v) FROM reviews v WHERE v.snapshot=a.snapshot AND v.asset_id=a.id ORDER BY version DESC LIMIT 1))) ORDER BY a.distance_m NULLS LAST,a.id),'[]')) FROM matches a`, args...).Scan(&result)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(r.Context()); err != nil {
		return nil, err
	}
	return json.RawMessage(result), nil
}
