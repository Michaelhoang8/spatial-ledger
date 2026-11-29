CREATE EXTENSION IF NOT EXISTS postgis;
CREATE TABLE IF NOT EXISTS snapshots (
  id text PRIMARY KEY CHECK (length(id)=64), manifest jsonb NOT NULL,
  loaded_at timestamptz NOT NULL DEFAULT now(), report jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS active_snapshot (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  snapshot text NOT NULL REFERENCES snapshots(id)
);
CREATE TABLE IF NOT EXISTS assets (
  snapshot text NOT NULL REFERENCES snapshots(id), id text NOT NULL,
  source jsonb NOT NULL, source_sha256 text NOT NULL,
  geom geometry(Point,4326), projected geometry(Point,26912),
  covered_by text[] NOT NULL DEFAULT '{}', boundary_m double precision,
  duplicate_count integer NOT NULL DEFAULT 1, flags integer NOT NULL DEFAULT 0,
  quarantine text, PRIMARY KEY(snapshot,id)
);
CREATE INDEX IF NOT EXISTS assets_geo ON assets USING gist(geom);
CREATE INDEX IF NOT EXISTS assets_metric ON assets USING gist(projected);
CREATE INDEX IF NOT EXISTS assets_queue ON assets(snapshot,flags,id);
CREATE INDEX IF NOT EXISTS assets_community ON assets(snapshot,(source->>'comm_code'));
CREATE TABLE IF NOT EXISTS communities (
  snapshot text NOT NULL REFERENCES snapshots(id), id text NOT NULL,
  source jsonb NOT NULL, geom geometry(MultiPolygon,4326) NOT NULL,
  projected geometry(MultiPolygon,26912) NOT NULL,
  PRIMARY KEY(snapshot,id)
);
CREATE INDEX IF NOT EXISTS communities_geo ON communities USING gist(geom);
CREATE INDEX IF NOT EXISTS communities_metric ON communities USING gist(projected);
CREATE TABLE IF NOT EXISTS context_features (
  snapshot text NOT NULL REFERENCES snapshots(id), layer text NOT NULL,
  id text NOT NULL, source jsonb NOT NULL, geom geometry(Geometry,4326) NOT NULL,
  PRIMARY KEY(snapshot,layer,id)
);
CREATE INDEX IF NOT EXISTS context_geo ON context_features USING gist(geom);
CREATE TABLE IF NOT EXISTS reviews (
  snapshot text NOT NULL, asset_id text NOT NULL, version integer NOT NULL CHECK(version>0),
  status text NOT NULL CHECK(status IN ('open','checked','follow_up')),
  note text NOT NULL CHECK(length(note) BETWEEN 1 AND 2000),
  proposed_lon double precision, proposed_lat double precision,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(snapshot,asset_id,version),
  FOREIGN KEY(snapshot,asset_id) REFERENCES assets(snapshot,id),
  CHECK((proposed_lon IS NULL)=(proposed_lat IS NULL)),
  CHECK(proposed_lon BETWEEN -115 AND -113), CHECK(proposed_lat BETWEEN 50 AND 52)
);
