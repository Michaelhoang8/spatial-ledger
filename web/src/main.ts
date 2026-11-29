import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import * as maplibregl from 'maplibre-gl';
import workerURL from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { type GeoJSONSource, type Map as GLMap } from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';

type Point = { type: 'Point'; coordinates: [number, number] };
type Review = {
  version: number;
  status: string;
  note: string;
  created_at: string;
  proposed_lon: number | null;
  proposed_lat: number | null;
};
type Asset = {
  id: string;
  name: string | null;
  type: string;
  community: string;
  flags: number;
  point: Point | null;
  version: number;
  status: string;
  distance_m?: number;
  source?: Record<string, unknown>;
  source_sha256?: string;
  covered_by?: string[];
  boundary_m?: number | null;
  duplicates?: number;
  projected?: Point;
  history?: Review[];
};
type Meta = {
  snapshot: string;
  manifest: { retrieved_utc: string; attribution: string };
  report: {
    rows: number;
    mapped: number;
    flagged: number;
    quarantined: number;
    flags: Record<string, number>;
  };
  communities: { id: string; name: string; center: Point }[];
};
type Queue = { total: number; items: Asset[] };
const flags: [number, string, string][] = [
  [
    4,
    'Community mismatch',
    'The recorded community is not among the polygons covering this point.',
  ],
  [
    64,
    'Near a boundary',
    'Within 2 projected metres of a covering community boundary. Source and transformation uncertainty matter.',
  ],
  [
    32,
    'Shared coordinates',
    'Multiple inventory assets have identical source coordinates. This can be legitimate.',
  ],
  [
    2,
    'DBH not recorded',
    'TREE asset with missing or non-positive diameter. Newly planted trees may have no measurement.',
  ],
  [1, 'Taxonomy incomplete', 'TREE asset with missing genus or species.'],
  [8, 'Outside communities', 'No published community polygon covers this point.'],
  [16, 'Overlapping communities', 'More than one published community polygon covers this point.'],
];
const escape = (s: unknown) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const number = (v: number) => v.toLocaleString('en-CA');
const $ = <T extends HTMLElement = HTMLInputElement>(q: string) => document.querySelector<T>(q)!;
let meta: Meta;
let map: GLMap;
let selected: Asset | null = null;
let listAbort: AbortController | null = null;
let detailAbort: AbortController | null = null;
let detailEpoch = 0;
let nextAfter = '';
let currentItems: Asset[] = [];
let placing = false;
let nearbyMode = false;
let workspaceReady = false;
let completedExport: URLSearchParams | null = null;
let sourceOpen = false;
let communityLabels: maplibregl.Marker[] = [];

$('#app').innerHTML = `
<header class="topbar"><a class="brand" href="/" aria-label="Spatial Ledger home"><span class="brand-mark" aria-hidden="true">◉</span>Spatial Ledger</a><span class="project-name">Calgary / Public trees</span><div class="top-actions"><button id="layers-button" aria-expanded="false">Map layers</button><button id="export-button">Export GeoJSON</button><button id="about-button" aria-label="Source and method">Source & method</button></div><button id="mobile-list" class="mobile-control">Review list</button></header>
<main><section id="map" aria-label="Calgary asset map"></section>
<aside class="queue-panel" aria-label="Asset review queue"><div class="queue-heading"><div><span class="eyebrow">INVENTORY REVIEW</span><h1>Public trees</h1></div><span class="dataset-count" id="dataset-count">…</span></div>
<div class="filters"><label for="community">Community</label><select id="community"><option value="">All Calgary communities</option></select><label for="flag">Review candidates</label><select id="flag"><option value="-1">All flagged assets</option><option value="0">All inventory assets</option>${flags.map(([bit, title]) => `<option value="${bit}">${title}</option>`).join('')}</select><div class="search"><input id="search" type="search" maxlength="80" placeholder="Asset ID or species" aria-label="Search asset ID or species"><button id="search-button" aria-label="Search inventory">Search</button></div></div>
<div class="list-summary"><span id="list-summary">Loading source…</span><button id="reset-nearby" hidden>Clear radius</button></div><div id="asset-list" class="asset-list" aria-live="polite"></div><button id="more" class="more" hidden>Load next 60 assets</button><div class="queue-note">Flags identify records to review. They do not assess tree health or safety.</div></aside>
<div id="notice" class="notice" role="status" hidden></div>
<div class="map-caption"><span class="map-caption-line">CITY OF CALGARY</span><span id="map-mode">Individual assets · zoom 14+</span></div>
<div class="map-legend"><span><i class="dot ordinary"></i>Inventory</span><span><i class="dot flagged"></i>Review candidate</span><span><i class="line"></i>Community</span></div>
<div id="layers" class="floating-panel" hidden><h2>Map layers</h2>${[
  ['assets', 'Public tree inventory'],
  ['communities', 'Community boundaries'],
  ['roads', 'Major roads'],
  ['water', 'Rivers & water'],
]
  .map(
    ([key, title]) => `<label><input type="checkbox" data-layer="${key}" checked>${title}</label>`,
  )
  .join('')}<p>All cartography is served locally from frozen City of Calgary data.</p></div>
<aside id="detail" class="detail-panel" aria-label="Selected asset" hidden></aside>
<dialog id="source-dialog"><div class="dialog-top"><h2 id="dialog-title">Source & method</h2><button id="close-dialog" aria-label="Close dialog">Close</button></div><div id="dialog-body"></div></dialog>
</main><footer><span><i class="status-light"></i>Local PostGIS workspace</span><span id="source-date">Validating snapshot…</span><span>EPSG:4326 / analysis EPSG:26912</span></footer>`;

function notice(message: string, error = false) {
  const el = $('#notice');
  el.textContent = message;
  el.classList.toggle('error', error);
  el.hidden = !message;
}
async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, options);
  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: 'Request failed' }));
    throw new Error(body.error);
  }
  return response.json();
}
function params(): URLSearchParams {
  return new URLSearchParams({
    snapshot: meta.snapshot,
    community: $('#community').value,
    flag: $('#flag').value,
    q: $('#search').value,
  });
}
function tileURL(layer: string) {
  const p = params();
  p.delete('q');
  return `${location.origin}/api/tiles/${layer}/{z}/{x}/{y}.pbf?${p}`;
}
function failed(error: unknown) {
  if (error instanceof DOMException && error.name === 'AbortError') return;
  notice(error instanceof Error ? error.message : 'Request failed', true);
}
function refreshAssetTiles() {
  const src = map.getSource('assets') as maplibregl.VectorTileSource | undefined;
  src?.setTiles([tileURL('assets')]);
}

async function queue(append = false) {
  if (!workspaceReady) return;
  listAbort?.abort();
  listAbort = new AbortController();
  const signal = listAbort.signal;
  $('#list-summary').textContent = 'Querying inventory…';
  try {
    const p = params();
    if (append) p.set('after', nextAfter);
    const data = await request<Queue>(`/api/assets?${p}`, { signal });
    if (signal.aborted) return;
    nearbyMode = false;
    completedExport = new URLSearchParams(p);
    completedExport.delete('after');
    $('#export-button').textContent = 'Export GeoJSON';
    $('#export-button').disabled = false;
    $('#reset-nearby').hidden = true;
    currentItems = append ? [...currentItems, ...data.items] : data.items;
    nextAfter = data.items.at(-1)?.id ?? '';
    $('#list-summary').textContent = `${number(data.total)} matches`;
    $('#more').hidden = currentItems.length >= data.total || data.items.length === 0;
    renderList();
  } catch (e) {
    failed(e);
  }
}
function renderList() {
  $('#asset-list').innerHTML = currentItems.length
    ? currentItems
        .map(
          (a) =>
            `<button class="asset-row ${selected?.id === a.id ? 'selected' : ''}" data-asset="${escape(a.id)}"><span class="asset-dot ${a.flags ? 'flagged' : ''}"></span><span class="asset-copy"><strong>${escape(a.name || a.type)}</strong><span>${escape(a.id)} <b>·</b> ${escape(a.community || 'No community')}${a.distance_m === undefined ? '' : ` <b>·</b> ${a.distance_m.toFixed(1)} m`}</span></span><span class="review-state ${a.status}">${a.status === 'checked' ? 'Checked' : a.status === 'follow_up' ? 'Follow-up' : flags.filter(([bit]) => a.flags & bit).length || '—'}</span></button>`,
        )
        .join('')
    : '<p class="empty">No assets match these filters.</p>';
  document
    .querySelectorAll<HTMLButtonElement>('[data-asset]')
    .forEach((button) => (button.onclick = () => selectAsset(button.dataset.asset!)));
}
function selectionGeometry(a: Asset | null, proposed?: [number, number]) {
  const features: object[] = [];
  if (a?.point)
    features.push({ type: 'Feature', properties: { kind: 'source' }, geometry: a.point });
  if (a?.point && proposed) {
    features.push({
      type: 'Feature',
      properties: { kind: 'proposed' },
      geometry: { type: 'Point', coordinates: proposed },
    });
    features.push({
      type: 'Feature',
      properties: { kind: 'delta' },
      geometry: { type: 'LineString', coordinates: [a.point.coordinates, proposed] },
    });
  }
  (map.getSource('selection') as GeoJSONSource)?.setData({
    type: 'FeatureCollection',
    features,
  } as FeatureCollection);
}
async function selectAsset(id: string, fly = true) {
  detailAbort?.abort();
  detailAbort = new AbortController();
  const signal = detailAbort.signal;
  const epoch = ++detailEpoch;
  placing = false;
  try {
    const data = await request<Asset>(
      `/api/assets/${encodeURIComponent(id)}?snapshot=${meta.snapshot}`,
      { signal },
    );
    if (signal.aborted || epoch !== detailEpoch) return;
    selected = data;
    sourceOpen = false;
    selectionGeometry(data);
    renderDetail();
    renderList();
    $('#detail').hidden = false;
    $('#app').classList.add('has-selection');
    $('#app').classList.remove('show-list');
    if (fly && data.point)
      map.easeTo({
        center: data.point.coordinates,
        zoom: Math.max(16, map.getZoom()),
        duration: matchMedia('(prefers-reduced-motion:reduce)').matches ? 0 : 500,
        padding: {
          left: innerWidth > 900 ? 330 : 0,
          right: innerWidth > 1100 ? 370 : 0,
          top: 40,
          bottom: innerWidth < 700 ? 280 : 40,
        },
      });
  } catch (e) {
    failed(e);
  }
}
function renderDetail() {
  const a = selected!;
  const history = a.history ?? [];
  const latest = history[0];
  $('#detail').innerHTML =
    `<div class="detail-top"><span class="eyebrow">ASSET ${escape(a.id)}</span><button id="close-detail" aria-label="Close selected asset">Close</button></div><h2>${escape(a.name || a.type)}</h2><div class="asset-subtitle">${escape(a.type)} <b>·</b> ${escape(a.community)} <b>·</b> Revision ${a.version}</div>
  <div class="detail-tabs"><button id="review-tab" class="active">Review</button><button id="source-tab">Source record</button></div>
  <section id="review-content"><div class="flag-list">${
    flags
      .filter(([bit]) => a.flags & bit)
      .map(
        ([, title, description]) =>
          `<div class="flag-item"><i></i><div><strong>${title}</strong><p>${description}</p></div></div>`,
      )
      .join('') || '<p class="empty">No configured review flags.</p>'
  }</div>
  <dl class="facts"><div><dt>Recorded community</dt><dd>${escape(a.community || 'Not recorded')}</dd></div><div><dt>Point-in-polygon</dt><dd>${escape(a.covered_by?.join(', ') || 'No coverage')}</dd></div><div><dt>Boundary distance</dt><dd>${a.boundary_m == null ? 'Not available' : `${a.boundary_m.toFixed(2)} m`}</dd></div><div><dt>DBH</dt><dd>${escape(a.source?.dbh_cm ?? 'Not recorded')}${a.source?.dbh_cm ? ' cm' : ''}</dd></div><div><dt>Coordinate occurrences</dt><dd>${a.duplicates}</dd></div></dl>
  <div class="nearby-control"><select id="radius" aria-label="Nearby radius"><option value="50">50 m radius</option><option value="100" selected>100 m radius</option><option value="250">250 m radius</option></select><button id="nearby">Inspect nearby</button></div>
  <form id="review-form"><h3>Local review</h3><label for="status">Disposition</label><select id="status"><option value="open">Open</option><option value="checked">Checked</option><option value="follow_up">Needs follow-up</option></select><label for="note">Review note</label><textarea id="note" maxlength="2000" rows="3" required placeholder="Record what you checked and any uncertainty.">${escape(latest?.note ?? '')}</textarea>
  <details><summary>Propose a position correction</summary><p class="small">Within 100 m of the source. Original coordinates stay unchanged.</p><div class="coordinate-inputs"><label>Longitude<input id="proposed-lon" type="number" step="any" min="-115" max="-113"></label><label>Latitude<input id="proposed-lat" type="number" step="any" min="50" max="52"></label></div><button id="place" type="button">Choose on map</button><button id="clear-position" type="button">Clear proposal</button></details><button type="submit" id="save-review" class="primary">Save review</button><p class="local-only">Saved only in this local workspace. Not sent to the City.</p></form>
  <section class="history"><h3>Review history <span>${history.length}</span></h3>${history.map((r) => `<article><div><strong>Revision ${r.version} · ${escape(r.status.replace('_', ' '))}</strong><time>${new Date(r.created_at).toLocaleString('en-CA')}</time></div><p>${escape(r.note)}</p>${r.proposed_lon == null ? '' : `<p class="small">Proposed: ${r.proposed_lon.toFixed(7)}, ${r.proposed_lat!.toFixed(7)}</p>`}</article>`).join('') || '<p class="small">No local reviews yet.</p>'}</section></section>
  <section id="source-content" hidden><p class="small">Selected public fields from the frozen publisher response. Identifier: <strong>WAM ID</strong>. The short tree asset code is not unique.</p><pre>${escape(JSON.stringify(a.source, null, 2))}</pre><p class="small">Canonical selected-row SHA-256</p><code class="hash">${a.source_sha256}</code><p class="small">Longitude / latitude in EPSG:4326. Analysis: NAD83 / UTM zone 12N. Boundary precision is not survey accuracy.</p></section>`;
  $('#status').value = latest?.status ?? 'open';
  if (latest?.proposed_lon != null) {
    $('#proposed-lon').value = String(latest.proposed_lon);
    $('#proposed-lat').value = String(latest.proposed_lat);
    selectionGeometry(a, [latest.proposed_lon, latest.proposed_lat!]);
  }
  $('#close-detail').onclick = () => {
    selected = null;
    detailEpoch++;
    detailAbort?.abort();
    $('#detail').hidden = true;
    $('#app').classList.remove('has-selection');
    selectionGeometry(null);
    renderList();
  };
  $('#source-tab').onclick = () => {
    sourceOpen = true;
    tabs();
  };
  $('#review-tab').onclick = () => {
    sourceOpen = false;
    tabs();
  };
  $('#review-form').onsubmit = saveReview;
  $('#nearby').onclick = nearby;
  $('#place').onclick = () => {
    placing = true;
    notice('Click the map to propose a position. The source point stays unchanged.');
  };
  $('#clear-position').onclick = () => {
    $('#proposed-lon').value = '';
    $('#proposed-lat').value = '';
    placing = false;
    selectionGeometry(a);
  };
  ['proposed-lon', 'proposed-lat'].forEach((id) => ($(`#${id}`).oninput = proposalPreview));
}
function tabs() {
  $('#source-content').hidden = !sourceOpen;
  $('#review-content').hidden = sourceOpen;
  $('#source-tab').classList.toggle('active', sourceOpen);
  $('#review-tab').classList.toggle('active', !sourceOpen);
}
function proposalPreview() {
  const lon = $('#proposed-lon').value,
    lat = $('#proposed-lat').value;
  selectionGeometry(selected, lon && lat ? [+lon, +lat] : undefined);
}
async function saveReview(event: SubmitEvent) {
  event.preventDefault();
  if (!selected) return;
  const asset = selected;
  const epoch = detailEpoch;
  const button = $<HTMLButtonElement>('#save-review');
  button.disabled = true;
  const lon = $('#proposed-lon').value,
    lat = $('#proposed-lat').value;
  try {
    await request('/api/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        snapshot: meta.snapshot,
        asset_id: asset.id,
        expected_version: asset.version,
        status: $('#status').value,
        note: $('#note').value,
        proposed_lon: lon ? +lon : null,
        proposed_lat: lat ? +lat : null,
      }),
    });
    notice(`Review saved for ${asset.id}. Source geometry preserved.`);
    if (epoch === detailEpoch) await selectAsset(asset.id, false);
    if (!nearbyMode) await queue();
  } catch (e) {
    failed(e);
  } finally {
    if (button.isConnected) button.disabled = false;
  }
}
async function nearby() {
  if (!selected?.point) return;
  const [lon, lat] = selected.point.coordinates;
  const radius = $('#radius').value;
  listAbort?.abort();
  listAbort = new AbortController();
  const signal = listAbort.signal;
  try {
    const data = await request<Queue>(
      `/api/nearby?${new URLSearchParams({ snapshot: meta.snapshot, lon: String(lon), lat: String(lat), radius })}`,
      { signal },
    );
    if (signal.aborted) return;
    nearbyMode = true;
    completedExport = new URLSearchParams({
      snapshot: meta.snapshot,
      scope: 'radius',
      lon: String(lon),
      lat: String(lat),
      radius,
    });
    $('#export-button').textContent = 'Export radius GeoJSON';
    currentItems = data.items;
    $('#list-summary').textContent =
      `${number(data.total)} within ${radius} m${data.total > 200 ? ' · nearest 200 shown' : ''}`;
    $('#more').hidden = true;
    $('#reset-nearby').hidden = false;
    renderList();
    notice('Radius membership uses projected source coordinates, regardless of the queue filters.');
  } catch (e) {
    failed(e);
  }
}

function showAbout() {
  $('#dialog-title').textContent = 'Source & method';
  $('#dialog-body').innerHTML =
    `<dl class="facts"><div><dt>Snapshot</dt><dd>${meta.snapshot.slice(0, 16)}</dd></div><div><dt>Inventory</dt><dd>${number(meta.report.rows)} public assets</dd></div><div><dt>Mapped / quarantine</dt><dd>${number(meta.report.mapped)} / ${meta.report.quarantined}</dd></div><div><dt>Flagged records</dt><dd>${number(meta.report.flagged)}</dd></div></dl><h3>Review criteria</h3>${flags.map(([bit, title, desc]) => `<p><strong>${escape(title)} · ${number(meta.report.flags[String(bit)] ?? 0)}</strong><br>${desc}</p>`).join('')}<h3>Geometry contract</h3><p>PostGIS covers tests retain all matching polygons, including exact boundaries. Metre queries use EPSG:26912 (NAD83 / UTM zone 12N); the WGS84-to-NAD83 transformation uses the installed PROJ pipeline. These are inventory checks, not cadastral or survey measurements.</p><p>At zoom levels below 14, dots aggregate assets into a projected display grid. They are not individual tree locations. Filters apply before grouping; names and text search affect the list only.</p><p>Source layers are independently published snapshots; different update dates can explain apparent mismatches. Repeated coordinates and absent diameters can be legitimate.</p><p><a href="https://data.calgary.ca/Environment/Public-Trees/tfs4-3wwa" target="_blank" rel="noreferrer">City of Calgary Public Trees</a> · <a href="https://data.calgary.ca/stories/s/u45n-7awa/" target="_blank" rel="noreferrer">Open Government Licence – City of Calgary</a></p><p>${escape(meta.manifest.attribution)}</p>`;
  $<HTMLDialogElement>('#source-dialog').showModal();
}
async function exportGeoJSON() {
  const button = $<HTMLButtonElement>('#export-button');
  button.disabled = true;
  if (!completedExport) {
    button.disabled = false;
    return;
  }
  const query = new URLSearchParams(completedExport);
  const isRadius = query.get('scope') === 'radius';
  try {
    const data = await request<{ features: unknown[] }>(`/api/export?${query}`);
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/geo+json' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = `calgary-assets-${isRadius ? 'radius-' + query.get('radius') + 'm' : query.get('community') || 'filtered'}.geojson`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notice(
      `${number(data.features.length)} ${isRadius ? 'radius' : 'queue'} records exported with original geometry and separate review properties.`,
    );
  } catch (e) {
    failed(e);
  } finally {
    button.disabled = false;
  }
}

function startMap() {
  // MapLibre 6 ships its module worker separately. Explicitly emit it through
  // Vite; its default sibling URL is not preserved by a bundled entry module.
  maplibregl.setWorkerUrl(workerURL);
  maplibregl.setWorkerCount(2);
  map = new maplibregl.Map({
    container: 'map',
    center: [-114.079, 51.049],
    zoom: 14.2,
    minZoom: 9,
    maxZoom: 19,
    maxBounds: [
      [-114.7, 50.5],
      [-113.4, 51.5],
    ],
    attributionControl: false,
    renderWorldCopies: false,
    style: {
      version: 8,
      sources: {},
      layers: [{ id: 'paper', type: 'background', paint: { 'background-color': '#12252b' } }],
    },
  });
  map.addControl(
    new maplibregl.NavigationControl({ showCompass: true, visualizePitch: false }),
    'bottom-right',
  );
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric', maxWidth: 120 }), 'bottom-left');
  map.addControl(
    new maplibregl.AttributionControl({
      compact: true,
      customAttribution: '© City of Calgary · OGL Calgary',
    }),
    'bottom-right',
  );
  map.on('load', () => {
    for (const layer of ['communities', 'water', 'roads', 'assets'])
      map.addSource(layer, { type: 'vector', tiles: [tileURL(layer)], minzoom: 9, maxzoom: 19 });
    map.addLayer({
      id: 'community-fill',
      type: 'fill',
      source: 'communities',
      'source-layer': 'communities',
      paint: { 'fill-color': '#162e32', 'fill-opacity': 0.5 },
    });
    map.addLayer({
      id: 'water-fill',
      type: 'fill',
      source: 'water',
      'source-layer': 'water',
      paint: { 'fill-color': '#285b62', 'fill-opacity': 0.95 },
    });
    map.addLayer({
      id: 'water-outline',
      type: 'line',
      source: 'water',
      'source-layer': 'water',
      paint: { 'line-color': '#3e7175', 'line-width': 0.7 },
    });
    map.addLayer({
      id: 'road-casing',
      type: 'line',
      source: 'roads',
      'source-layer': 'roads',
      paint: {
        'line-color': '#46605d',
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2, 16, 7],
      },
    });
    map.addLayer({
      id: 'road-line',
      type: 'line',
      source: 'roads',
      'source-layer': 'roads',
      paint: {
        'line-color': '#273f40',
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 16, 4],
      },
    });
    map.addLayer({
      id: 'community-line',
      type: 'line',
      source: 'communities',
      'source-layer': 'communities',
      paint: {
        'line-color': '#8aa393',
        'line-width': 1,
        'line-dasharray': [4, 3],
        'line-opacity': 0.65,
      },
    });
    map.addLayer({
      id: 'tree-points',
      type: 'circle',
      source: 'assets',
      'source-layer': 'assets',
      paint: {
        'circle-color': [
          'case',
          [
            'any',
            ['>', ['coalesce', ['get', 'flags'], 0], 0],
            ['>', ['coalesce', ['get', 'flagged'], 0], 0],
          ],
          '#e0a06c',
          '#8fae78',
        ],
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 2.5, 13, 4, 16, 5.5, 19, 8],
        'circle-opacity': 0.82,
        'circle-stroke-color': '#162b2d',
        'circle-stroke-width': 1,
      },
    });
    map.addSource('selection', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
    map.addLayer({
      id: 'delta-line',
      type: 'line',
      source: 'selection',
      filter: ['==', ['get', 'kind'], 'delta'],
      paint: { 'line-color': '#c5b7e2', 'line-width': 2, 'line-dasharray': [2, 2] },
    });
    map.addLayer({
      id: 'selected-point',
      type: 'circle',
      source: 'selection',
      filter: ['!=', ['get', 'kind'], 'delta'],
      paint: {
        'circle-radius': 10,
        'circle-color': ['case', ['==', ['get', 'kind'], 'proposed'], '#c5b7e2', '#f1d190'],
        'circle-stroke-width': 3,
        'circle-stroke-color': '#fff',
      },
    });
    map.on('click', (event) => {
      if (placing && selected) {
        $('#proposed-lon').value = event.lngLat.lng.toFixed(7);
        $('#proposed-lat').value = event.lngLat.lat.toFixed(7);
        placing = false;
        proposalPreview();
        notice('Proposed position set. Save a review to retain it.');
        return;
      }
      const feature = map.queryRenderedFeatures(event.point, { layers: ['tree-points'] })[0];
      if (!feature) return;
      if (feature.properties.id) selectAsset(String(feature.properties.id));
      else map.easeTo({ center: event.lngLat, zoom: 14.2, duration: 400 });
    });
    map.on('mouseenter', 'tree-points', () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'tree-points', () => {
      map.getCanvas().style.cursor = '';
    });
    workspaceReady = true;
    setWorkspaceEnabled(true);
    queue();
    updateLabels();
  });
  map.on('zoomend', () => {
    $('#map-mode').textContent =
      map.getZoom() < 14
        ? 'Aggregated display grid · zoom in for assets'
        : 'Individual source asset locations';
  });
  map.on('error', (e) => notice(`Map layer could not load: ${e.error.message}`, true));
  map.on('moveend', updateLabels);
}

function updateLabels() {
  communityLabels.forEach((marker) => marker.remove());
  communityLabels = [];
  if (map.getZoom() > 16 || map.getZoom() < 10) return;
  const bounds = map.getBounds();
  for (const community of meta.communities
    .filter((c) => bounds.contains(c.center.coordinates))
    .slice(0, 40)) {
    const label = document.createElement('span');
    label.className = 'community-label';
    label.textContent = community.name;
    communityLabels.push(
      new maplibregl.Marker({ element: label, anchor: 'center' })
        .setLngLat(community.center.coordinates)
        .addTo(map),
    );
  }
}

function setWorkspaceEnabled(enabled: boolean) {
  document
    .querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLButtonElement
    >('#community, #flag, #search, #search-button, #more, #reset-nearby, #export-button, #about-button, #layers-button, [data-layer]')
    .forEach((control) => {
      control.disabled = !enabled;
    });
  $('#export-button').disabled = !enabled || !completedExport;
}

async function main() {
  try {
    meta = await request<Meta>('/api/meta');
    $('#dataset-count').textContent = number(meta.report.rows);
    $('#source-date').textContent =
      `Frozen ${new Date(meta.manifest.retrieved_utc).toLocaleDateString('en-CA')}`;
    $('#community').innerHTML += meta.communities
      .map((c) => `<option value="${escape(c.id)}">${escape(c.name)}</option>`)
      .join('');
    startMap();
  } catch (e) {
    failed(e);
    $('#list-summary').textContent = 'Source unavailable. Reload the page to retry.';
    setWorkspaceEnabled(false);
  }
}
['community', 'flag'].forEach(
  (id) =>
    ($(`#${id}`).onchange = () => {
      refreshAssetTiles();
      queue();
      const community = meta.communities.find((c) => c.id === $('#community').value);
      if (id === 'community' && community)
        map.easeTo({ center: community.center.coordinates, zoom: 14, duration: 500 });
    }),
);
$('#search-button').onclick = () => queue();
$('#search').onkeydown = (e) => {
  if (e.key === 'Enter') queue();
};
$('#more').onclick = () => queue(true);
$('#reset-nearby').onclick = () => queue();
$('#layers-button').onclick = () => {
  const el = $('#layers');
  el.hidden = !el.hidden;
  $('#layers-button').setAttribute('aria-expanded', String(!el.hidden));
};
document.querySelectorAll<HTMLInputElement>('[data-layer]').forEach(
  (input) =>
    (input.onchange = () => {
      const layers: Record<string, string[]> = {
        assets: ['tree-points'],
        communities: ['community-line', 'community-fill'],
        roads: ['road-line', 'road-casing'],
        water: ['water-fill', 'water-outline'],
      };
      for (const layer of layers[input.dataset.layer!])
        map.setLayoutProperty(layer, 'visibility', input.checked ? 'visible' : 'none');
    }),
);
$('#about-button').onclick = showAbout;
$('#close-dialog').onclick = () => $<HTMLDialogElement>('#source-dialog').close();
$('#export-button').onclick = exportGeoJSON;
$('#mobile-list').onclick = () => $('#app').classList.toggle('show-list');
setWorkspaceEnabled(false);
main();
