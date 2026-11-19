const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (mod, filename) =>
  mod._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText,
    filename
  );

const {
  fetchClearinghouseState,
  fetchUserFills,
  fetchUserPortfolio,
} = require('../app/lib/hyperliquid/hyperliquidClient.ts');
const { calculateTradeStatistics } = require('../app/lib/hyperliquid/tradeAnalytics.ts');

const WALLET_ALPHA = '0xd09dfae7d956e672f669f83163d89c334aa50044';
const WALLET_HF = '0x3ed46593ed1fd21f1ca11dd45541d51076957039';
const WALLET_SMART = '0x5db22b067c3ec6a8435ec37555abeab44cd58a21';

test('Live Hyperliquid API: verifies user 3 target wallets and analytics', async () => {
  // Test Whale Alpha
  const [chs, port, fills] = await Promise.all([
    fetchClearinghouseState(WALLET_ALPHA),
    fetchUserPortfolio(WALLET_ALPHA),
    fetchUserFills(WALLET_ALPHA),
  ]);

  assert.ok(chs.marginSummary);
  const accountValue = parseFloat(chs.marginSummary.accountValue);
  assert.ok(accountValue > 100000, `Expected >$100k, got ${accountValue}`);
  assert.ok(chs.assetPositions.length > 0, 'Expected active positions');
  assert.ok(fills.length > 100, `Expected >100 fills, got ${fills.length}`);

  const stats = calculateTradeStatistics(fills, port);
  assert.ok(stats.totalVolume > 1000000, `Expected >$1M volume, got ${stats.totalVolume}`);
  assert.ok(stats.totalFills > 100);
  assert.ok(stats.coinBreakdown.length > 0);

  // Test Whale HF
  const chsHf = await fetchClearinghouseState(WALLET_HF);
  assert.ok(parseFloat(chsHf.marginSummary.accountValue) > 50000);

  // Test Smart Trader
  const chsSmart = await fetchClearinghouseState(WALLET_SMART);
  assert.ok(parseFloat(chsSmart.marginSummary.accountValue) > 10000);
});
