'use client';

import React from 'react';
import { Wallet, ShieldAlert, ArrowUpRight, DollarSign, Layers } from 'lucide-react';
import { ClearinghouseState } from '@/app/lib/hyperliquid/types';

interface WalletOverviewCardsProps {
  state: ClearinghouseState | null;
  isLoading: boolean;
}

export default function WalletOverviewCards({ state, isLoading }: WalletOverviewCardsProps) {
  if (isLoading && !state) {
    return (
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-24 bg-slate-900/60 animate-pulse rounded-lg border border-slate-800/80" />
        ))}
      </div>
    );
  }

  if (!state) return null;

  const marginSummary = state.marginSummary || {
    accountValue: '0',
    totalNtlPos: '0',
    totalRawUsd: '0',
    totalMarginUsed: '0',
  };

  const accountValue = parseFloat(marginSummary.accountValue) || 0;
  const totalNtlPos = parseFloat(marginSummary.totalNtlPos) || 0;
  const totalMarginUsed = parseFloat(marginSummary.totalMarginUsed) || 0;
  const withdrawable = parseFloat(state.withdrawable) || 0;
  const positionsCount = state.assetPositions?.length || 0;

  // Margin Usage Percentage
  const marginUsagePct = accountValue > 0 ? (totalMarginUsed / accountValue) * 100 : 0;
  // Effective Leverage: Total Notional / Account Value
  const effectiveLeverage = accountValue > 0 ? totalNtlPos / accountValue : 0;

  // Status color for margin usage
  let marginRiskColor = 'text-emerald-400';
  let marginRiskBg = 'bg-emerald-500';
  let marginRiskLabel = 'Safe';
  if (marginUsagePct > 70) {
    marginRiskColor = 'text-rose-400';
    marginRiskBg = 'bg-rose-500';
    marginRiskLabel = 'High Risk';
  } else if (marginUsagePct > 40) {
    marginRiskColor = 'text-amber-400';
    marginRiskBg = 'bg-amber-500';
    marginRiskLabel = 'Moderate';
  }

  const formatUsd = (num: number) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 2,
    }).format(num);

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
      {/* Account Value */}
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3 space-y-1">
        <div className="flex items-center justify-between text-slate-400 text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            <Wallet className="w-3.5 h-3.5 text-cyan-400" />
            <span>Account Value</span>
          </span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
            {positionsCount} Active Pos
          </span>
        </div>
        <div className="text-lg md:text-xl font-bold font-mono text-zinc-100 tracking-tight">
          {formatUsd(accountValue)}
        </div>
        <div className="text-[11px] text-slate-400 font-mono flex items-center justify-between">
          <span>Raw Cash: {formatUsd(parseFloat(marginSummary.totalRawUsd) || 0)}</span>
        </div>
      </div>

      {/* Total Notional Position & Leverage */}
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3 space-y-1">
        <div className="flex items-center justify-between text-slate-400 text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            <Layers className="w-3.5 h-3.5 text-indigo-400" />
            <span>Notional Exposure</span>
          </span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-950/60 text-indigo-300 font-mono">
            {effectiveLeverage.toFixed(2)}x Lev
          </span>
        </div>
        <div className="text-lg md:text-xl font-bold font-mono text-zinc-100 tracking-tight">
          {formatUsd(totalNtlPos)}
        </div>
        <div className="text-[11px] text-slate-400 font-mono">
          Gross Leverage: {effectiveLeverage.toFixed(2)}x
        </div>
      </div>

      {/* Margin Used & Risk Bar */}
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3 space-y-1">
        <div className="flex items-center justify-between text-slate-400 text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
            <span>Margin Usage</span>
          </span>
          <span className={`text-[10px] font-semibold ${marginRiskColor}`}>
            {marginRiskLabel} ({marginUsagePct.toFixed(1)}%)
          </span>
        </div>
        <div className="text-lg md:text-xl font-bold font-mono text-zinc-100 tracking-tight">
          {formatUsd(totalMarginUsed)}
        </div>
        {/* Progress bar */}
        <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
          <div
            className={`h-full ${marginRiskBg} transition-all duration-500`}
            style={{ width: `${Math.min(100, Math.max(0, marginUsagePct))}%` }}
          />
        </div>
      </div>

      {/* Withdrawable */}
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3 space-y-1">
        <div className="flex items-center justify-between text-slate-400 text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            <DollarSign className="w-3.5 h-3.5 text-emerald-400" />
            <span>Withdrawable</span>
          </span>
          <span className="text-emerald-400 flex items-center text-[10px]">
            <ArrowUpRight className="w-3 h-3" /> Ready
          </span>
        </div>
        <div className="text-lg md:text-xl font-bold font-mono text-emerald-400 tracking-tight">
          {formatUsd(withdrawable)}
        </div>
        <div className="text-[11px] text-slate-400 font-mono">
          Available free equity
        </div>
      </div>
    </div>
  );
}
