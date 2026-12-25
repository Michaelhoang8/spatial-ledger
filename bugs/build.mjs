// Packs the page, the counts and the lettering into one file: node bugs/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const here = (p) => new URL(p, import.meta.url), text = (p) => readFileSync(here(p), 'utf8').replaceAll('\r\n', '\n');
const font = (n) => readFileSync(here(`fonts/${n}.woff2`)).toString('base64');

export function page() {
  const d = JSON.parse(text('data.json')), n = (x) => x.toLocaleString('en-CA'), share = (x) => String(Math.round((x / d.trees) * 100));
  const put = {
    TITLE: font('title'), TEXT: font('text500'), BOLD: font('text700'), CODE: (text('bugs.js') + text('page/page.js')).replaceAll('export ', ''), DATA: JSON.stringify(d),
    TREES: n(d.trees), CROWDED: d.crowded, PLACES: d.places.length, HALF: share(d.hits[2]), YOUNG: d.sizes[0].variety, OLD: d.sizes.at(-1).variety,
  };
  return text('page/source.html').replace(/@@([A-Z]+)@@/g, (_, k) => { if (!(k in put)) throw new Error(k); return put[k]; });
}

if (process.argv[1]?.endsWith('build.mjs')) writeFileSync(here('index.html'), page());
