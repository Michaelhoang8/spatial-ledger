import '@fontsource/creepster/latin-400.css';
import '@fontsource/jost/latin-500.css';
import '@fontsource/jost/latin-700.css';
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
  [4, 'Wrong neighbourhood', 'The list says one neighbourhood and the map says another.'],
  [
    64,
    'Right on the edge',
    'It’s within 2 metres of a neighbourhood line, so either answer could be right.',
  ],
  [
    32,
    'Two in one spot',
    'Another record has exactly the same location. That can be fine, like a tree and its stump.',
  ],
  [2, 'Never measured', 'There’s no trunk size. New trees often don’t have one yet.'],
  [1, 'Kind not known', 'The list doesn’t say exactly what kind of tree it is.'],
  [8, 'Not in any neighbourhood', 'It’s outside every neighbourhood on the city’s map.'],
  [16, 'In two neighbourhoods', 'Two neighbourhoods overlap here.'],
];
const escape = (s: unknown) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const place = (code: string) =>
  meta.communities
    .find((c) => c.id === code)
    ?.name.toLowerCase()
    .replace(/(^|[\s/-])\w/g, (m) => m.toUpperCase()) ?? code;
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
<header class="topbar"><a class="brand" href="/" aria-label="Start again">Tree records</a><div class="top-actions"><button id="layers-button" aria-expanded="false">What’s on the map</button><button id="export-button">Download this list</button><button id="about-button" aria-label="About the data">About the data</button></div><button id="mobile-list" class="mobile-control">Show the list</button></header>
<main><section id="map" aria-label="Map of public trees"></section>
<aside class="queue-panel" aria-label="List of trees"><div class="queue-heading"><div><h1>Which records look wrong?</h1></div><span class="dataset-count" id="dataset-count">…</span></div>
<div class="filters"><label for="community">Neighbourhood</label><select id="community"><option value="">All of them</option></select><label for="flag">What’s wrong</label><select id="flag"><option value="-1">Anything odd</option><option value="0">Show every tree</option>${flags.map(([bit, title]) => `<option value="${bit}">${title}</option>`).join('')}</select><div class="search"><input id="search" type="search" maxlength="80" placeholder="Oak, spruce…" aria-label="Search by kind of tree or number"><button id="search-button" aria-label="Search">Search</button></div></div>
<div class="list-summary"><span id="list-summary">Loading…</span><button id="reset-nearby" hidden>Back to the list</button></div><div id="asset-list" class="asset-list" aria-live="polite"></div><button id="more" class="more" hidden>Show 60 more</button><div class="queue-note">This is about the records. It says nothing about whether a tree is healthy or safe.</div></aside>
<div id="notice" class="notice" role="status" hidden></div>
<div class="map-caption"><span class="map-caption-line">City of Calgary</span><span id="map-mode">Each dot is a tree</span></div>
<div class="map-legend"><span><i class="dot ordinary"></i>Looks fine</span><span><i class="dot flagged"></i>Worth a look</span><span><i class="line"></i>Neighbourhood</span></div>
<div id="layers" class="floating-panel" hidden><h2>What’s on the map</h2>${[
  ['assets', 'Trees'],
  ['communities', 'Neighbourhood lines'],
  ['roads', 'Major roads'],
  ['water', 'Rivers and lakes'],
]
  .map(
    ([key, title]) => `<label><input type="checkbox" data-layer="${key}" checked>${title}</label>`,
  )
  .join('')}</div>
<aside id="detail" class="detail-panel" aria-label="Chosen tree" hidden></aside>
<dialog id="source-dialog"><div class="dialog-top"><h2 id="dialog-title">About the data</h2><button id="close-dialog" aria-label="Close dialog">Close</button></div><div id="dialog-body"></div></dialog>
</main><footer><span id="source-date">Loading…</span><span>Runs on this computer only</span></footer>`;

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
  $('#list-summary').textContent = 'Looking…';
  try {
    const p = params();
    if (append) p.set('after', nextAfter);
    const data = await request<Queue>(`/api/assets?${p}`, { signal });
    if (signal.aborted) return;
    nearbyMode = false;
    completedExport = new URLSearchParams(p);
    completedExport.delete('after');
    $('#export-button').textContent = 'Download this list';
    $('#export-button').disabled = false;
    $('#reset-nearby').hidden = true;
    currentItems = append ? [...currentItems, ...data.items] : data.items;
    nextAfter = data.items.at(-1)?.id ?? '';
    $('#list-summary').textContent = `${number(data.total)} records`;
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
            `<button class="asset-row ${selected?.id === a.id ? 'selected' : ''}" data-asset="${escape(a.id)}"><span class="asset-dot ${a.flags ? 'flagged' : ''}"></span><span class="asset-copy"><strong>${escape(a.name || a.type)}</strong><span>${escape(a.id)}, ${escape(a.community ? place(a.community) : 'nowhere')}${a.distance_m === undefined ? '' : `, ${a.distance_m.toFixed(1)} m away`}</span></span><span class="review-state ${a.status}">${a.status === 'checked' ? 'Checked' : a.status === 'follow_up' ? 'Go back' : ''}</span></button>`,
        )
        .join('')
    : '<p class="empty">Nothing matches. Try another kind or neighbourhood.</p>';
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
    `<div class="detail-top"><span class="eyebrow">Record ${escape(a.id)}</span><button id="close-detail" aria-label="Close this tree">Close</button></div><h2>${escape(a.name || a.type)}</h2><div class="asset-subtitle">${escape(a.type[0] + a.type.slice(1).toLowerCase())} in ${escape(place(a.community))}</div>
  <div class="detail-tabs"><button id="review-tab" class="active">What’s odd</button><button id="source-tab">The raw record</button></div>
  <section id="review-content"><div class="flag-list">${
    flags
      .filter(([bit]) => a.flags & bit)
      .map(
        ([, title, description]) =>
          `<div class="flag-item"><i></i><div><strong>${title}</strong><p>${description}</p></div></div>`,
      )
      .join('') || '<p class="empty">Nothing looks wrong with this one.</p>'
  }</div>
  <dl class="facts"><div><dt>The list says</dt><dd>${escape(a.community ? place(a.community) : 'Nothing')}</dd></div><div><dt>The map says</dt><dd>${escape(a.covered_by?.map(place).join(', ') || 'Nowhere')}</dd></div><div><dt>Distance to the line</dt><dd>${a.boundary_m == null ? 'Not known' : `${a.boundary_m < 10 ? a.boundary_m.toFixed(1) : number(Math.round(a.boundary_m))} m`}</dd></div><div><dt>Trunk width</dt><dd>${escape(a.source?.dbh_cm ?? 'Not measured')}${a.source?.dbh_cm ? ' cm' : ''}</dd></div><div><dt>Records in this spot</dt><dd>${a.duplicates}</dd></div></dl>
  <div class="nearby-control"><select id="radius" aria-label="How far to look"><option value="50">Within 50 m</option><option value="100" selected>Within 100 m</option><option value="250">2Within 50 m</option></select><button id="nearby">Show its neighbours</button></div>
  <form id="review-form"><h3>Your notes</h3><label for="status">Did you check it?</label><select id="status"><option value="open">Not yet</option><option value="checked">Yes, it’s fine</option><option value="follow_up">Someone should go back</option></select><label for="note">What did you find?</label><textarea id="note" maxlength="2000" rows="3" required placeholder="">${escape(latest?.note ?? '')}</textarea>
  <details><summary>It’s in the wrong place</summary><p class="small">Suggest a better spot, up to 100 metres away. The city’s own location is kept too.</p><div class="coordinate-inputs"><label>Longitude<input id="proposed-lon" type="number" step="any" min="-115" max="-113"></label><label>Latitude<input id="proposed-lat" type="number" step="any" min="50" max="52"></label></div><button id="place" type="button">Pick it on the map</button><button id="clear-position" type="button">Never mind</button></details><button type="submit" id="save-review" class="primary">Save</button><p class="local-only">Saved on this computer. The city never sees it.</p></form>
  <section class="history"><h3>Earlier notes</h3>${history.map((r) => `<article><div><strong>${r.status === 'checked' ? 'It’s fine' : r.status === 'follow_up' ? 'Go back' : 'Not checked'}</strong><time>${new Date(r.created_at).toLocaleString('en-CA')}</time></div><p>${escape(r.note)}</p>${r.proposed_lon == null ? '' : `<p class="small">Better spot: ${r.proposed_lon.toFixed(7)}, ${r.proposed_lat!.toFixed(7)}</p>`}</article>`).join('') || '<p class="small">None yet.</p>'}</section></section>
  <section id="source-content" hidden><p class="small">This is exactly what the city published.</p><pre>${escape(JSON.stringify(a.source, null, 2))}</pre><p class="small">Fingerprint of this record</p><code class="hash">${a.source_sha256}</code></section>`;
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
    notice('Tap the map where the tree really is.');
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
    notice(`Saved.`);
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
    $('#export-button').textContent = 'Download these';
    currentItems = data.items;
    $('#list-summary').textContent =
      `${number(data.total)} within ${radius} m${data.total > 200 ? ', showing the nearest 200' : ''}`;
    $('#more').hidden = true;
    $('#reset-nearby').hidden = false;
    renderList();
  } catch (e) {
    failed(e);
  }
}

function showAbout() {
  $('#dialog-title').textContent = 'About the data';
  $('#dialog-body').innerHTML =
    `<dl class="facts"><div><dt>Copied from the city</dt><dd>${new Date(meta.manifest.retrieved_utc).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' })}</dd></div><div><dt>Trees, stumps and shrubs</dt><dd>${number(meta.report.rows)}</dd></div><div><dt>With something odd</dt><dd>${number(meta.report.flagged)}</dd></div></dl><h3>What counts as odd</h3>${flags.map(([bit, title, desc]) => `<p><strong>${escape(title)}: ${number(meta.report.flags[String(bit)] ?? 0)}</strong><br>${desc}</p>`).join('')}<h3>Worth knowing</h3><p>The city updates its tree list and its map on different days, which explains some of the mismatches. When you zoom out, nearby trees are drawn as one dot.</p><p><a href="https://data.calgary.ca/Environment/Public-Trees/tfs4-3wwa" target="_blank" rel="noreferrer">City of Calgary Public Trees</a>, <a href="https://data.calgary.ca/stories/s/u45n-7awa/" target="_blank" rel="noreferrer">Open Government Licence – City of Calgary</a></p><p>${escape(meta.manifest.attribution)}</p>`;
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
      `${number(data.features.length)} records downloaded. The file opens in map software like QGIS.`,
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
      layers: [{ id: 'paper', type: 'background', paint: { 'background-color': '#f6f2ff' } }],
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
      customAttribution: 'City of Calgary',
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
      paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.5 },
    });
    map.addLayer({
      id: 'water-fill',
      type: 'fill',
      source: 'water',
      'source-layer': 'water',
      paint: { 'fill-color': '#a9d4ff', 'fill-opacity': 0.95 },
    });
    map.addLayer({
      id: 'water-outline',
      type: 'line',
      source: 'water',
      'source-layer': 'water',
      paint: { 'line-color': '#7fb8f0', 'line-width': 0.7 },
    });
    map.addLayer({
      id: 'road-casing',
      type: 'line',
      source: 'roads',
      'source-layer': 'roads',
      paint: {
        'line-color': '#cdbdf2',
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2, 16, 7],
      },
    });
    map.addLayer({
      id: 'road-line',
      type: 'line',
      source: 'roads',
      'source-layer': 'roads',
      paint: {
        'line-color': '#ffffff',
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 16, 4],
      },
    });
    map.addLayer({
      id: 'community-line',
      type: 'line',
      source: 'communities',
      'source-layer': 'communities',
      paint: {
        'line-color': '#5a2a9e',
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
          '#ff7a1a',
          '#2f9e44',
        ],
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 2.5, 13, 4, 16, 5.5, 19, 8],
        'circle-opacity': 0.82,
        'circle-stroke-color': '#ffffff',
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
      paint: { 'line-color': '#c2203a', 'line-width': 2, 'line-dasharray': [2, 2] },
    });
    map.addLayer({
      id: 'selected-point',
      type: 'circle',
      source: 'selection',
      filter: ['!=', ['get', 'kind'], 'delta'],
      paint: {
        'circle-radius': 10,
        'circle-color': ['case', ['==', ['get', 'kind'], 'proposed'], '#c2203a', '#b4f03a'],
        'circle-stroke-width': 3,
        'circle-stroke-color': '#1b0a38',
      },
    });
    map.on('click', (event) => {
      if (placing && selected) {
        $('#proposed-lon').value = event.lngLat.lng.toFixed(7);
        $('#proposed-lat').value = event.lngLat.lat.toFixed(7);
        placing = false;
        proposalPreview();
        notice('Got it. Press Save to keep it.');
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
      map.getZoom() < 14 ? 'Zoom in to see each tree' : 'Each dot is a tree';
  });
  map.on('error', (e) => notice(`Part of the map didn’t load: ${e.error.message}`, true));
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
    label.textContent = place(community.id);
    communityLabels.push(
      new maplibregl.Marker({ element: label, anchor: 'center' })
        .setLngLat(community.center.coordinates)
        .addTo(map),
    );
  }
}

function setWorkspaceEnabled(enabled: boolean) {
  document
    .querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>(
      '#community, #flag, #search, #search-button, #more, #reset-nearby, #export-button, #about-button, #layers-button, [data-layer]',
    )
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
      `City of Calgary, copied ${new Date(meta.manifest.retrieved_utc).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' })}`;
    $('#community').innerHTML += meta.communities
      .map((c) => `<option value="${escape(c.id)}">${escape(place(c.id))}</option>`)
      .join('');
    startMap();
  } catch (e) {
    failed(e);
    $('#list-summary').textContent = 'The database isn’t answering. Reload to try again.';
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
