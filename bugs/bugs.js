// What each pest could take, and what to plant so the next one takes less.
export const NAMES = { PICEA: 'Spruce', POPULUS: 'Poplar and aspen', FRAXINUS: 'Ash', ULMUS: 'Elm', PRUNUS: 'Cherry and plum', MALUS: 'Apple and crabapple', PINUS: 'Pine', QUERCUS: 'Oak', ACER: 'Maple', LARIX: 'Larch', CRATAEGUS: 'Hawthorn', SYRINGA: 'Lilac', SORBUS: 'Mountain ash', BETULA: 'Birch', TILIA: 'Linden', SALIX: 'Willow', PYRUS: 'Pear', AESCULUS: 'Buckeye', ELAEAGNUS: 'Russian olive', GLEDITSIA: 'Honey locust' };
const sum = (a) => a.reduce((x, y) => x + y, 0);

/** The most common kind and its share. */
export function favourite(counts) { const most = Math.max(...counts), i = counts.indexOf(most); return { i, share: most / sum(counts) }; }

/** Adds trees one at a time, always the kind with the fewest so far, from the kinds known to grow big here. */
export function plant(counts, kinds, proven, trees) {
  const now = [...counts], added = Array(counts.length).fill(0), from = proven.map((k) => kinds.indexOf(k));
  for (let n = 0; n < trees; n++) { let pick = from[0]; for (const i of from) if (now[i] < now[pick]) pick = i; now[pick]++; added[pick]++; }
  return { after: now, list: added.map((n, i) => [kinds[i], n]).filter(([, n]) => n).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])) };
}

/** Out of the trees in one place, the most that losing any single kind would take. */
export const worst = (counts) => favourite(counts).share;

export const csv = (place, list) => ['neighbourhood,plant,how many', ...list.map(([k, n]) => `"${place.replaceAll('"', '""')}",${NAMES[k]},${n}`)].join('\r\n');
