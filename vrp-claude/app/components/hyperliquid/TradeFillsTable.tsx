'use client';

import React, { useState, useMemo } from 'react';
import { UserFill } from '@/app/lib/hyperliquid/types';
import { ExternalLink, Download, Filter, Search } from 'lucide-react';

interface TradeFillsTableProps {
  fills: UserFill[];
  isLoading: boolean;
}

export default function TradeFillsTable({ fills, isLoading }: TradeFillsTableProps) {
  const [selectedCoin, setSelectedCoin] = useState<string>('ALL');
  const [selectedSide, setSelectedSide] = useState<'ALL' | 'B' | 'A'>('ALL');
  const [filterPnl, setFilterPnl] = useState<'ALL' | 'WIN' | 'LOSS'>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const uniqueCoins = useMemo(() => {
    const set = new Set<string>();
    fills.forEach((f) => set.add(f.coin));
    return ['ALL', ...Array.from(set).sort()];
  }, [fills]);

  const filteredFills = useMemo(() => {
    return fills.filter((f) => {
      if (selectedCoin !== 'ALL' && f.coin !== selectedCoin) return false;
      if (selectedSide !== 'ALL' && f.side !== selectedSide) return false;

      const closedPnl = parseFloat(f.closedPnl) || 0;
      if (filterPnl === 'WIN' && closedPnl <= 0) return false;
      if (filterPnl === 'LOSS' && closedPnl >= 0) return false;

      if (searchTerm) {
        const q = searchTerm.toLowerCase();
        const matchesCoin = f.coin.toLowerCase().includes(q);
        const matchesDir = f.dir.toLowerCase().includes(q);
        const matchesHash = f.hash?.toLowerCase().includes(q);
        if (!matchesCoin && !matchesDir && !matchesHash) return false;
      }

      return true;
    });
  }, [fills, selectedCoin, selectedSide, filterPnl, searchTerm]);

  const totalPages = Math.max(1, Math.ceil(filteredFills.length / pageSize));
  const paginatedFills = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredFills.slice(start, start + pageSize);
  }, [filteredFills, page, pageSize]);

  const exportCsv = () => {
    const headers = ['Time', 'Coin', 'Side', 'Direction', 'Price', 'Size', 'Notional', 'ClosedPnL', 'Fee', 'FeeToken', 'Hash'];
    const rows = filteredFills.map((f) => {
      const px = parseFloat(f.px) || 0;
      const sz = parseFloat(f.sz) || 0;
      return [
        new Date(f.time).toISOString(),
        f.coin,
        f.side === 'B' ? 'BUY' : 'SELL',
        `"${f.dir}"`,
        px,
        sz,
        (px * sz).toFixed(2),
        f.closedPnl,
        f.fee,
        f.feeToken,
        f.hash,
      ].join(',');
    });

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `hyperliquid_trades_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const formatUsd = (num: number, minDec = 2, maxDec = 2) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: minDec,
      maximumFractionDigits: maxDec,
    }).format(num);

  const formatDate = (ts: number) => {
    const d = new Date(ts);
    return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
  };

  return (
    <div className="bg-[#0b0e14] border border-slate-800 rounded-lg overflow-hidden space-y-3">
      {/* Header and Filter Controls */}
      <div className="p-3 border-b border-slate-800/80 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-zinc-100 uppercase tracking-wider">
              Trade History Fills
            </span>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-mono">
              {filteredFills.length} of {fills.length}
            </span>
          </div>

          <button
            onClick={exportCsv}
            disabled={filteredFills.length === 0}
            className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded text-xs font-mono transition-colors flex items-center gap-1.5 disabled:opacity-50"
            title="Download CSV"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>

        {/* Filter bar */}
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
          {/* Coin select */}
          <div className="flex items-center gap-1 bg-[#12161f] border border-slate-700/80 rounded px-2 py-1">
            <Filter className="w-3 h-3 text-slate-400" />
            <select
              value={selectedCoin}
              onChange={(e) => {
                setSelectedCoin(e.target.value);
                setPage(1);
              }}
              className="bg-transparent text-zinc-200 focus:outline-none cursor-pointer"
            >
              {uniqueCoins.map((c) => (
                <option key={c} value={c} className="bg-[#12161f] text-zinc-100">
                  {c === 'ALL' ? 'All Coins' : c}
                </option>
              ))}
            </select>
          </div>

          {/* Side select */}
          <div className="flex items-center gap-1 bg-[#12161f] border border-slate-700/80 rounded px-2 py-1">
            <select
              value={selectedSide}
              onChange={(e) => {
                setSelectedSide(e.target.value as any);
                setPage(1);
              }}
              className="bg-transparent text-zinc-200 focus:outline-none cursor-pointer"
            >
              <option value="ALL" className="bg-[#12161f]">All Sides</option>
              <option value="B" className="bg-[#12161f]">Buy (Long)</option>
              <option value="A" className="bg-[#12161f]">Sell (Short)</option>
            </select>
          </div>

          {/* PnL Filter */}
          <div className="flex items-center gap-1 bg-[#12161f] border border-slate-700/80 rounded px-2 py-1">
            <select
              value={filterPnl}
              onChange={(e) => {
                setFilterPnl(e.target.value as any);
                setPage(1);
              }}
              className="bg-transparent text-zinc-200 focus:outline-none cursor-pointer"
            >
              <option value="ALL" className="bg-[#12161f]">All Results</option>
              <option value="WIN" className="bg-[#12161f]">Winning Trades (&gt; 0)</option>
              <option value="LOSS" className="bg-[#12161f]">Losing Trades (&lt; 0)</option>
            </select>
          </div>

          {/* Search box */}
          <div className="relative flex-1 min-w-[140px]">
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPage(1);
              }}
              placeholder="Search coin, dir, hash..."
              className="w-full bg-[#12161f] border border-slate-700/80 rounded px-2.5 py-1 text-xs text-zinc-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500"
            />
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs font-mono">
          <thead className="bg-[#10141d] text-slate-400 border-b border-slate-800 text-[11px]">
            <tr>
              <th className="py-2.5 px-3 font-medium">Time</th>
              <th className="py-2.5 px-3 font-medium">Coin</th>
              <th className="py-2.5 px-3 font-medium">Action</th>
              <th className="py-2.5 px-3 font-medium">Price</th>
              <th className="py-2.5 px-3 font-medium">Size (Notional)</th>
              <th className="py-2.5 px-3 font-medium">Fee</th>
              <th className="py-2.5 px-3 font-medium text-right">Closed PnL</th>
              <th className="py-2.5 px-3 font-medium text-center">Tx</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60 text-zinc-200">
            {paginatedFills.map((f, idx) => {
              const px = parseFloat(f.px) || 0;
              const sz = parseFloat(f.sz) || 0;
              const notional = px * sz;
              const closedPnl = parseFloat(f.closedPnl) || 0;
              const isProfit = closedPnl > 0;
              const hasPnl = Math.abs(closedPnl) > 0.0001;
              const isBuy = f.side === 'B';

              return (
                <tr key={`${f.tid}-${idx}`} className="hover:bg-slate-900/50 transition-colors">
                  <td className="py-2.5 px-3 text-slate-400 text-[11px] whitespace-nowrap">
                    {formatDate(f.time)}
                  </td>
                  <td className="py-2.5 px-3 font-bold text-zinc-100">
                    {f.coin}
                  </td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                        isBuy
                          ? 'bg-emerald-950/70 border border-emerald-800/60 text-emerald-400'
                          : 'bg-rose-950/70 border border-rose-800/60 text-rose-400'
                      }`}
                    >
                      {f.dir || (isBuy ? 'Buy' : 'Sell')}
                    </span>
                  </td>
                  <td className="py-2.5 px-3">
                    {formatUsd(px, 2, px < 1 ? 4 : 2)}
                  </td>
                  <td className="py-2.5 px-3">
                    <div>{sz.toLocaleString(undefined, { maximumFractionDigits: 4 })}</div>
                    <div className="text-[10px] text-slate-500">{formatUsd(notional)}</div>
                  </td>
                  <td className="py-2.5 px-3 text-slate-400 text-[11px]">
                    {formatUsd(parseFloat(f.fee) || 0, 2, 4)}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    {hasPnl ? (
                      <span className={`font-bold ${isProfit ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {isProfit ? '+' : ''}{formatUsd(closedPnl)}
                      </span>
                    ) : (
                      <span className="text-slate-600">—</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    {f.hash ? (
                      <a
                        href={`https://app.hyperliquid.xyz/explorer/tx/${f.hash}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center text-slate-500 hover:text-cyan-400 transition-colors"
                        title="View on Hyperliquid Explorer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    ) : (
                      <span className="text-slate-600">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      {totalPages > 1 && (
        <div className="p-3 border-t border-slate-800/80 flex items-center justify-between text-xs font-mono">
          <div className="text-slate-400">
            Halaman {page} dari {totalPages} ({filteredFills.length} items)
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page === 1}
              className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded disabled:opacity-40"
            >
              Prev
            </button>
            <button
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page === totalPages}
              className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
