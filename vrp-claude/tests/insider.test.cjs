const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, file);
const { filterQuery } = require('../app/lib/insider.ts');

test('ticker scope, date basis, and revision travel together', () => {
  const filters = { scope: 'ticker', ticker: 'AAPL', dateBasis: 'filed', from: '2026-09-01', to: '2026-09-26',
    codes: 'P,S', role: 'all', ownership: 'all', derivative: 'false', quality: 'all', minValue: '', sort: 'date_desc' };
  const query = new URLSearchParams(filterQuery(filters, 'abc'));
  assert.equal(query.get('ticker'), 'AAPL');
  assert.equal(query.get('dateBasis'), 'filed');
  assert.equal(query.get('revision'), 'abc');
  assert.equal(query.has('role'), false);
  assert.equal(query.get('derivative'), 'false');
  assert.equal(new URLSearchParams(filterQuery({ ...filters, scope: 'all' })).get('scope'), 'all');
});
