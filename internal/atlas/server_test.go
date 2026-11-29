package atlas

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestJSONContract(t *testing.T) {
	for _, input := range []string{`{"x":1,"x":2}`, `{"a":{"b":1,"b":2}}`, `{} {}`, `{} garbage`, `{"x":NaN}`, `[1,]`} {
		if uniqueJSON([]byte(input)) == nil {
			t.Errorf("accepted %s", input)
		}
	}
	for _, input := range []string{`{"x":1}`, `{"a":[{"x":1},{"x":2}]}`, `{}`} {
		if err := uniqueJSON([]byte(input)); err != nil {
			t.Error(err)
		}
	}
}
func TestCoordinateContract(t *testing.T) {
	for _, p := range [][2]float64{{math.NaN(), 51}, {-114, math.Inf(1)}, {-120, 51}, {-114, 49}} {
		if coordinates(p[0], p[1]) {
			t.Error("accepted", p)
		}
	}
	if !coordinates(-114.1, 51.1) {
		t.Fatal("rejected valid Calgary point")
	}
}
func TestHTTPBoundary(t *testing.T) {
	server := New(nil, t.TempDir(), 8900)
	for _, c := range []struct {
		method, path, host, origin string
		status                     int
	}{{"GET", "/", "evil.example", "", 400}, {"GET", "/", "127.0.0.1:8900", "https://evil.example", 403}, {"GET", "/.env", "127.0.0.1:8900", "", 404}, {"POST", "/", "127.0.0.1:8900", "", 405}, {"GET", "/api/assets", "127.0.0.1:8900", "", 400}, {"POST", "/api/reviews", "127.0.0.1:8900", "", 415}} {
		r := httptest.NewRequest(c.method, c.path, nil)
		r.Host = c.host
		r.Header.Set("Origin", c.origin)
		w := httptest.NewRecorder()
		server.ServeHTTP(w, r)
		if w.Code != c.status {
			t.Errorf("%s %s: %d want %d", c.method, c.path, w.Code, c.status)
		}
	}
}

func fixtureServer(t *testing.T) (*Server, string) {
	t.Helper()
	dsn := os.Getenv("SPATIAL_TEST_DSN")
	if dsn == "" {
		t.Skip("Set SPATIAL_TEST_DSN to run actual PostGIS integration tests")
	}
	ctx := context.Background()
	admin, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	name := fmt.Sprintf("test_atlas_%d", time.Now().UnixNano())
	if _, err = admin.Exec(ctx, "CREATE SCHEMA "+name); err != nil {
		t.Fatal(err)
	}
	config, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	config.ConnConfig.RuntimeParams["search_path"] = name + ",public"
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { pool.Close(); _, _ = admin.Exec(ctx, "DROP SCHEMA "+name+" CASCADE"); admin.Close() })
	sql, err := os.ReadFile(filepath.Join("..", "..", "sql", "schema.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, string(sql)); err != nil {
		t.Fatal(err)
	}
	snapshot := strings.Repeat("a", 64)
	_, err = pool.Exec(ctx, `INSERT INTO snapshots(id,manifest) VALUES($1,'{}');`, snapshot)
	if err != nil {
		t.Fatal(err)
	}
	_, err = pool.Exec(ctx, "INSERT INTO active_snapshot VALUES(true,$1)", snapshot)
	if err != nil {
		t.Fatal(err)
	}
	for i, p := range [][2]float64{{-114.07, 51.05}, {-114.0701, 51.05}, {-114.09, 51.05}} {
		_, err = pool.Exec(ctx, `INSERT INTO assets(snapshot,id,source,source_sha256,geom,projected,flags,covered_by) SELECT $1,$2,'{"asset_type":"TREE","common_name":"Fixture <elm>","comm_code":"DNC","dbh_cm":"20"}'::jsonb,$3,g,ST_Transform(g,26912),4,ARRAY['ALT'] FROM(SELECT ST_SetSRID(ST_MakePoint($4,$5),4326) g)x`, snapshot, fmt.Sprintf("T-%d", i), strings.Repeat("b", 64), p[0], p[1])
		if err != nil {
			t.Fatal(err)
		}
	}
	return New(pool, t.TempDir(), 8900), snapshot
}
func call(s *Server, method, path string, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, bytes.NewBufferString(body))
	r.Host = s.Address()
	if method == "POST" {
		r.Header.Set("Content-Type", "application/json")
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	return w
}
func TestPostGISReviewConcurrencyAndPreservation(t *testing.T) {
	s, snapshot := fixtureServer(t)
	body := fmt.Sprintf(`{"snapshot":%q,"asset_id":"T-0","expected_version":0,"status":"follow_up","note":"Controlled test only","proposed_lon":-114.0701,"proposed_lat":51.05}`, snapshot)
	results := make(chan int, 2)
	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); results <- call(s, "POST", "/api/reviews", body).Code }()
	}
	wg.Wait()
	close(results)
	counts := map[int]int{}
	for status := range results {
		counts[status]++
	}
	if counts[200] != 1 || counts[409] != 1 {
		t.Fatal(counts)
	}
	var lon float64
	var versions int
	_ = s.db.QueryRow(context.Background(), "SELECT ST_X(geom) FROM assets WHERE id='T-0'").Scan(&lon)
	_ = s.db.QueryRow(context.Background(), "SELECT count(*) FROM reviews WHERE asset_id='T-0'").Scan(&versions)
	if lon != -114.07 || versions != 1 {
		t.Fatal("source was modified or append duplicated")
	}
	w := call(s, "GET", "/api/assets/T-0?snapshot="+snapshot, "")
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"version":1`) {
		t.Fatal(w.Code, w.Body.String())
	}
	invalid := strings.Replace(body, `"expected_version":0`, `"expected_version":1`, 1)
	invalid = strings.Replace(invalid, `-114.0701`, `-114.2`, 1)
	if w = call(s, "POST", "/api/reviews", invalid); w.Code != 400 {
		t.Fatal(w.Code, w.Body.String())
	}
	stale := strings.Replace(body, snapshot, strings.Repeat("c", 64), 1)
	if w = call(s, "POST", "/api/reviews", stale); w.Code != 409 {
		t.Fatal(w.Code)
	}
	for _, broken := range []string{body + `{}`, strings.Replace(body, `"status":"follow_up"`, `"status":"follow_up","status":"checked"`, 1), strings.Replace(body, `"expected_version":0,`, ``, 1)} {
		if w = call(s, "POST", "/api/reviews", broken); w.Code != 400 {
			t.Fatal(w.Code, w.Body.String())
		}
	}
}
func TestPostGISQueriesTilesExports(t *testing.T) {
	s, snapshot := fixtureServer(t)
	for _, path := range []string{"/api/assets?snapshot=" + snapshot + "&flag=4", "/api/nearby?snapshot=" + snapshot + "&lon=-114.07&lat=51.05&radius=20", "/api/export?snapshot=" + snapshot + "&community=DNC", "/api/tiles/assets/14/3000/5480.pbf?snapshot=" + snapshot} {
		w := call(s, "GET", path, "")
		if w.Code != 200 {
			t.Fatal(path, w.Code, w.Body.String())
		}
	}
	w := call(s, "GET", "/api/nearby?snapshot="+snapshot+"&lon=-114.07&lat=51.05&radius=0", "")
	var value struct {
		Total int `json:"total"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &value); err != nil || value.Total != 1 {
		t.Fatal(w.Body.String())
	}
	for _, path := range []string{"/api/assets?snapshot=" + snapshot + "&flag=3", "/api/nearby?snapshot=" + snapshot + "&lon=NaN&lat=51&radius=50", "/api/tiles/assets/30/0/0.pbf?snapshot=" + snapshot} {
		if w = call(s, "GET", path, ""); w.Code != 400 {
			t.Fatal(path, w.Code)
		}
	}
	if w = call(s, "GET", "/api/assets?snapshot="+strings.Repeat("b", 64), ""); w.Code != 409 {
		t.Fatal(w.Code)
	}
}

func TestPostGISRadiusExportAgreementAndBounds(t *testing.T) {
	s, snapshot := fixtureServer(t)
	// Duplicate source coordinates exercise distance ties; more than 200 assets
	// prove the file exports full membership, not only the visible list page.
	_, err := s.db.Exec(context.Background(), `INSERT INTO assets(snapshot,id,source,source_sha256,geom,projected,flags,covered_by) SELECT snapshot,'E-'||lpad(i::text,4,'0'),source,source_sha256,geom,projected,flags,covered_by FROM assets CROSS JOIN generate_series(1,210)i WHERE id='T-0'`)
	if err != nil {
		t.Fatal(err)
	}
	query := "?snapshot=" + snapshot + "&lon=-114.07&lat=51.05&radius=20"
	nearby := call(s, "GET", "/api/nearby"+query, "")
	var page struct {
		Total int
		Items []struct {
			ID       string
			Distance float64 `json:"distance_m"`
		}
	}
	if err = json.Unmarshal(nearby.Body.Bytes(), &page); err != nil || page.Total != 212 || len(page.Items) != 200 {
		t.Fatal(nearby.Body.String(), err)
	}
	exported := call(s, "GET", "/api/export"+query+"&scope=radius&community=NO_MATCH&flag=1&q=NO_MATCH", "")
	var file struct {
		Features []struct {
			ID         string
			Properties struct {
				Distance float64 `json:"distance_m"`
			}
		}
		Scope struct {
			Kind   string
			Radius float64 `json:"radius_m"`
			Queue  bool    `json:"queue_filters_applied"`
		} `json:"query_scope"`
	}
	if exported.Code != 200 {
		t.Fatal(exported.Code, exported.Body.String())
	}
	if err = json.Unmarshal(exported.Body.Bytes(), &file); err != nil || len(file.Features) != page.Total || file.Scope.Kind != "radius" || file.Scope.Radius != 20 || file.Scope.Queue {
		t.Fatal(exported.Body.String(), err)
	}
	for i, item := range page.Items {
		if item.ID != file.Features[i].ID || item.Distance != file.Features[i].Properties.Distance {
			t.Fatalf("list/export mismatch at %d", i)
		}
	}
	if file.Features[210].ID != "T-0" || file.Features[211].ID != "T-1" {
		t.Fatal("distance/id ordering changed")
	}
	for _, suffix := range []string{"&scope=wrong", "&scope=radius&radius=NaN", "&scope=radius&lon=Inf"} {
		// Set rather than append duplicate keys to exercise invalid values.
		r := httptest.NewRequest("GET", "/api/export"+query, nil)
		q := r.URL.Query()
		for _, part := range strings.Split(strings.TrimPrefix(suffix, "&"), "&") {
			kv := strings.SplitN(part, "=", 2)
			q.Set(kv[0], kv[1])
		}
		if got := call(s, "GET", "/api/export?"+q.Encode(), ""); got.Code != 400 {
			t.Fatal(got.Code, got.Body.String())
		}
	}
	if got := call(s, "GET", "/api/export"+query, ""); got.Code != 400 {
		t.Fatal("implicit radius scope accepted", got.Code)
	}
	_, err = s.db.Exec(context.Background(), `INSERT INTO assets(snapshot,id,source,source_sha256,geom,projected,flags,covered_by) SELECT snapshot,'B-'||i::text,source,source_sha256,geom,projected,flags,covered_by FROM assets CROSS JOIN generate_series(1,10000)i WHERE id='T-0'`)
	if err != nil {
		t.Fatal(err)
	}
	if got := call(s, "GET", "/api/export"+query+"&scope=radius", ""); got.Code != 413 {
		t.Fatal("oversized export not rejected", got.Code)
	}
}
