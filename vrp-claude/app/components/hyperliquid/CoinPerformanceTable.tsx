'use client';

import React from 'react';
import { CoinPerformance } from '@/app/lib/hyperliquid/types';
import { Coins } from 'lucide-react';

interface CoinPerformanceTableProps {
  coins: CoinPerformance[];
}

export default function CoinPerformanceTable({ coins }: CoinPerformanceTableProps) {
  if (!coins || coins.length === 0) return null;

  const formatUsd = (num: number) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: Math.abs(num) > 1000 ? 0 : 2,
    }).format(num);

  return (
    <div className="bg-[#0b0e14] border border-slate-800 rounded-lg overflow-hidden space-y-2">
      <div className="p-3 border-b border-slate-800/80 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Coins className="w-4 h-4 text-cyan-400" />
          <span className="text-xs font-semibold text-zinc-100 uppercase tracking-wider">
            Performance Breakdown by Asset ({coins.length} Coins)
          </span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs font-mono">
          <thead className="bg-[#10141d] text-slate-400 border-b border-slate-800 text-[11px]">
            <tr>
              <th className="py-2.5 px-3 font-medium">Coin</th>
              <th className="py-2.5 px-3 font-medium">Trades</th>
              <th className="py-2.5 px-3 font-medium">Win Rate</th>
              <th className="py-2.5 px-3 font-medium">Total Volume</th>
              <th className="py-2.5 px-3 font-medium text-right">Realized PnL</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60 text-zinc-200">
            {coins.slice(0, 15).map((c) => {
              const isProfit = c.realizedPnl >= 0;
              return (
                <tr key={c.coin} className="hover:bg-slate-900/50 transition-colors">
                  <td className="py-2.5 px-3 font-bold text-zinc-100">
                    {c.coin}
                  </td>
                  <td className="py-2.5 px-3 text-slate-400">
                    {c.tradeCount} fills ({c.winCount}W / {c.lossCount}L)
                  </td>
                  <td className="py-2.5 px-3">
                    <span className={c.winRate >= 50 ? 'text-emerald-400 font-semibold' : 'text-slate-400'}>
                      {c.winRate > 0 ? `${c.winRate.toFixed(1)}%` : '—'}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-slate-300">
                    {formatUsd(c.totalVolume)}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <span className={`font-bold ${isProfit ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {isProfit ? '+' : ''}{formatUsd(c.realizedPnl)}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
