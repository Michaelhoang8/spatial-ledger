import { LAST, RULES, during, inGround, pick, read, result } from "./renew.js";
const $ = (id) => document.getElementById(id),
  calm = matchMedia("(prefers-reduced-motion: reduce)").matches,
  BLACK = "#17110d",
  { pipes } = read($("pipes").textContent, $("breaks").textContent);
for (const p of pipes) {
  p.path = p.line.split(";").map((s) => s.split(" ").reduce((a, v, i) => (i % 2 ? a.at(-1).push(+v) : a.push([+v]), a), []));
  const mid = p.path[0];
  p.at = mid.length === 2 ? [(mid[0][0] + mid[1][0]) / 2, (mid[0][1] + mid[1][1]) / 2] : mid[mid.length >> 1];
}
const xs = pipes.flatMap((p) => p.path.flat().map((q) => q[0])),
  ys = pipes.flatMap((p) => p.path.flat().map((q) => q[1])),
  low = (a) => a.reduce((x, y) => Math.min(x, y), Infinity),
  high = (a) => a.reduce((x, y) => Math.max(x, y), -Infinity),
  BOX = { x: low(xs) - 60, y: low(ys) - 60, w: high(xs) - low(xs) + 120, h: high(ys) - low(ys) + 120 };

function sheet(c, h) {
  const w = c.clientWidth,
    d = Math.min(2, devicePixelRatio || 1);
  c.width = w * d;
  c.height = h * d;
  c.style.height = h + "px";
  const g = c.getContext("2d");
  g.scale(d, d);
  return { g, w, h };
}

/* ---------- the map ---------- */
const NAMES = { oldest: "Oldest first", breaks: "Most breaks so far", blend: "Breaks and kind of pipe" };
let year = 2010,
  rule = "blend",
  now = 2010,
  timer = 0,
  net,
  chosen,
  base;
function choose() {
  net = inGround(pipes, year);
  const km = net.reduce((s, p) => s + p.km, 0) * ($("share").value / 100);
  chosen = pick(net, RULES[rule](net, year, D.lean), km).chosen;
  $("km").textContent = `${Math.round(km)} km (${$("share").value}%)`;
  base = null;
  now = year;
  clearInterval(timer);
  timer = 0;
  draw();
  tell();
}
function trace(g, p, k, h) {
  for (const part of p.path) part.forEach(([x, y], i) => g[i ? "lineTo" : "moveTo"]((x - BOX.x) * k, h - (y - BOX.y) * k));
}
function draw() {
  const c = $("map"),
    { g, w, h } = sheet(c, Math.round((c.clientWidth * BOX.h) / BOX.w)),
    k = w / BOX.w;
  if (!base) {
    base = document.createElement("canvas");
    base.width = c.width;
    base.height = c.height;
    const b = base.getContext("2d");
    b.scale(c.width / w, c.width / w);
    b.lineCap = b.lineJoin = "round";
    b.strokeStyle = BLACK;
    b.lineWidth = w < 500 ? 0.8 : 1.35;
    b.beginPath();
    for (const p of net) trace(b, p, k, h);
    b.stroke();
    b.strokeStyle = "#fff";
    b.lineWidth = w < 500 ? 3 : 5;
    b.beginPath();
    for (const i of chosen) trace(b, net[i], k, h);
    b.stroke();
  }
  g.drawImage(base, 0, 0, w, h);
  const mine = new Set(chosen),
    r = w < 500 ? 2.6 : 4.4;
  for (const good of [false, true])
    net.forEach((p, i) => {
      if (mine.has(i) !== good) return;
      const n = during(p, year + 1, now);
      if (!n) return;
      const x = (p.at[0] - BOX.x) * k,
        y = h - (p.at[1] - BOX.y) * k,
        s = r * Math.sqrt(n);
      g.fillStyle = BLACK;
      g.beginPath();
      g.arc(x, y, good ? s + 2.4 : s, 0, 7);
      g.fill();
      if (good) {
        g.fillStyle = "#fff";
        g.beginPath();
        g.arc(x, y, s, 0, 7);
        g.fill();
      }
    });
}
function tell() {
  const t = D.tests.find((x) => x.year === year && Math.round(x.share * 100) === +$("share").value),
    done = now >= LAST;
  let hit = 0,
    all = 0;
  net.forEach((p) => (all += during(p, year + 1, now)));
  chosen.forEach((i) => (hit += during(net[i], year + 1, now)));
  $("pct").textContent = now === year ? year : `${Math.round((100 * hit) / Math.max(1, all))}%`;
  $("what").textContent = now === year ? "Nothing has broken yet." : `of breaks prevented by ${now}: ${hit} of ${all}`;
  $("race").innerHTML = done
    ? [...Object.keys(NAMES), "best"]
        .map((k) => `<div class="${k === rule ? "on" : ""}"><span>${NAMES[k] ?? "Perfect hindsight"}</span><i style="width:${(100 * t[k]) / t.best}%"></i><output>${Math.round((100 * t[k]) / t.all)}%</output></div>`)
        .join("")
    : "";
  $("say").textContent = done ? `The same ${Math.round(t.km)} km, spent ${rule === "oldest" ? "oldest first, prevents the fewest breaks. Age alone is a poor guide" : `this way, prevents ${(t[rule] / t.oldest).toFixed(1)} times as many breaks as replacing the oldest pipes`}.` : "";
  $("play").textContent = done ? "Start again" : timer ? "Waiting…" : `Fast-forward to ${LAST}`;
  $("play").disabled = !!timer;
}
$("years").innerHTML = [2005, 2010, 2015].map((y) => `<button data-y="${y}" aria-pressed="${y === year}">${y}</button>`).join("");
$("rules").innerHTML = Object.entries(NAMES)
  .map(([k, n]) => `<button data-r="${k}" aria-pressed="${k === rule}">${n}</button>`)
  .join("");
const press = (box, b) => [...box.children].forEach((x) => x.setAttribute("aria-pressed", x === b));
$("years").onclick = (e) => e.target.dataset.y && ((year = +e.target.dataset.y), press($("years"), e.target), choose());
$("rules").onclick = (e) => e.target.dataset.r && ((rule = e.target.dataset.r), press($("rules"), e.target), choose());
$("share").oninput = choose;
$("play").onclick = () => {
  if (now >= LAST) return choose();
  const on = () => {
    now++;
    if (now >= LAST) {
      clearInterval(timer);
      timer = 0;
    }
    draw();
    tell();
  };
  if (calm) {
    now = LAST - 1;
    return on();
  }
  timer = setInterval(on, 260);
  tell();
};

/* ---------- the jets ---------- */
const KIND = { CI: "Cast iron", DI: "Ductile iron", PVC: "Plastic (PVC)" };
function jets() {
  const c = $("jets"),
    show = D.kinds.filter((k) => KIND[k.material]),
    small = c.clientWidth < 700,
    { g, w, h } = sheet(c, small ? 360 : 470),
    slot = w / show.length,
    ground = h - 96,
    top = 40,
    most = Math.max(...show.map((k) => k.rate));
  show.forEach((k, i) => {
    const x = (i + 0.5) * slot,
      r = Math.min(slot * 0.34, 34),
      H = (k.rate / most) * (ground - top - r);
    // water: a column that splays at the top, drawn in white like a burst main
    if (H > 4) {
      g.fillStyle = "#fff";
      g.beginPath();
      g.moveTo(x - r * 0.24, ground);
      g.quadraticCurveTo(x - r * 0.24, ground - H * 0.8, x - r * 0.95, ground - H);
      g.quadraticCurveTo(x - r * 0.5, ground - H - r * 0.55, x, ground - H - r * 0.2);
      g.quadraticCurveTo(x + r * 0.5, ground - H - r * 0.55, x + r * 0.95, ground - H);
      g.quadraticCurveTo(x + r * 0.24, ground - H * 0.8, x + r * 0.24, ground);
      g.fill();
    }
    g.strokeStyle = BLACK;
    g.lineWidth = k.material === "CI" && k.decade < 1950 ? r * 0.42 : r * 0.24;
    g.beginPath();
    g.arc(x, ground + r * 0.75, r * 0.78, 0, 7);
    g.stroke();
    g.fillStyle = BLACK;
    g.textAlign = "center";
    g.font = `900 ${small ? 14 : 25}px Iron`;
    g.fillText(k.rate, x, Math.max(26, ground - H - r * 0.75));
    g.font = `650 ${small ? 10 : 16}px Iron`;
    g.fillText(small ? `’${String(k.decade).slice(2)}s` : `${k.decade}s`, x, h - 30);
    if (i === 0 || show[i - 1].material !== k.material) {
      g.textAlign = "left";
      g.font = `850 ${small ? 11 : 18}px Iron`;
      g.fillText(small ? KIND[k.material].split(" ")[0] : KIND[k.material], i * slot + 4, h - 6);
      if (i) g.fillRect(i * slot - 1, 0, 2, h);
    }
  });
  c.setAttribute("aria-label", "Breaks per 100 km a year, 2006 to 2025. " + show.map((k) => `${KIND[k.material]} ${k.decade}s: ${k.rate}`).join(". "));
}

/* ---------- payback ---------- */
function pay() {
  const n = +$("worth").value,
    fresh = D.kinds.find((k) => k.material === "PVC" && k.decade === 2000).rate / 100,
    worst = worstPipes(),
    rows = [["Worst 5% of pipe", worst], ...["CI/1960", "CI/1950", "CI/1920", "DI/1970"].map((id) => D.kinds.find((k) => `${k.material}/${k.decade}` === id)).map((k) => [`${k.decade}s ${KIND[k.material].toLowerCase()}`, k.rate / 100])];
  $("wv").textContent = n;
  const years = rows.map(([name, rate]) => [name, n / (rate - fresh)]);
  $("pay").innerHTML = years.map(([name, y], i) => `<div class="${i ? "" : "on"}"><span>${name}</span><i style="width:${Math.min(100, (100 * y) / 1000)}%"></i><output>${y >= 9950 ? "10,000+" : Math.round(+y.toPrecision(2)).toLocaleString("en-CA")}</output></div>`).join("");
  $("paysay").textContent = `Years to pay back. New pipe is often planned to last about 80 to 100 years, so at this price saved repairs alone ${years[0][1] <= 100 ? "pay only for the very worst pipe. The rest needs" : "don’t cover it. Digging needs"} another reason, such as flooding, a road being rebuilt anyway, or a main too important to lose.`;
}
let rate5;
function worstPipes() {
  if (rate5) return rate5;
  // how often the pipes picked in 2010 really broke afterwards
  const g = inGround(pipes, 2010),
    c = pick(g, RULES.blend(g, 2010, D.lean), g.reduce((s, p) => s + p.km, 0) * 0.05);
  return (rate5 = result(g, c.chosen, 2010).stopped / c.km / (LAST - 2010));
}
$("worth").oninput = pay;
document.fonts.load("900 30px Iron").then(() => {
  choose();
  jets();
  pay();
});
let wide = innerWidth;
addEventListener("resize", () => {
  if (innerWidth === wide) return;
  wide = innerWidth;
  base = null;
  draw();
  jets();
});
