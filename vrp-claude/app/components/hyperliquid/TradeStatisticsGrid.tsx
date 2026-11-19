'use client';

import React from 'react';
import { TradeStatistics } from '@/app/lib/hyperliquid/types';
import { Target, Award, ArrowDownRight, Scale, BarChart3, Receipt, Gauge, Crosshair } from 'lucide-react';

interface TradeStatisticsGridProps {
  stats: TradeStatistics | null;
  isLoading: boolean;
}

export default function TradeStatisticsGrid({ stats, isLoading }: TradeStatisticsGridProps) {
  if (isLoading && !stats) {
    return (
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
        {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
          <div key={i} className="h-20 bg-slate-900/60 animate-pulse rounded-lg border border-slate-800/80" />
        ))}
      </div>
    );
  }

  if (!stats) return null;

  const formatUsd = (num: number) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: Math.abs(num) > 1000 ? 0 : 2,
    }).format(num);

  const isNetProfit = stats.netRealizedPnl >= 0;

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
      {/* 1. Win Rate */}
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3 space-y-1">
        <div className="flex items-center justify-between text-slate-400 text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            <Target className="w-3.5 h-3.5 text-cyan-400" />
            <span>Win Rate</span>
          </span>
          <span className="text-[10px] text-slate-500 font-mono">
            {stats.winningTrades}W / {stats.losingTrades}L
          </span>
        </div>
        <div className="text-lg md:text-xl font-bold font-mono text-zinc-100">
          <span className={stats.winRate >= 50 ? 'text-emerald-400' : 'text-amber-400'}>
            {stats.winRate.toFixed(1)}%
          </span>
        </div>
        <div className="text-[10px] text-slate-500 font-mono">
          Dari {stats.closedTradesCount} trade yang ditutup
        </div>
      </div>

      {/* 2. Profit Factor */}
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3 space-y-1">
        <div className="flex items-center justify-between text-slate-400 text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            <Award className="w-3.5 h-3.5 text-amber-400" />
            <span>Profit Factor</span>
          </span>
          <span className="text-[10px] text-slate-500 font-mono">
            Gains / Losses
          </span>
        </div>
        <div className="text-lg md:text-xl font-bold font-mono text-zinc-100">
          <span className={stats.profitFactor >= 1.5 ? 'text-emerald-400' : stats.profitFactor >= 1.0 ? 'text-cyan-400' : 'text-rose-400'}>
            {stats.profitFactor.toFixed(2)}x
          </span>
        </div>
        <div className="text-[10px] text-slate-500 font-mono">
          Win: {formatUsd(stats.grossProfit)} | Loss: {formatUsd(stats.grossLoss)}
        </div>
      </div>

      {/* 3. Net Realized PnL */}
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3 space-y-1">
        <div className="flex items-center justify-between text-slate-400 text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            <Scale className="w-3.5 h-3.5 text-emerald-400" />
            <span>Net Realized PnL</span>
          </span>
          <span className="text-[10px] text-slate-500 font-mono">
            Fee Deducted
          </span>
        </div>
        <div className={`text-lg md:text-xl font-bold font-mono ${isNetProfit ? 'text-emerald-400' : 'text-rose-400'}`}>
          {isNetProfit ? '+' : ''}{formatUsd(stats.netRealizedPnl)}
        </div>
        <div className="text-[10px] text-slate-500 font-mono">
          Gross: {formatUsd(stats.totalRealizedPnl)}
        </div>
      </div>

      {/* 4. Risk / Reward Ratio */}
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3 space-y-1">
        <div className="flex items-center justify-between text-slate-400 text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            <Crosshair className="w-3.5 h-3.5 text-purple-400" />
            <span>Avg Win / Avg Loss</span>
          </span>
          <span className="text-[10px] text-slate-500 font-mono">
            R:R
          </span>
        </div>
        <div className="text-lg md:text-xl font-bold font-mono text-zinc-100">
          {stats.riskRewardRatio.toFixed(2)} : 1
        </div>
        <div className="text-[10px] text-slate-500 font-mono">
          Avg Win: {formatUsd(stats.averageWin)} | Loss: {formatUsd(stats.averageLoss)}
        </div>
      </div>

      {/* 5. Max Drawdown */}
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3 space-y-1">
        <div className="flex items-center justify-between text-slate-400 text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            <ArrowDownRight className="w-3.5 h-3.5 text-rose-400" />
            <span>Max Drawdown</span>
          </span>
          <span className="text-[10px] text-rose-400 font-mono font-semibold">
            -{stats.maxDrawdownPct.toFixed(1)}%
          </span>
        </div>
        <div className="text-lg md:text-xl font-bold font-mono text-rose-400">
          -{formatUsd(stats.maxDrawdownUsd)}
        </div>
        <div className="text-[10px] text-slate-500 font-mono">
          Puncak ke lembah ekuitas
        </div>
      </div>

      {/* 6. Total Trading Volume */}
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3 space-y-1">
        <div className="flex items-center justify-between text-slate-400 text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            <BarChart3 className="w-3.5 h-3.5 text-cyan-400" />
            <span>Total Volume</span>
          </span>
          <span className="text-[10px] text-slate-500 font-mono">
            {stats.totalFills} fills
          </span>
        </div>
        <div className="text-lg md:text-xl font-bold font-mono text-zinc-100">
          {formatUsd(stats.totalVolume)}
        </div>
        <div className="text-[10px] text-slate-500 font-mono">
          Long: {stats.longTrades} | Short: {stats.shortTrades}
        </div>
      </div>

      {/* 7. Total Fees */}
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3 space-y-1">
        <div className="flex items-center justify-between text-slate-400 text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            <Receipt className="w-3.5 h-3.5 text-slate-400" />
            <span>Total Fees</span>
          </span>
          <span className="text-[10px] text-slate-500 font-mono">
            Paid
          </span>
        </div>
        <div className="text-lg md:text-xl font-bold font-mono text-zinc-300">
          {formatUsd(stats.totalFeesPaid)}
        </div>
        <div className="text-[10px] text-slate-500 font-mono">
          Biaya transaksi Hyperliquid L1
        </div>
      </div>

      {/* 8. Maker vs Taker Ratio */}
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3 space-y-1">
        <div className="flex items-center justify-between text-slate-400 text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            <Gauge className="w-3.5 h-3.5 text-indigo-400" />
            <span>Taker Ratio</span>
          </span>
          <span className="text-[10px] text-indigo-400 font-mono">
            {stats.takerRatio.toFixed(1)}%
          </span>
        </div>
        <div className="text-lg md:text-xl font-bold font-mono text-zinc-100">
          {stats.takerCount} Taker / {stats.makerCount} Maker
        </div>
        <div className="text-[10px] text-slate-500 font-mono">
          {stats.takerRatio > 50 ? 'Agresif (Market Orders)' : 'Pasif (Limit Orders)'}
        </div>
      </div>
    </div>
  );
}
