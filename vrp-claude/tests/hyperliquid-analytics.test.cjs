const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

// Register ts transpiler for CommonJS node:test runner
require.extensions['.ts'] = (mod, filename) =>
  mod._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText,
    filename
  );

const { calculateTradeStatistics } = require('../app/lib/hyperliquid/tradeAnalytics.ts');
const {
  calculateCopySize,
  checkSlippage,
  isTradeAllowed,
  executePaperTrade,
  getInitialPaperAccount,
} = require('../app/lib/hyperliquid/copyTradingEngine.ts');

test('Trade Analytics: accurately computes win rate, profit factor and coin breakdown', () => {
  const mockFills = [
    {
      coin: 'BTC',
      px: '70000',
      sz: '0.1',
      side: 'B',
      time: 1700000000000,
      startPosition: '0',
      dir: 'Open Long',
      closedPnl: '0',
      fee: '1.4',
      feeToken: 'USDC',
      hash: '0x1',
      oid: 1,
      tid: 1,
      crossed: true,
    },
    {
      coin: 'BTC',
      px: '72000',
      sz: '0.1',
      side: 'A',
      time: 1700000060000,
      startPosition: '0.1',
      dir: 'Close Long',
      closedPnl: '200',
      fee: '1.44',
      feeToken: 'USDC',
      hash: '0x2',
      oid: 2,
      tid: 2,
      crossed: false,
    },
    {
      coin: 'ETH',
      px: '3500',
      sz: '2',
      side: 'A',
      time: 1700000120000,
      startPosition: '0',
      dir: 'Open Short',
      closedPnl: '0',
      fee: '1.4',
      feeToken: 'USDC',
      hash: '0x3',
      oid: 3,
      tid: 3,
      crossed: true,
    },
    {
      coin: 'ETH',
      px: '3550',
      sz: '2',
      side: 'B',
      time: 1700000180000,
      startPosition: '-2',
      dir: 'Close Short',
      closedPnl: '-100',
      fee: '1.42',
      feeToken: 'USDC',
      hash: '0x4',
      oid: 4,
      tid: 4,
      crossed: true,
    },
  ];

  const mockPortfolio = [
    [
      'allTime',
      {
        accountValueHistory: [
          [1700000000000, '10000'],
          [1700000060000, '10200'],
          [1700000180000, '10100'],
        ],
        pnlHistory: [
          [1700000000000, '0'],
          [1700000060000, '200'],
          [1700000180000, '100'],
        ],
        vlm: '21300',
      },
    ],
  ];

  const stats = calculateTradeStatistics(mockFills, mockPortfolio);

  assert.equal(stats.totalFills, 4);
  assert.equal(stats.closedTradesCount, 2);
  assert.equal(stats.winningTrades, 1);
  assert.equal(stats.losingTrades, 1);
  assert.equal(stats.winRate, 50.0);
  assert.equal(stats.grossProfit, 200);
  assert.equal(stats.grossLoss, 100);
  assert.equal(stats.profitFactor, 2.0); // 200 / 100
  assert.equal(stats.totalRealizedPnl, 100);
  assert.equal(stats.totalFeesPaid, 5.66);
  assert.equal(stats.netRealizedPnl, 94.34);
  assert.equal(stats.takerCount, 3);
  assert.equal(stats.makerCount, 1);
  assert.equal(stats.takerRatio, 75.0);

  // Coin breakdown verification
  assert.equal(stats.coinBreakdown.length, 2);
  const btc = stats.coinBreakdown.find((c) => c.coin === 'BTC');
  assert.ok(btc);
  assert.equal(btc.realizedPnl, 200);
  assert.equal(btc.winRate, 100);

  const eth = stats.coinBreakdown.find((c) => c.coin === 'ETH');
  assert.ok(eth);
  assert.equal(eth.realizedPnl, -100);
  assert.equal(eth.winRate, 0);

  // Max drawdown: peak 10200 to 10100 = 100 USD (0.98%)
  assert.ok(stats.maxDrawdownPct > 0);
  assert.equal(stats.maxDrawdownUsd, 100);
});

test('Copy Trading: calculateCopySize handles proportional, fixed, and caps', () => {
  const configFixed = {
    name: 'Fixed Copy',
    leaderAddress: '0x123',
    mode: 'paper',
    sizingType: 'fixed_usd',
    sizingValue: 150,
    maxPositionUsd: 500,
    maxSlippagePct: 0.3,
    allowedCoins: [],
    blockedCoins: [],
    directionFilter: 'all',
    isActive: true,
  };

  const leaderFill = {
    coin: 'BTC',
    px: '50000',
    sz: '1.0', // $50,000 notional
    side: 'B',
  };

  // 1. Fixed USD
  const fixedRes = calculateCopySize(configFixed, leaderFill, 10000, 500000, 50000);
  assert.equal(fixedRes.notional, 150);
  assert.equal(fixedRes.size, 0.003); // 150 / 50000

  // 2. Proportional Equity
  const configProp = {
    ...configFixed,
    sizingType: 'proportional',
    maxPositionUsd: 2000,
  };
  // User equity = 10,000, Leader equity = 500,000 -> ratio = 0.02
  // Leader notional = 50,000 -> Copy notional = 1,000
  const propRes = calculateCopySize(configProp, leaderFill, 10000, 500000, 50000);
  assert.equal(propRes.notional, 1000);
  assert.equal(propRes.size, 0.02);

  // 3. Max Position Cap enforcement
  const configCapped = {
    ...configProp,
    maxPositionUsd: 400, // Capped lower than calculated 1000
  };
  const cappedRes = calculateCopySize(configCapped, leaderFill, 10000, 500000, 50000);
  assert.equal(cappedRes.notional, 400);
  assert.equal(cappedRes.size, 0.008); // 400 / 50000
});

test('Copy Trading: checkSlippage rejects orders when price moves beyond tolerance', () => {
  // Leader px = 100, current = 100.2 (0.2% slippage) -> acceptable under 0.3%
  const ok = checkSlippage(100, 100.2, 0.3);
  assert.equal(ok.isAcceptable, true);
  assert.equal(ok.slippagePct, 0.2);

  // Leader px = 100, current = 100.5 (0.5% slippage) -> rejected under 0.3%
  const bad = checkSlippage(100, 100.5, 0.3);
  assert.equal(bad.isAcceptable, false);
  assert.equal(bad.slippagePct, 0.5);
});

test('Copy Trading: isTradeAllowed filters direction and coin whitelists/blacklists', () => {
  const configLongOnly = {
    name: 'Long Only',
    leaderAddress: '0x123',
    mode: 'paper',
    sizingType: 'fixed_usd',
    sizingValue: 100,
    maxPositionUsd: 500,
    maxSlippagePct: 0.3,
    allowedCoins: ['BTC', 'ETH'],
    blockedCoins: ['DOGE'],
    directionFilter: 'long_only',
    isActive: true,
  };

  // Buy BTC -> allowed
  assert.equal(isTradeAllowed(configLongOnly, 'BTC', 'B').allowed, true);

  // Sell BTC -> rejected (direction)
  assert.equal(isTradeAllowed(configLongOnly, 'BTC', 'A').allowed, false);

  // Buy SOL -> rejected (not in whitelist)
  assert.equal(isTradeAllowed(configLongOnly, 'SOL', 'B').allowed, false);

  // Buy DOGE -> rejected (blacklisted)
  assert.equal(isTradeAllowed(configLongOnly, 'DOGE', 'B').allowed, false);
});

test('Copy Trading: executePaperTrade simulates fill and updates virtual equity', () => {
  const config = {
    name: 'Sim Test',
    leaderAddress: '0x123',
    mode: 'paper',
    sizingType: 'fixed_usd',
    sizingValue: 200,
    maxPositionUsd: 1000,
    maxSlippagePct: 0.5,
    allowedCoins: [],
    blockedCoins: [],
    directionFilter: 'all',
    isActive: true,
  };

  const initialAccount = {
    initialBalance: 10000,
    currentBalance: 10000,
    equity: 10000,
    unrealizedPnl: 0,
    realizedPnl: 0,
    totalTrades: 0,
    positions: {},
  };

  // Buy 0.002 BTC @ 100,000 ($200 notional)
  const fillOpen = {
    coin: 'BTC',
    px: '100000',
    sz: '0.05',
    side: 'B',
    dir: 'Open Long',
    closedPnl: '0',
    fee: '0',
    feeToken: 'USDC',
    hash: '0xopen',
    oid: 101,
    tid: 101,
    time: 1700000000,
    crossed: true,
  };

  const { account: acc1, log: log1 } = executePaperTrade(
    initialAccount,
    fillOpen,
    config,
    100000,
    500000
  );

  assert.equal(log1.status, 'executed');
  assert.equal(log1.size, 0.002);
  assert.equal(acc1.totalTrades, 1);
  assert.ok(acc1.positions['BTC']);
  assert.equal(acc1.positions['BTC'].size, 0.002);

  // Close position @ 110,000 ($200 notional = 200/110000 = 0.00182 BTC closed -> 0.00182 * 10000 = $18.2 profit)
  const fillClose = {
    coin: 'BTC',
    px: '110000',
    sz: '0.05',
    side: 'A',
    dir: 'Close Long',
    closedPnl: '500',
    fee: '0',
    feeToken: 'USDC',
    hash: '0xclose',
    oid: 102,
    tid: 102,
    time: 1700001000,
    crossed: false,
  };

  const { account: acc2, log: log2 } = executePaperTrade(
    acc1,
    fillClose,
    config,
    110000,
    500000
  );

  assert.equal(log2.status, 'executed');
  assert.equal(log2.pnlUsd, 18.2); // 0.00182 * (110000 - 100000) = $18.2
  assert.equal(acc2.realizedPnl, 18.2);
  assert.equal(acc2.currentBalance, 10018.2);
  assert.equal(acc2.equity, 10018.2 + acc2.unrealizedPnl);
});
