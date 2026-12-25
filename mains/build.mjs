// Score every rule and pack the page into one file: node mains/build.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { LAST, RULES, decade, during, inGround, pick, read, result, settle } from "./renew.js";

const here = (p) => new URL(p, import.meta.url),
  file = (p) => readFileSync(here(p), "utf8"),
  to = (x, n) => +x.toFixed(n);
export const YEARS = [2005, 2010, 2015],
  SHARES = [0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.09, 0.1];

export function measure() {
  const { pipes, earlier } = read(file("pipes.csv"), file("breaks.csv")),
    lean = settle(pipes),
    tests = [],
    kinds = new Map();
  for (const year of YEARS) {
    const net = inGround(pipes, year),
      km = net.reduce((s, p) => s + p.km, 0),
      best = net.map((p) => during(p, year + 1, LAST) / (p.km + 0.001));
    for (const share of SHARES)
      tests.push({
        year,
        share,
        km: to(km * share, 1),
        ...Object.fromEntries(
          Object.entries({ ...RULES, best: () => best }).map(([k, rule]) => {
            const r = result(net, pick(net, rule(net, year, lean), km * share).chosen, year);
            return [k, r.stopped];
          }),
        ),
        all: result(net, [], year).all,
      });
  }
  for (const p of pipes) {
    const id = `${p.material}/${decade(p)}`,
      k = kinds.get(id) ?? { material: p.material, decade: decade(p), breaks: 0, kmYears: 0 };
    for (let y = 2006; y <= LAST; y++) if (y >= p.installed) k.kmYears += p.km;
    k.breaks += during(p, 2006, LAST);
    kinds.set(id, k);
  }
  return {
    pipes: pipes.length,
    km: Math.round(pipes.reduce((s, p) => s + p.km, 0)),
    breaks: pipes.reduce((s, p) => s + p.breaks.length, 0),
    earlier,
    lean,
    tests,
    kinds: [...kinds.values()]
      .filter((k) => k.kmYears >= 80)
      .map((k) => ({ material: k.material, decade: k.decade, breaks: k.breaks, km: Math.round(k.kmYears / 20), rate: to((100 * k.breaks) / k.kmYears, 1) }))
      .sort((a, b) => a.material.localeCompare(b.material) || a.decade - b.decade),
  };
}
export function page(results) {
  const code = [file("renew.js"), file("page/page.js")]
    .join("\n")
    .replace(/^import .*\n/gm, "")
    .replace(/^export /gm, "");
  return file("page/source.html")
    .replace("@@FONT@@", () => readFileSync(here("page/text.woff2")).toString("base64"))
    .replace("@@PIPES@@", () => file("pipes.csv").trim())
    .replace("@@BREAKS@@", () => file("breaks.csv").trim())
    .replace("@@DATA@@", () => JSON.stringify(results))
    .replace("@@CODE@@", () => code);
}
if (process.argv[1]?.endsWith("build.mjs")) {
  const r = measure();
  writeFileSync(here("results.json"), JSON.stringify(r) + "\n");
  writeFileSync(here("index.html"), page(r));
  console.log(r.pipes, r.km, r.breaks, r.earlier, r.lean, r.tests.filter((t) => t.share === 0.05), r.kinds.map((k) => `${k.material} ${k.decade} ${k.rate}`).join(", "));
}
