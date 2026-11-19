import { UserFill, UserPortfolio, TradeStatistics, CoinPerformance } from './types';

export function calculateTradeStatistics(
  fills: UserFill[],
  portfolio?: UserPortfolio
): TradeStatistics {
  if (!fills || fills.length === 0) {
    return {
      totalFills: 0,
      closedTradesCount: 0,
      winningTrades: 0,
      losingTrades: 0,
      winRate: 0,
      totalRealizedPnl: 0,
      totalFeesPaid: 0,
      netRealizedPnl: 0,
      grossProfit: 0,
      grossLoss: 0,
      profitFactor: 0,
      averageWin: 0,
      averageLoss: 0,
      riskRewardRatio: 0,
      totalVolume: 0,
      takerCount: 0,
      makerCount: 0,
      takerRatio: 0,
      maxDrawdownPct: 0,
      maxDrawdownUsd: 0,
      coinBreakdown: [],
      longTrades: 0,
      shortTrades: 0,
    };
  }

  let totalRealizedPnl = 0;
  let totalFeesPaid = 0;
  let totalVolume = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let winningTrades = 0;
  let losingTrades = 0;
  let closedTradesCount = 0;
  let takerCount = 0;
  let makerCount = 0;
  let longTrades = 0;
  let shortTrades = 0;

  const coinStatsMap: { [coin: string]: CoinPerformance } = {};

  for (const fill of fills) {
    const px = parseFloat(fill.px) || 0;
    const sz = parseFloat(fill.sz) || 0;
    const closedPnl = parseFloat(fill.closedPnl) || 0;
    const fee = parseFloat(fill.fee) || 0;
    const notional = px * sz;

    totalVolume += notional;
    totalFeesPaid += fee;
    totalRealizedPnl += closedPnl;

    if (fill.crossed) {
      takerCount++;
    } else {
      makerCount++;
    }

    if (fill.side === 'B') {
      longTrades++;
    } else {
      shortTrades++;
    }

    // Initialize coin stat
    const coin = fill.coin;
    if (!coinStatsMap[coin]) {
      coinStatsMap[coin] = {
        coin,
        tradeCount: 0,
        totalVolume: 0,
        realizedPnl: 0,
        winCount: 0,
        lossCount: 0,
        winRate: 0,
        buyVolume: 0,
        sellVolume: 0,
      };
    }

    const cStat = coinStatsMap[coin];
    cStat.tradeCount++;
    cStat.totalVolume += notional;
    cStat.realizedPnl += closedPnl;
    if (fill.side === 'B') {
      cStat.buyVolume += notional;
    } else {
      cStat.sellVolume += notional;
    }

    // Trade closing attribution
    if (Math.abs(closedPnl) > 0.0001) {
      closedTradesCount++;
      if (closedPnl > 0) {
        winningTrades++;
        grossProfit += closedPnl;
        cStat.winCount++;
      } else {
        losingTrades++;
        grossLoss += Math.abs(closedPnl);
        cStat.lossCount++;
      }
    }
  }

  // Calculate Win Rate
  const winRate =
    closedTradesCount > 0 ? (winningTrades / closedTradesCount) * 100 : 0;

  // Profit Factor = Gross Profit / Gross Loss
  const profitFactor =
    grossLoss > 0
      ? grossProfit / grossLoss
      : grossProfit > 0
      ? 999.99
      : 0;

  // Average Win and Average Loss
  const averageWin = winningTrades > 0 ? grossProfit / winningTrades : 0;
  const averageLoss = losingTrades > 0 ? grossLoss / losingTrades : 0;
  const riskRewardRatio = averageLoss > 0 ? averageWin / averageLoss : 0;

  // Taker ratio
  const totalFillsCount = fills.length;
  const takerRatio = totalFillsCount > 0 ? (takerCount / totalFillsCount) * 100 : 0;

  // Finalize coin breakdown
  const coinBreakdown: CoinPerformance[] = Object.values(coinStatsMap).map(c => {
    const totalClosed = c.winCount + c.lossCount;
    return {
      ...c,
      winRate: totalClosed > 0 ? (c.winCount / totalClosed) * 100 : 0,
    };
  });
  // Sort coin breakdown by absolute realized PnL descending
  coinBreakdown.sort((a, b) => Math.abs(b.realizedPnl) - Math.abs(a.realizedPnl));

  // Max Drawdown calculation from portfolio equity curve
  let maxDrawdownPct = 0;
  let maxDrawdownUsd = 0;

  if (portfolio && portfolio.length > 0) {
    // Prefer allTime or perpAllTime or month
    const allTimeItem =
      portfolio.find(p => p[0] === 'allTime') ||
      portfolio.find(p => p[0] === 'perpAllTime') ||
      portfolio.find(p => p[0] === 'month') ||
      portfolio[0];

    if (allTimeItem && allTimeItem[1].accountValueHistory.length > 0) {
      let peak = 0;
      for (const [, valStr] of allTimeItem[1].accountValueHistory) {
        const val = parseFloat(valStr) || 0;
        if (val > peak) {
          peak = val;
        } else if (peak > 0) {
          const ddUsd = peak - val;
          const ddPct = (ddUsd / peak) * 100;
          if (ddPct > maxDrawdownPct) {
            maxDrawdownPct = ddPct;
          }
          if (ddUsd > maxDrawdownUsd) {
            maxDrawdownUsd = ddUsd;
          }
        }
      }
    }
  }

  return {
    totalFills: totalFillsCount,
    closedTradesCount,
    winningTrades,
    losingTrades,
    winRate: Number(winRate.toFixed(2)),
    totalRealizedPnl: Number(totalRealizedPnl.toFixed(2)),
    totalFeesPaid: Number(totalFeesPaid.toFixed(2)),
    netRealizedPnl: Number((totalRealizedPnl - totalFeesPaid).toFixed(2)),
    grossProfit: Number(grossProfit.toFixed(2)),
    grossLoss: Number(grossLoss.toFixed(2)),
    profitFactor: Number(profitFactor.toFixed(2)),
    averageWin: Number(averageWin.toFixed(2)),
    averageLoss: Number(averageLoss.toFixed(2)),
    riskRewardRatio: Number(riskRewardRatio.toFixed(2)),
    totalVolume: Number(totalVolume.toFixed(2)),
    takerCount,
    makerCount,
    takerRatio: Number(takerRatio.toFixed(2)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    maxDrawdownUsd: Number(maxDrawdownUsd.toFixed(2)),
    coinBreakdown,
    longTrades,
    shortTrades,
  };
}
