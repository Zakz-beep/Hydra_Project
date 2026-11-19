'use client';

import React from 'react';
import { AssetPosition } from '@/app/lib/hyperliquid/types';
import {
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  ShieldCheck,
  Flame,
  Activity,
} from 'lucide-react';

interface PositionsTableProps {
  positions: AssetPosition[];
  isLoading: boolean;
}

export default function PositionsTable({ positions, isLoading }: PositionsTableProps) {
  if (isLoading && positions.length === 0) {
    return (
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-8 text-center text-slate-500 text-xs animate-pulse font-mono">
        <Activity className="w-5 h-5 mx-auto mb-2 text-cyan-400 animate-spin" />
        Memuat posisi aktif dari Hyperliquid...
      </div>
    );
  }

  // Calculate position statistics & totals
  let totalLongNotional = 0;
  let totalShortNotional = 0;
  let totalUnrealizedPnl = 0;

  positions.forEach((item) => {
    const pos = item.position;
    const szi = parseFloat(pos.szi) || 0;
    const notional = parseFloat(pos.positionValue) || 0;
    const upnl = parseFloat(pos.unrealizedPnl) || 0;

    totalUnrealizedPnl += upnl;
    if (szi > 0) {
      totalLongNotional += notional;
    } else {
      totalShortNotional += notional;
    }
  });

  const totalNotional = totalLongNotional + totalShortNotional;
  const longRatio = totalNotional > 0 ? (totalLongNotional / totalNotional) * 100 : 0;
  const shortRatio = totalNotional > 0 ? (totalShortNotional / totalNotional) * 100 : 0;

  const formatUsd = (num: number, minDec = 2, maxDec = 2) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: minDec,
      maximumFractionDigits: maxDec,
    }).format(num);

  if (positions.length === 0) {
    return (
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-8 text-center space-y-2 font-mono">
        <ShieldCheck className="w-8 h-8 text-emerald-500/80 mx-auto" />
        <p className="text-sm font-semibold text-zinc-200">Sedang Tidak Memiliki Posisi Terbuka (Flat / Cash)</p>
        <p className="text-xs text-slate-500">
          Wallet ini sedang 100% cash tanpa risiko margin atau likuidasi di pasar perpetual.
        </p>
      </div>
    );
  }

  return (
    <div className="bg-[#0b0e14] border border-slate-800 rounded-lg overflow-hidden space-y-3 font-mono">
      {/* Positions Header & Summary Banner */}
      <div className="p-3 md:p-4 border-b border-slate-800/80 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame className="w-4 h-4 text-cyan-400" />
            <span className="text-xs font-bold text-zinc-100 uppercase tracking-wider">
              Posisi Perpetual yang Sedang Dibuka ({positions.length})
            </span>
          </div>

          {/* Total Unrealized PnL Chip */}
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-400 text-[11px]">Total Floating PnL:</span>
            <span
              className={`px-2 py-0.5 rounded text-xs font-bold ${
                totalUnrealizedPnl >= 0
                  ? 'bg-emerald-950/80 border border-emerald-700/60 text-emerald-400'
                  : 'bg-rose-950/80 border border-rose-700/60 text-rose-400'
              }`}
            >
              {totalUnrealizedPnl >= 0 ? '+' : ''}
              {formatUsd(totalUnrealizedPnl)}
            </span>
          </div>
        </div>

        {/* Long vs Short Exposure Ratio Bar */}
        <div className="space-y-1 text-[11px]">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-emerald-400 font-semibold flex items-center gap-1">
              <TrendingUp className="w-3 h-3" /> Long Exposure: {formatUsd(totalLongNotional)} ({longRatio.toFixed(1)}%)
            </span>
            <span className="text-rose-400 font-semibold flex items-center gap-1">
              Short Exposure: {formatUsd(totalShortNotional)} ({shortRatio.toFixed(1)}%) <TrendingDown className="w-3 h-3" />
            </span>
          </div>
          <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden flex">
            <div
              className="bg-emerald-500 h-full transition-all duration-500"
              style={{ width: `${longRatio}%` }}
              title={`Long: ${longRatio.toFixed(1)}%`}
            />
            <div
              className="bg-rose-500 h-full transition-all duration-500"
              style={{ width: `${shortRatio}%` }}
              title={`Short: ${shortRatio.toFixed(1)}%`}
            />
          </div>
        </div>
      </div>

      {/* Desktop Table View */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#10141d] text-slate-400 border-b border-slate-800 text-[11px]">
            <tr>
              <th className="py-2.5 px-3 font-semibold">Asset / Market</th>
              <th className="py-2.5 px-3 font-semibold">Side & Size</th>
              <th className="py-2.5 px-3 font-semibold">Entry Price</th>
              <th className="py-2.5 px-3 font-semibold">Liquidation & Safety</th>
              <th className="py-2.5 px-3 font-semibold">Margin & Leverage</th>
              <th className="py-2.5 px-3 font-semibold text-right">Unrealized PnL (ROE)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60 text-zinc-200">
            {positions.map((item, idx) => {
              const pos = item.position;
              const szi = parseFloat(pos.szi) || 0;
              const isLong = szi > 0;
              const entryPx = parseFloat(pos.entryPx || '0') || 0;
              const liqPx = parseFloat(pos.liquidationPx || '0') || 0;
              const upnl = parseFloat(pos.unrealizedPnl) || 0;
              const roe = (parseFloat(pos.returnOnEquity) || 0) * 100;
              const marginUsed = parseFloat(pos.marginUsed) || 0;
              const notional = parseFloat(pos.positionValue) || 0;
              const lev = pos.leverage?.value || pos.maxLeverage || 1;
              const levType = pos.leverage?.type || 'cross';

              // Liquidation Distance (%)
              let liqDistancePct: number | null = null;
              if (liqPx > 0 && entryPx > 0) {
                liqDistancePct = isLong
                  ? ((entryPx - liqPx) / entryPx) * 100
                  : ((liqPx - entryPx) / entryPx) * 100;
              }

              const isProfitable = upnl >= 0;
              const isStockPerp = pos.coin.startsWith('xyz:');

              return (
                <tr key={`${pos.coin}-${idx}`} className="hover:bg-slate-900/50 transition-colors">
                  {/* Asset */}
                  <td className="py-3 px-3">
                    <div className="flex items-center gap-2">
                      <div className="font-bold text-zinc-100 text-sm">{pos.coin}</div>
                      <span className={`text-[10px] px-1.5 py-0.2 rounded font-mono ${
                        isStockPerp ? 'bg-purple-950/80 border border-purple-700/60 text-purple-300' : 'bg-slate-800 text-slate-400'
                      }`}>
                        {isStockPerp ? 'Stock Perp' : 'Crypto Perp'}
                      </span>
                    </div>
                  </td>

                  {/* Side & Size */}
                  <td className="py-3 px-3">
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                          isLong
                            ? 'bg-emerald-950/90 border border-emerald-700/70 text-emerald-400'
                            : 'bg-rose-950/90 border border-rose-700/70 text-rose-400'
                        }`}
                      >
                        {isLong ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                        {isLong ? 'LONG' : 'SHORT'}
                      </span>
                      <span className="font-semibold text-zinc-100">
                        {Math.abs(szi).toLocaleString(undefined, { maximumFractionDigits: 4 })}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Notional: {formatUsd(notional)}
                    </div>
                  </td>

                  {/* Entry Price */}
                  <td className="py-3 px-3">
                    <div className="font-semibold text-zinc-100">
                      {formatUsd(entryPx, 2, entryPx < 1 ? 4 : 2)}
                    </div>
                  </td>

                  {/* Liquidation Price & Safety */}
                  <td className="py-3 px-3">
                    {liqPx > 0 ? (
                      <div className="space-y-1">
                        <div className="flex items-center gap-1 text-amber-400 font-semibold text-xs">
                          <AlertTriangle className="w-3 h-3 flex-shrink-0" />
                          <span>{formatUsd(liqPx, 2, liqPx < 1 ? 4 : 2)}</span>
                        </div>
                        {liqDistancePct !== null && (
                          <div className="text-[10px] text-slate-400">
                            Jarak Liq: <span className={liqDistancePct > 30 ? 'text-emerald-400' : liqDistancePct > 15 ? 'text-amber-400' : 'text-rose-400 font-bold'}>{liqDistancePct.toFixed(1)}%</span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-emerald-400 text-xs flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3" /> No Liq Risk
                      </span>
                    )}
                  </td>

                  {/* Margin & Leverage */}
                  <td className="py-3 px-3">
                    <div className="text-zinc-200 font-medium">{formatUsd(marginUsed)}</div>
                    <div className="text-[10px] text-cyan-400 font-semibold uppercase">
                      {lev}x {levType}
                    </div>
                  </td>

                  {/* Unrealized PnL & ROE */}
                  <td className="py-3 px-3 text-right">
                    <div className={`text-sm font-bold ${isProfitable ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {isProfitable ? '+' : ''}{formatUsd(upnl)}
                    </div>
                    <div className={`text-[11px] font-semibold ${isProfitable ? 'text-emerald-500' : 'text-rose-500'}`}>
                      {isProfitable ? '+' : ''}{roe.toFixed(2)}% ROE
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile Card View */}
      <div className="block md:hidden divide-y divide-slate-800/80">
        {positions.map((item, idx) => {
          const pos = item.position;
          const szi = parseFloat(pos.szi) || 0;
          const isLong = szi > 0;
          const entryPx = parseFloat(pos.entryPx || '0') || 0;
          const liqPx = parseFloat(pos.liquidationPx || '0') || 0;
          const upnl = parseFloat(pos.unrealizedPnl) || 0;
          const roe = (parseFloat(pos.returnOnEquity) || 0) * 100;
          const marginUsed = parseFloat(pos.marginUsed) || 0;
          const notional = parseFloat(pos.positionValue) || 0;
          const lev = pos.leverage?.value || pos.maxLeverage || 1;
          const isProfitable = upnl >= 0;

          return (
            <div key={`${pos.coin}-mob-${idx}`} className="p-3 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-zinc-100 text-base">{pos.coin}</span>
                  <span
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                      isLong ? 'bg-emerald-950 text-emerald-400' : 'bg-rose-950 text-rose-400'
                    }`}
                  >
                    {isLong ? 'LONG' : 'SHORT'} {Math.abs(szi)}
                  </span>
                </div>
                <div className="text-right">
                  <div className={`font-bold text-sm ${isProfitable ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {isProfitable ? '+' : ''}{formatUsd(upnl)}
                  </div>
                  <div className={`text-[10px] ${isProfitable ? 'text-emerald-500' : 'text-rose-500'}`}>
                    {roe.toFixed(2)}% ROE
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-400 bg-[#10141d] p-2 rounded border border-slate-800/60">
                <div>Entry: <span className="text-zinc-200 font-semibold">{formatUsd(entryPx)}</span></div>
                <div>Notional: <span className="text-zinc-200 font-semibold">{formatUsd(notional)}</span></div>
                <div>Margin: <span className="text-zinc-200">{formatUsd(marginUsed)} ({lev}x)</span></div>
                <div>
                  Liq: {liqPx > 0 ? <span className="text-amber-400 font-semibold">{formatUsd(liqPx)}</span> : <span className="text-emerald-400">Safe</span>}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
