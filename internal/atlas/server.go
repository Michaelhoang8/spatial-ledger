package atlas

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Server struct {
	db   *pgxpool.Pool
	web  string
	port int
}

func New(db *pgxpool.Pool, web string, port int) *Server { return &Server{db, web, port} }
func (s *Server) Address() string                        { return fmt.Sprintf("127.0.0.1:%d", s.port) }

var hex64 = regexp.MustCompile(`^[0-9a-f]{64}$`)
var identifier = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,100}$`)

type apiError struct {
	code    int
	message string
}

func (e apiError) Error() string { return e.message }
func bad(message string) error   { return apiError{400, message} }

func respond(w http.ResponseWriter, code int, value any) {
	data, err := json.Marshal(value)
	if err != nil {
		code = 500
		data = []byte(`{"error":"Response encoding failed"}`)
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_, _ = w.Write(data)
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
	if r.Host != s.Address() && r.Host != fmt.Sprintf("localhost:%d", s.port) {
		respond(w, 400, map[string]string{"error": "Use the loopback host and configured port"})
		return
	}
	if origin := r.Header.Get("Origin"); origin != "" && origin != "http://"+r.Host {
		respond(w, 403, map[string]string{"error": "Cross-origin requests are rejected"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	r = r.WithContext(ctx)
	if !strings.HasPrefix(r.URL.Path, "/api/") {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			respond(w, 405, map[string]string{"error": "GET required"})
			return
		}
		name := r.URL.Path
		if name == "/" {
			name = "/index.html"
		}
		if !regexp.MustCompile(`^/(index\.html|assets/[A-Za-z0-9_.-]+)$`).MatchString(name) {
			http.NotFound(w, r)
			return
		}
		path := filepath.Join(s.web, filepath.FromSlash(name[1:]))
		if _, err := os.Stat(path); err != nil {
			http.NotFound(w, r)
			return
		}
		http.ServeFile(w, r, path)
		return
	}
	value, err := s.route(w, r)
	if err != nil {
		var api apiError
		if errors.As(err, &api) {
			respond(w, api.code, map[string]string{"error": api.message})
		} else if errors.Is(err, pgx.ErrNoRows) {
			respond(w, 404, map[string]string{"error": "Record not found"})
		} else {
			respond(w, 500, map[string]string{"error": "Spatial query failed; no review was saved"})
		}
		return
	}
	if value != nil {
		respond(w, 200, value)
	}
}

func (s *Server) jsonQuery(ctx context.Context, sql string, args ...any) (json.RawMessage, error) {
	var out []byte
	err := s.db.QueryRow(ctx, sql, args...).Scan(&out)
	return json.RawMessage(out), err
}
func (s *Server) route(w http.ResponseWriter, r *http.Request) (any, error) {
	path := r.URL.Path
	if path == "/api/reviews" && r.Method == http.MethodPost {
		return s.review(r)
	}
	if r.Method != http.MethodGet {
		return nil, apiError{405, "Method not supported"}
	}
	if path == "/api/meta" {
		return s.jsonQuery(r.Context(), `SELECT jsonb_build_object('snapshot',s.id,'manifest',s.manifest,'report',s.report,'communities',(SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.source->>'name','center',ST_AsGeoJSON(ST_PointOnSurface(c.geom))::jsonb) ORDER BY c.source->>'name') FROM communities c WHERE c.snapshot=s.id)) FROM snapshots s JOIN active_snapshot a ON a.snapshot=s.id`)
	}
	snapshot := r.URL.Query().Get("snapshot")
	if !hex64.MatchString(snapshot) {
		return nil, bad("A valid source snapshot is required")
	}
	var active string
	if err := s.db.QueryRow(r.Context(), "SELECT snapshot FROM active_snapshot").Scan(&active); err != nil {
		return nil, err
	}
	if active != snapshot {
		return nil, apiError{409, "The source snapshot changed. Reload before continuing."}
	}
	switch {
	case path == "/api/assets":
		return s.queue(r, snapshot)
	case strings.HasPrefix(path, "/api/assets/"):
		id := strings.TrimPrefix(path, "/api/assets/")
		if !identifier.MatchString(id) {
			return nil, bad("Invalid asset identifier")
		}
		return s.asset(r.Context(), snapshot, id)
	case path == "/api/nearby":
		return s.nearby(r, snapshot)
	case path == "/api/export":
		return s.export(r, snapshot)
	case strings.HasPrefix(path, "/api/tiles/"):
		return nil, s.tile(w, r, snapshot)
	default:
		return nil, apiError{404, "Not found"}
	}
}

func filter(r *http.Request) (string, int, string, error) {
	q := r.URL.Query()
	community := q.Get("community")
	if community != "" && !identifier.MatchString(community) {
		return "", 0, "", bad("Invalid community")
	}
	bit := 0
	var err error
	if q.Get("flag") != "" {
		bit, err = strconv.Atoi(q.Get("flag"))
		if err != nil || (bit != 0 && bit != 1 && bit != 2 && bit != 4 && bit != 8 && bit != 16 && bit != 32 && bit != 64 && bit != -1) {
			return "", 0, "", bad("Unknown review filter")
		}
	}
	text := strings.TrimSpace(q.Get("q"))
	if len(text) > 80 {
		return "", 0, "", bad("Search is limited to 80 characters")
	}
	return community, bit, text, nil
}

const predicate = `a.snapshot=$1 AND ($2='' OR a.source->>'comm_code'=$2) AND ($3::int=0 OR ($3=-1 AND a.flags>0) OR ($3>0 AND a.flags & $3<>0)) AND ($4='' OR a.id ILIKE '%'||$4||'%' OR a.source->>'common_name' ILIKE '%'||$4||'%')`
const summary = `jsonb_build_object('id',a.id,'name',a.source->>'common_name','type',a.source->>'asset_type','community',a.source->>'comm_code','flags',a.flags,'point',ST_AsGeoJSON(a.geom,15)::jsonb,'version',coalesce((SELECT max(version) FROM reviews r WHERE r.snapshot=a.snapshot AND r.asset_id=a.id),0),'status',coalesce((SELECT status FROM reviews r WHERE r.snapshot=a.snapshot AND r.asset_id=a.id ORDER BY version DESC LIMIT 1),'open'))`

func (s *Server) queue(r *http.Request, snapshot string) (any, error) {
	community, bit, text, err := filter(r)
	if err != nil {
		return nil, err
	}
	after := r.URL.Query().Get("after")
	if after != "" && !identifier.MatchString(after) {
		return nil, bad("Invalid cursor")
	}
	return s.jsonQuery(r.Context(), `SELECT jsonb_build_object('snapshot',$1::text,'total',(SELECT count(*) FROM assets a WHERE `+predicate+`),'items',coalesce((SELECT jsonb_agg(t.item ORDER BY t.id) FROM (SELECT a.id,`+summary+` AS item FROM assets a WHERE `+predicate+` AND a.id>$5 ORDER BY a.id LIMIT 60)t),'[]'))`, snapshot, community, bit, text, after)
}
func (s *Server) asset(ctx context.Context, snapshot, id string) (any, error) {
	return s.jsonQuery(ctx, `SELECT `+summary+` || jsonb_build_object('snapshot',a.snapshot,'source',a.source,'source_sha256',a.source_sha256,'covered_by',a.covered_by,'boundary_m',a.boundary_m,'duplicates',a.duplicate_count,'quarantine',a.quarantine,'projected',ST_AsGeoJSON(a.projected,15)::jsonb,'history',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY version DESC) FROM reviews r WHERE r.snapshot=a.snapshot AND r.asset_id=a.id),'[]')) FROM assets a WHERE a.snapshot=$1 AND a.id=$2`, snapshot, id)
}

func coordinates(lon, lat float64) bool {
	return !math.IsNaN(lon) && !math.IsNaN(lat) && !math.IsInf(lon, 0) && !math.IsInf(lat, 0) && lon >= -115 && lon <= -113 && lat >= 50 && lat <= 52
}

// Both nearby results and radius exports use this exact projected membership.
const radiusSelection = `WITH center AS(SELECT ST_Transform(ST_SetSRID(ST_MakePoint($2,$3),4326),26912) g), matches AS(SELECT a.*,ST_Distance(a.projected,c.g) AS distance_m FROM assets a,center c WHERE a.snapshot=$1 AND ST_DWithin(a.projected,c.g,$4)) `

func radiusParameters(r *http.Request) (float64, float64, float64, error) {
	q := r.URL.Query()
	lon, e1 := strconv.ParseFloat(q.Get("lon"), 64)
	lat, e2 := strconv.ParseFloat(q.Get("lat"), 64)
	radius, e3 := strconv.ParseFloat(q.Get("radius"), 64)
	if e1 != nil || e2 != nil || e3 != nil || !coordinates(lon, lat) || math.IsNaN(radius) || math.IsInf(radius, 0) || radius < 0 || radius > 1000 {
		return 0, 0, 0, bad("Use Calgary coordinates and a radius from 0 to 1000 metres")
	}
	return lon, lat, radius, nil
}

func (s *Server) nearby(r *http.Request, snapshot string) (any, error) {
	lon, lat, radius, err := radiusParameters(r)
	if err != nil {
		return nil, err
	}
	return s.jsonQuery(r.Context(), radiusSelection+`SELECT jsonb_build_object('snapshot',$1::text,'radius_m',$4::float,'total',(SELECT count(*) FROM matches),'items',coalesce((SELECT jsonb_agg(v.item ORDER BY v.distance_m,v.id) FROM (SELECT a.id,a.distance_m,`+summary+`||jsonb_build_object('distance_m',a.distance_m) AS item FROM matches a ORDER BY distance_m,id LIMIT 200)v),'[]'))`, snapshot, lon, lat, radius)
}

// Reject duplicate members as well as unknown fields and concatenated documents.
func uniqueJSON(data []byte) error {
	d := json.NewDecoder(bytes.NewReader(data))
	var walk func() error
	walk = func() error {
		tok, err := d.Token()
		if err != nil {
			return err
		}
		if delim, ok := tok.(json.Delim); ok {
			switch delim {
			case '{':
				seen := map[string]bool{}
				for d.More() {
					key, err := d.Token()
					if err != nil {
						return err
					}
					name := key.(string)
					if seen[name] {
						return errors.New("duplicate JSON member")
					}
					seen[name] = true
					if err = walk(); err != nil {
						return err
					}
				}
				_, err = d.Token()
				return err
			case '[':
				for d.More() {
					if err = walk(); err != nil {
						return err
					}
				}
				_, err = d.Token()
				return err
			default:
				return errors.New("invalid delimiter")
			}
		}
		return nil
	}
	if err := walk(); err != nil {
		return err
	}
	if _, err := d.Token(); err != io.EOF {
		return errors.New("one JSON document required")
	}
	return nil
}

type reviewInput struct {
	Snapshot        string   `json:"snapshot"`
	AssetID         string   `json:"asset_id"`
	ExpectedVersion *int     `json:"expected_version"`
	Status          string   `json:"status"`
	Note            string   `json:"note"`
	Lon             *float64 `json:"proposed_lon"`
	Lat             *float64 `json:"proposed_lat"`
}

func (s *Server) review(r *http.Request) (any, error) {
	if strings.Split(r.Header.Get("Content-Type"), ";")[0] != "application/json" {
		return nil, apiError{415, "Use application/json"}
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, 65537))
	if err != nil || len(data) > 65536 {
		return nil, apiError{413, "Review body exceeds 64 KiB"}
	}
	if err = uniqueJSON(data); err != nil {
		return nil, bad(err.Error())
	}
	var input reviewInput
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err = decoder.Decode(&input); err != nil {
		return nil, bad("Review fields are invalid")
	}
	if !hex64.MatchString(input.Snapshot) || !identifier.MatchString(input.AssetID) || input.ExpectedVersion == nil || *input.ExpectedVersion < 0 || *input.ExpectedVersion > 1000000 {
		return nil, bad("Snapshot, asset and expected version are required")
	}
	input.Note = strings.TrimSpace(input.Note)
	if len([]rune(input.Note)) < 1 || len([]rune(input.Note)) > 2000 || strings.ContainsRune(input.Note, '\x00') {
		return nil, bad("Add a note of 1–2000 characters")
	}
	if input.Status != "open" && input.Status != "checked" && input.Status != "follow_up" {
		return nil, bad("Unknown review status")
	}
	if (input.Lon == nil) != (input.Lat == nil) {
		return nil, bad("Provide both proposed coordinates")
	}
	if input.Lon != nil && !coordinates(*input.Lon, *input.Lat) {
		return nil, bad("Proposed coordinates must be in the Calgary envelope")
	}
	tx, err := s.db.Begin(r.Context())
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(r.Context())
	var active string
	if err = tx.QueryRow(r.Context(), "SELECT snapshot FROM active_snapshot FOR SHARE").Scan(&active); err != nil {
		return nil, err
	}
	if active != input.Snapshot {
		return nil, apiError{409, "Source changed; reload before reviewing"}
	}
	var exists string
	if err = tx.QueryRow(r.Context(), "SELECT id FROM assets WHERE snapshot=$1 AND id=$2 FOR UPDATE", input.Snapshot, input.AssetID).Scan(&exists); err != nil {
		return nil, err
	}
	var version int
	if err = tx.QueryRow(r.Context(), "SELECT coalesce(max(version),0) FROM reviews WHERE snapshot=$1 AND asset_id=$2", input.Snapshot, input.AssetID).Scan(&version); err != nil {
		return nil, err
	}
	if version != *input.ExpectedVersion {
		return nil, apiError{409, "This asset was reviewed in another window. Reload its history."}
	}
	if input.Lon != nil {
		var distance *float64
		if err = tx.QueryRow(r.Context(), "SELECT ST_Distance(projected,ST_Transform(ST_SetSRID(ST_MakePoint($3,$4),4326),26912)) FROM assets WHERE snapshot=$1 AND id=$2", input.Snapshot, input.AssetID, *input.Lon, *input.Lat).Scan(&distance); err != nil {
			return nil, err
		}
		if distance == nil || *distance > 100 {
			return nil, bad("Proposed positions must be within 100 projected metres of the source")
		}
	}
	_, err = tx.Exec(r.Context(), "INSERT INTO reviews(snapshot,asset_id,version,status,note,proposed_lon,proposed_lat) VALUES($1,$2,$3,$4,$5,$6,$7)", input.Snapshot, input.AssetID, version+1, input.Status, input.Note, input.Lon, input.Lat)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(r.Context()); err != nil {
		return nil, err
	}
	return map[string]any{"version": version + 1, "snapshot": input.Snapshot, "asset_id": input.AssetID}, nil
}
