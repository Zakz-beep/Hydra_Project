'use client';

import React, { useState, useMemo } from 'react';
import { UserPortfolio, PortfolioPeriod } from '@/app/lib/hyperliquid/types';
import { TrendingUp, Activity } from 'lucide-react';

interface PortfolioEquityChartProps {
  portfolio: UserPortfolio | null;
  isLoading: boolean;
}

export default function PortfolioEquityChart({ portfolio, isLoading }: PortfolioEquityChartProps) {
  const [selectedPeriod, setSelectedPeriod] = useState<PortfolioPeriod>('allTime');
  const [chartMetric, setChartMetric] = useState<'pnl' | 'equity'>('pnl');
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const availablePeriods: PortfolioPeriod[] = useMemo(() => {
    if (!portfolio || portfolio.length === 0) return ['allTime'];
    return portfolio.map((p) => p[0]);
  }, [portfolio]);

  const activeData = useMemo(() => {
    if (!portfolio || portfolio.length === 0) return null;
    const found = portfolio.find((p) => p[0] === selectedPeriod);
    if (found) return found[1];
    return portfolio[0][1];
  }, [portfolio, selectedPeriod]);

  const seriesData = useMemo(() => {
    if (!activeData) return [];
    const source = chartMetric === 'pnl' ? activeData.pnlHistory : activeData.accountValueHistory;
    if (!source || source.length === 0) return [];

    return source.map(([t, valStr]) => ({
      time: t,
      value: parseFloat(valStr) || 0,
    }));
  }, [activeData, chartMetric]);

  // Compute SVG Coordinates
  const { pathD, areaD, minVal, maxVal, lastVal, firstVal, isUp } = useMemo(() => {
    if (seriesData.length < 2) {
      return { pathD: '', areaD: '', minVal: 0, maxVal: 0, lastVal: 0, firstVal: 0, isUp: true };
    }

    const values = seriesData.map((d) => d.value);
    const minVal = Math.min(...values);
    const maxVal = Math.max(...values);
    const firstVal = values[0];
    const lastVal = values[values.length - 1];
    const isUp = lastVal >= firstVal;

    const width = 800;
    const height = 220;
    const padding = 20;

    const range = maxVal - minVal === 0 ? 1 : maxVal - minVal;

    const points = seriesData.map((d, idx) => {
      const x = padding + (idx / (seriesData.length - 1)) * (width - 2 * padding);
      const y = height - padding - ((d.value - minVal) / range) * (height - 2 * padding);
      return { x, y };
    });

    const pathD = points.reduce((acc, pt, idx) => {
      return idx === 0 ? `M ${pt.x} ${pt.y}` : `${acc} L ${pt.x} ${pt.y}`;
    }, '');

    const firstPt = points[0];
    const lastPt = points[points.length - 1];
    const areaD = `${pathD} L ${lastPt.x} ${height - padding} L ${firstPt.x} ${height - padding} Z`;

    return { pathD, areaD, minVal, maxVal, lastVal, firstVal, isUp };
  }, [seriesData]);

  const formatUsd = (num: number) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: num > 1000 ? 0 : 2,
    }).format(num);

  const formatDate = (ts: number) => {
    const d = new Date(ts);
    return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  };

  const periodLabels: { [key in PortfolioPeriod]?: string } = {
    day: '1D',
    week: '7D',
    month: '30D',
    allTime: 'All Time',
    perpDay: 'Perp 1D',
    perpWeek: 'Perp 7D',
    perpMonth: 'Perp 30D',
    perpAllTime: 'Perp All',
  };

  if (isLoading && !portfolio) {
    return (
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-6 h-64 flex items-center justify-center text-slate-500 text-xs">
        Loading portfolio curve...
      </div>
    );
  }

  if (!portfolio || portfolio.length === 0 || seriesData.length === 0) {
    return (
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-6 text-center text-slate-500 text-xs">
        Data riwayat grafik belum tersedia untuk wallet ini.
      </div>
    );
  }

  const hoveredItem = hoverIndex !== null && seriesData[hoverIndex] ? seriesData[hoverIndex] : null;
  const displayVal = hoveredItem ? hoveredItem.value : lastVal;
  const displayTime = hoveredItem ? hoveredItem.time : seriesData[seriesData.length - 1]?.time;

  return (
    <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3 md:p-4 space-y-3">
      {/* Header with Title and Toggles */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100 uppercase tracking-wider">
            <TrendingUp className="w-4 h-4 text-cyan-400" />
            <span>Portfolio Curve</span>
          </div>
          {/* Metric toggle */}
          <div className="inline-flex rounded bg-[#10141d] p-0.5 border border-slate-800 text-[11px] font-mono">
            <button
              onClick={() => setChartMetric('pnl')}
              className={`px-2 py-0.5 rounded transition-colors ${
                chartMetric === 'pnl' ? 'bg-cyan-600 text-white font-semibold' : 'text-slate-400 hover:text-zinc-200'
              }`}
            >
              Cumulative PnL
            </button>
            <button
              onClick={() => setChartMetric('equity')}
              className={`px-2 py-0.5 rounded transition-colors ${
                chartMetric === 'equity' ? 'bg-cyan-600 text-white font-semibold' : 'text-slate-400 hover:text-zinc-200'
              }`}
            >
              Account Equity
            </button>
          </div>
        </div>

        {/* Period Selector Chips */}
        <div className="flex items-center gap-1 overflow-x-auto text-xs font-mono">
          {availablePeriods.map((p) => (
            <button
              key={p}
              onClick={() => {
                setSelectedPeriod(p);
                setHoverIndex(null);
              }}
              className={`px-2 py-0.5 rounded text-[11px] border transition-colors ${
                selectedPeriod === p
                  ? 'bg-slate-800 border-cyan-500/80 text-cyan-300 font-semibold'
                  : 'bg-transparent border-transparent text-slate-400 hover:text-zinc-200 hover:bg-slate-800/50'
              }`}
            >
              {periodLabels[p] || p}
            </button>
          ))}
        </div>
      </div>

      {/* Metric value readout */}
      <div className="flex items-baseline justify-between px-1">
        <div>
          <div className="text-xl md:text-2xl font-bold font-mono text-zinc-100">
            <span className={chartMetric === 'pnl' ? (displayVal >= 0 ? 'text-emerald-400' : 'text-rose-400') : 'text-zinc-100'}>
              {chartMetric === 'pnl' && displayVal >= 0 ? '+' : ''}
              {formatUsd(displayVal)}
            </span>
          </div>
          <div className="text-[11px] text-slate-500 font-mono">
            {displayTime ? formatDate(displayTime) : ''}
          </div>
        </div>

        <div className="text-right text-[11px] font-mono text-slate-400">
          <div>Range: {formatUsd(minVal)} — {formatUsd(maxVal)}</div>
          {activeData?.vlm && (
            <div className="text-slate-500">Volume: {formatUsd(parseFloat(activeData.vlm) || 0)}</div>
          )}
        </div>
      </div>

      {/* SVG Chart */}
      <div className="relative w-full h-52 select-none">
        <svg
          viewBox="0 0 800 220"
          className="w-full h-full overflow-visible"
          preserveAspectRatio="none"
          onMouseLeave={() => setHoverIndex(null)}
        >
          <defs>
            <linearGradient id="chartGradientGreen" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#10b981" stopOpacity="0.0" />
            </linearGradient>
            <linearGradient id="chartGradientRed" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.0" />
            </linearGradient>
            <linearGradient id="chartGradientCyan" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#06b6d4" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#06b6d4" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Grid lines */}
          <line x1="20" y1="20" x2="780" y2="20" stroke="#1e293b" strokeDasharray="3 3" />
          <line x1="20" y1="110" x2="780" y2="110" stroke="#1e293b" strokeDasharray="3 3" />
          <line x1="20" y1="200" x2="780" y2="200" stroke="#1e293b" strokeDasharray="3 3" />

          {/* Filled Area */}
          <path
            d={areaD}
            fill={chartMetric === 'equity' ? 'url(#chartGradientCyan)' : isUp ? 'url(#chartGradientGreen)' : 'url(#chartGradientRed)'}
          />

          {/* Line Path */}
          <path
            d={pathD}
            fill="none"
            stroke={chartMetric === 'equity' ? '#06b6d4' : isUp ? '#10b981' : '#f43f5e'}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Interactive invisible hover overlay slices */}
          {seriesData.map((d, idx) => {
            const width = 800;
            const sliceW = width / seriesData.length;
            const x = (idx / seriesData.length) * width;
            return (
              <rect
                key={idx}
                x={x}
                y={0}
                width={sliceW}
                height={220}
                fill="transparent"
                className="cursor-crosshair"
                onMouseEnter={() => setHoverIndex(idx)}
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
}
