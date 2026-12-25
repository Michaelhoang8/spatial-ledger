// Which water mains should a city replace first? Rank them using only the past, then see what broke afterwards.
export const FIRST = 1997; // the year break records become complete

export function read(pipesCsv, breaksCsv) {
  const pipes = pipesCsv
      .trim()
      .split("\n")
      .slice(1)
      .map((row) => {
        const [id, material, installed, mm, metres, line] = row.split(",");
        return { id: +id, material, installed: +installed, mm: +mm, km: +metres / 1000, line, breaks: [] };
      }),
    by = new Map(pipes.map((p) => [p.id, p]));
  let earlier = 0;
  for (const row of breaksCsv.trim().split("\n").slice(1)) {
    const [id, date] = row.split(","),
      p = by.get(+id),
      year = +date.slice(0, 4);
    // a break older than the pipe belongs to whatever was in the ground before it
    year < p.installed ? earlier++ : p.breaks.push(year);
  }
  return { pipes, earlier };
}
export const during = (p, from, to) => p.breaks.reduce((n, y) => n + (y >= from && y <= to), 0);
export const decade = (p) => Math.floor(p.installed / 10) * 10;
const kind = (p) => `${p.material}/${decade(p)}`;

// Breaks per km for each kind of pipe. The small constants keep a kind with hardly any pipe from looking extreme.
function kinds(pipes, from, to) {
  const t = new Map();
  for (const p of pipes) {
    const k = t.get(kind(p)) ?? { breaks: 0, km: 0 };
    k.breaks += during(p, from, to);
    k.km += p.km;
    t.set(kind(p), k);
  }
  return new Map([...t].map(([k, v]) => [k, (v.breaks + 0.5) / (v.km + 5)]));
}
// Blend a pipe's own record with its kind's. A short pipe with one break is mostly judged by its kind,
// and a long pipe with many breaks mostly by itself. `lean` is how many km of "typical pipe" to mix in.
export function blend(pipes, year, lean) {
  const typical = kinds(pipes, FIRST, year);
  return pipes.map((p) => (during(p, FIRST, year) + typical.get(kind(p)) * lean) / (p.km + lean));
}
export const RULES = {
  oldest: (pipes) => pipes.map((p) => -p.installed),
  breaks: (pipes, year) => pipes.map((p) => during(p, FIRST, year)),
  blend,
};
export const inGround = (pipes, year) => pipes.filter((p) => p.installed <= year);

// Take pipes from the top of the list until the budget runs out. Ties go to the lower pipe number.
export function pick(pipes, scores, budget) {
  const order = pipes.map((p, i) => i).sort((a, b) => scores[b] - scores[a] || pipes[a].id - pipes[b].id),
    chosen = [];
  let km = 0;
  for (const i of order) {
    if (km + pipes[i].km > budget) break;
    km += pipes[i].km;
    chosen.push(i);
  }
  return { chosen, km };
}
export const LAST = 2025;
export function result(pipes, chosen, year) {
  const all = pipes.reduce((n, p) => n + during(p, year + 1, LAST), 0),
    stopped = chosen.reduce((n, i) => n + during(pipes[i], year + 1, LAST), 0);
  return { all, stopped };
}
// Settle `lean` on an older period, so the years used for scoring never influence it.
export function settle(pipes) {
  const old = inGround(pipes, 2001);
  let best = [0, Infinity];
  for (const lean of [0.02, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2, 5]) {
    const rate = blend(old, 2001, lean),
      // how surprising the next four years are under this guess (Poisson)
      miss = old.reduce((s, p, i) => {
        const want = (rate[i] / 5) * 4 * p.km;
        return s + want - during(p, 2002, 2005) * Math.log(want + 1e-12);
      }, 0);
    if (miss < best[1]) best = [lean, miss];
  }
  return best[0];
}
