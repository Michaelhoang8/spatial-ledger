import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const files = readdirSync('dist/assets');
const workers = files.filter((file) => /^maplibre-gl-worker-.+\.mjs$/.test(file));
assert.equal(workers.length, 1, 'Emit the actual MapLibre module worker');
const worker = readFileSync(`dist/assets/${workers[0]}`);
assert.equal(
  sha(worker),
  sha(readFileSync('node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs')),
);
const entry = files.find((file) => /^index-.+\.js$/.test(file));
assert(entry);
assert(
  readFileSync(`dist/assets/${entry}`, 'utf8').includes(`/assets/${workers[0]}`),
  'Entry must explicitly reference the emitted worker',
);
const fonts = files.filter((file) => /ibm-plex-.+\.woff2$/.test(file));
assert.equal(fonts.length, 4, 'Bundle all three Sans weights and Mono locally');
mkdirSync('../docs/validation', { recursive: true });
writeFileSync(
  '../docs/validation/web-build.json',
  `${JSON.stringify({ passed: true, worker: { file: workers[0], bytes: worker.length, sha256: sha(worker) }, entry, fonts: fonts.map((file) => ({ file, sha256: sha(readFileSync(`dist/assets/${file}`)) })) }, null, 2)}\n`,
);
console.log('Built module-worker and local-font contracts passed.');
