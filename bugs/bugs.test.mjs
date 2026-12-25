import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { csv, favourite, NAMES, plant } from './bugs.js';
import { page } from './build.mjs';

const text = (p) => readFileSync(new URL(p, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const data = JSON.parse(text('data.json')), sum = (a) => a.reduce((x, y) => x + y, 0);

test('the favourite is the most common kind', () => assert.deepEqual(favourite([1, 6, 3]), { i: 1, share: 0.6 }));

test('planting fills the rarest kinds first and never adds to a common one', () => {
  const got = plant([50, 0, 4, 9], ['ULMUS', 'QUERCUS', 'ACER', 'TILIA'], ['ULMUS', 'QUERCUS', 'ACER'], 10);
  assert.deepEqual(got.after, [50, 7, 7, 9]); assert.deepEqual(got.list, [['QUERCUS', 7], ['ACER', 3]]);
});

test('planting never makes the biggest share bigger', () => {
  for (const p of data.places) { const got = plant(p[5], data.kinds, data.proven, 300); assert.equal(sum(got.after), sum(p[5]) + 300); assert.ok(favourite(got.after).share < favourite(p[5]).share, p[0]); }
});

test('the counts agree with each other', () => {
  const cells = data.cells.reduce((a, c) => a.map((v, i) => v + c[i + 2]), [0, 0, 0, 0]);
  assert.deepEqual(cells, [data.trees, ...data.hits]);
  assert.equal(data.places.filter((p) => favourite(p[5]).share > 0.2).length, data.crowded);
  for (const p of data.places) { assert.ok(p[2] + p[3] <= p[4] + 5 && p[4] <= p[1], p[0]); assert.ok(p[2] <= p[5][data.kinds.indexOf('FRAXINUS')]); }
  for (let i = 1; i < data.sizes.length; i++) assert.ok(data.sizes[i].variety < data.sizes[i - 1].variety);
  for (const k of data.proven) assert.ok(NAMES[k], k);
});

test('the list opens in a spreadsheet', () => assert.equal(csv('Albert Park/Radisson Heights', [['QUERCUS', 4]]), 'neighbourhood,plant,how many\r\n"Albert Park/Radisson Heights",Oak,4'));

test('the committed page is current', () => assert.equal(text('index.html'), page()));
