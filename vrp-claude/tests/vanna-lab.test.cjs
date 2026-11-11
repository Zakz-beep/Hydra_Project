const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(require('node:fs').readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, filename);
const { streamQuoteIv } = require('../app/lib/vannaLab.ts');

const now = Date.parse('2026-09-25T14:00:00Z');
const price = 0.7346485448225408; // SciPy BSM put: S=K=100, T=0.5/365, r=5.25%, IV=50%.
const quote = { bid: price * .99, ask: price * 1.01, timestamp: '2026-09-25T13:59:30Z' };

test('stream quote inversion matches the backend BSM IV', () => {
  const iv = streamQuoteIv(quote, 100, '2026-09-25T13:59:31Z', 100, 0, .0525, 'put', now);
  assert.ok(iv !== null && Math.abs(iv - .5) < .001);
});

test('stale, misaligned, wide and impossible quotes do not publish IV', () => {
  assert.equal(streamQuoteIv({ ...quote, timestamp: '2026-09-25T13:50:00Z' }, 100, '2026-09-25T13:59:31Z', 100, 0, .0525, 'put', now), null);
  assert.equal(streamQuoteIv(quote, 100, '2026-09-25T13:50:00Z', 100, 0, .0525, 'put', now), null);
  assert.equal(streamQuoteIv({ ...quote, bid: .1, ask: 2 }, 100, '2026-09-25T13:59:31Z', 100, 0, .0525, 'put', now), null);
  assert.equal(streamQuoteIv({ ...quote, bid: 100, ask: 101 }, 100, '2026-09-25T13:59:31Z', 100, 0, .0525, 'put', now), null);
});
