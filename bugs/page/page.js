
const $ = (id) => document.getElementById(id), n = (x) => x.toLocaleString('en-CA'), pc = (x) => `${Math.round(x * 100)}%`, NS = 'http://www.w3.org/2000/svg';
const COLOURS = { PICEA: '#1fa187', POPULUS: '#ffc83a', FRAXINUS: '#ff7a1a', ULMUS: '#b4f03a', PRUNUS: '#ff5f8f', MALUS: '#7fc8ff', other: '#a58be0' };
const CAST = [
  { name: 'The Green Borer', real: 'emerald ash borer', line: 'It only wants ash. It wants all of it.', tale: 'The emerald ash borer is a shiny green beetle small enough to sit on a penny. Its young tunnel under the bark and cut off the tree’s water.', sky: '#ff7a1a', body: '#2fa84f', wing: '#7be36b', dots: 0 },
  { name: 'Elm’s Last Stand', real: 'Dutch elm disease', line: 'The beetle is small. What it carries isn’t.', tale: 'Dutch elm disease is a fungus that hitches a ride on bark beetles. It clogs an elm from the inside, and spreads through the roots to the next one.', sky: '#7be0ff', body: '#5a2b17', wing: '#a85a2e', dots: 0 },
  { name: 'Attack of the Longhorn', real: 'Asian longhorned beetle', line: 'Maple. Elm. Willow. It isn’t picky.', tale: 'The Asian longhorned beetle is black with white spots and feelers longer than its body. It can attack a dozen kinds of tree, and eight of them grow here.', sky: '#ff3d5a', body: '#17131f', wing: '#2b2438', dots: 12 },
];
const beetle = ({ sky, body, wing, dots }, k) => `<svg viewBox="0 0 340 250" aria-hidden="true"><rect width="340" height="250" fill="${sky}"/><circle cx="262" cy="62" r="40" fill="#fff6c8"/><path d="M0 250V196h26v-30h22v30h20v-50h34v50h18v-22h30v22h26v-60h26v60h24v-36h34v36h22v-18h30v18h28v54z" fill="#1b0a38"/><g transform="translate(${k === 2 ? 150 : 158} 128) rotate(${k === 1 ? -22 : 24}) scale(${k === 1 ? 0.82 : 1})" stroke-linecap="round"><g stroke="#1b0a38" stroke-width="8" fill="none"><path d="M-28-26L-74-52L-92-34M-32 6L-84 4L-100 24M-28 40L-70 62L-80 90M28-26L74-52L92-34M32 6L84 4L100 24M28 40L70 62L80 90"/>${k === 2 ? '<path d="M-10-74Q-60-120-118-86M10-74Q60-120 118-86" stroke-width="6"/><path d="M-10-74Q-60-120-118-86M10-74Q60-120 118-86" stroke="#fff" stroke-width="6" stroke-dasharray="1 17"/>' : '<path d="M-9-72Q-22-96-40-98M9-72Q22-96 40-98" stroke-width="5"/>'}</g><ellipse cx="0" cy="24" rx="37" ry="66" fill="${wing}"/><path d="M0-40V89" stroke="${body}" stroke-width="5"/><path d="M-34-22Q0-54 34-22L28-50Q0-70-28-50Z" fill="${body}"/><circle cy="-62" r="21" fill="${body}"/><circle cx="-11" cy="-68" r="7" fill="#fff"/><circle cx="11" cy="-68" r="7" fill="#fff"/><circle cx="-10" cy="-67" r="3.4" fill="#c4161c"/><circle cx="10" cy="-67" r="3.4" fill="#c4161c"/>${Array.from({ length: dots }, (_, i) => `<circle cx="${(i % 2 ? 1 : -1) * (12 + ((i * 7) % 13))}" cy="${-20 + i * 8.4}" r="${4 + (i % 3)}" fill="#fff"/>`).join('')}</g></svg>`;
CAST.forEach((c, k) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'poster'; b.innerHTML = beetle(c, k); const t = document.createElement('b'), s = document.createElement('span'); t.textContent = c.name; s.textContent = c.line; b.append(t, s); b.onclick = () => { choose(k); $('show').scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' }); }; $('cast').append(b); });

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, ctx = $('map').getContext('2d'), W = 880, H = 1200, wide = Math.max(...DATA.cells.map((c) => c[0])) + 1, high = Math.max(...DATA.cells.map((c) => c[1])) + 1, S = Math.min((W - 30) / wide, (H - 30) / high), X = (x) => (W - wide * S) / 2 + x * S, Y = (y) => H - (H - high * S) / 2 - (y + 1) * S;
let who = 0, origin = null, run = 0, started = 0, reach = 0;
const sizeOf = (k) => Math.min(S * 1.05, 1.5 + Math.sqrt(k) * 0.62), far = () => Math.max(...[[0, 0], [wide, 0], [0, high], [wide, high]].map(([x, y]) => Math.hypot(x - origin[0], y - origin[1])));
function frame(front) {
  ctx.fillStyle = '#12062a'; ctx.fillRect(0, 0, W, H); let eaten = 0;
  for (const c of DATA.cells) {
    const [x, y, all] = c, hit = c[who + 3], d = Math.hypot(x - origin[0], y - origin[1]) + Math.sin(x * 1.7 + y * 2.3) * 3.5, px = X(x) + S / 2, py = Y(y) + S / 2;
    if (d > front) { const s = sizeOf(all); ctx.fillStyle = '#7ccf3c'; ctx.fillRect(px - s / 2, py - s / 2, s, s); continue; }
    eaten += hit; const left = all - hit, s = sizeOf(left); if (left) { ctx.fillStyle = '#4f9e35'; ctx.fillRect(px - s / 2, py - s / 2, s, s); }
    if (hit) { const hot = front - d < 9, r = sizeOf(hit) * (hot ? 1.5 : 0.85); ctx.fillStyle = hot ? '#ffd21f' : '#ff3d5a'; ctx.fillRect(px - r / 2, py - r / 2, r, r); }
  }
  $('count').textContent = n(eaten); return eaten;
}
function loose() {
  cancelAnimationFrame(run); reach = far() + 6; const total = DATA.hits[who];
  const end = () => { frame(Infinity); $('count').textContent = n(total); $('lost').textContent = `trees it could attack. That’s ${pc(total / DATA.trees)} of every public tree in the city.`; };
  $('lost').textContent = 'trees attacked so far'; if (calm) return end(); started = 0;
  const step = (t) => { started ||= t; const p = (t - started) / 5200; if (p >= 1) return end(); frame(reach * p); run = requestAnimationFrame(step); }; run = requestAnimationFrame(step);
}
function choose(k) {
  who = k; const c = CAST[k]; [...$('cast').children].forEach((b, i) => b.setAttribute('aria-pressed', String(i === k))); $('who').textContent = c.name; $('tale').textContent = c.tale; origin ??= [wide * 0.5, high * 0.52];
  $('worst').replaceChildren(...DATA.places.filter((p) => p[1] >= 500).map((p) => [p[0], p[k + 2] / p[1]]).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, s]) => { const li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('span'); a.textContent = name; b.textContent = pc(s); li.append(a, b); return li; })); loose();
}
$('map').onclick = (e) => { const r = $('map').getBoundingClientRect(), edge = parseFloat(getComputedStyle($('map')).borderLeftWidth), x = ((e.clientX - r.left - edge) / (r.width - 2 * edge)) * W, y = ((e.clientY - r.top - edge) / (r.height - 2 * edge)) * H; origin = [(x - (W - wide * S) / 2) / S, high - (y - (H - high * S) / 2) / S]; loose(); };
$('again').onclick = loose;

const put = (p, tag, a = {}, t) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); if (t !== undefined) e.textContent = t; p.append(e); return e; }, small = () => innerWidth < 820;
function charts() {
  const s = small(), w = s ? 560 : 1090; { const svg = $('bars'), h = s ? 330 : 380, l = 58, base = h - 12, tall = base - 20, list = DATA.places.map((p) => favourite(p[5])).sort((a, b) => b.share - a.share), step = (w - l) / list.length, y = (v) => base - (v / 0.65) * tall; svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.replaceChildren();
    list.forEach((f, i) => put(svg, 'rect', { x: l + i * step, y: y(f.share), width: Math.max(1, step - (s ? 0.5 : 1)), height: base - y(f.share), fill: f.share > 0.2 ? '#ff7a1a' : '#b4f03a' })); put(svg, 'path', { d: `M${l} ${y(0.2)}H${w}`, stroke: '#fff', 'stroke-width': 4 }); put(svg, 'text', { x: l - 7, y: y(0.2) + 7, 'text-anchor': 'end' }, '20%'); put(svg, 'text', { x: l - 7, y: y(0.6) + 7, 'text-anchor': 'end' }, '60%'); put(svg, 'text', { x: l - 7, y: y(0.4) + 7, 'text-anchor': 'end' }, '40%'); }
  { const svg = $('ages'), row = s ? 78 : 58, l = s ? 0 : 150, key = s ? 92 : 48, h = DATA.sizes.length * row + key; svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.replaceChildren(); const shown = ['PICEA', 'POPULUS', 'FRAXINUS', 'ULMUS', 'PRUNUS', 'MALUS'];
    DATA.sizes.forEach((z, i) => { const y = i * row + (s ? 24 : 0), label = i === 5 ? 'over 60 cm' : `${z.from} to ${z.to} cm`; put(svg, 'text', { x: s ? 0 : l - 14, y: s ? y - 5 : y + 32, 'text-anchor': s ? 'start' : 'end' }, i ? label : `under ${z.to} cm`); let x = l, rest = 1; for (const [k, v] of z.top.filter((t) => shown.includes(t[0])).sort((a, b) => shown.indexOf(a[0]) - shown.indexOf(b[0]))) { const wide = v * (w - l); put(svg, 'rect', { x, y, width: wide - 2, height: 46, fill: COLOURS[k] }); if (v > (s ? 0.12 : 0.07)) put(svg, 'text', { x: x + 9, y: y + 31, style: 'fill:#1b0a38' }, pc(v)); x += wide; rest -= v; } put(svg, 'rect', { x, y, width: w - x, height: 46, fill: COLOURS.other }); if (rest > 0.07) put(svg, 'text', { x: x + 9, y: y + 31, style: 'fill:#1b0a38' }, pc(rest)); });
    let x = l, y = DATA.sizes.length * row + 26; for (const [k, name] of [['PICEA', 'Spruce'], ['POPULUS', 'Poplar'], ['FRAXINUS', 'Ash'], ['ULMUS', 'Elm'], ['PRUNUS', 'Cherry'], ['MALUS', 'Apple'], ['other', 'Everything else']]) { const long = name.length * 10.5 + 52; if (x + long > w) { x = l; y += 34; } put(svg, 'rect', { x, y: y - 17, width: 20, height: 20, fill: COLOURS[k] }); put(svg, 'text', { x: x + 28, y }, name); x += long; } }
}

let latest;
function plan() {
  const p = DATA.places[$('place').value], trees = Math.max(1, Math.min(5000, Math.round(Number($('trees').value) || 1))), got = plant(p[5], DATA.kinds, DATA.proven, trees), before = favourite(p[5]), after = favourite(got.after); latest = [p[0], got.list];
  $('list').replaceChildren(...got.list.map(([k, c]) => { const li = document.createElement('li'), b = document.createElement('b'), s = document.createElement('span'); b.textContent = c; s.textContent = NAMES[k]; li.append(b, s); return li; }));
  $('change').textContent = `${pc(before.share)} to ${pc(after.share)}`; const kind = (NAMES[DATA.kinds[before.i]] ?? 'one kind').toLowerCase(), left = got.after.reduce((a, b) => a + b, 0), need = Math.ceil(Math.max(0, before.share * p[5].reduce((a, b) => a + b, 0) / 0.2 - p[5].reduce((a, b) => a + b, 0)));
  $('why').textContent = `is how much of ${p[0]} is ${kind}, before and after. ${need > trees ? `Getting it down to a fifth by planting alone would take about ${n(need)} trees, so it's a job for years, not a weekend.` : 'That’s under a fifth, so no single bug could take more.'} There would be ${n(left)} trees in all.`;
}
DATA.places.forEach((p, i) => $('place').append(new Option(p[0], i))); $('place').value = DATA.places.findIndex((p) => p[0] === 'Highwood'); $('place').onchange = $('trees').oninput = plan;
$('save').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + csv(...latest)], { type: 'text/csv' })); a.download = 'planting-list.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
let was = small(); addEventListener('resize', () => { if (small() !== was) { was = small(); charts(); } });
choose(0); charts(); plan();
