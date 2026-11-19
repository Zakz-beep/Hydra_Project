'use client';

import React, { useState, useEffect } from 'react';
import { TrackedWallet, AssetPosition } from '@/app/lib/hyperliquid/types';
import {
  Bookmark,
  Trash2,
  ArrowUpRight,
  PlusCircle,
  TrendingUp,
  TrendingDown,
  Layers,
  Database,
  ExternalLink,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import { fetchClearinghouseState, isValidEvmAddress } from '@/app/lib/hyperliquid/hyperliquidClient';

interface WatchlistTabProps {
  wallets: TrackedWallet[];
  currentAddress: string;
  onSelectWallet: (address: string) => void;
  onDeleteWallet: (address: string) => void;
  onAddWallet: (wallet: { address: string; label: string; notes?: string; isFavorite?: boolean }) => Promise<void>;
}

interface WalletLivePreview {
  accountValue: number;
  totalNotional: number;
  positions: AssetPosition[];
  totalUpnl: number;
  isLoading: boolean;
}

export default function WatchlistTab({
  wallets,
  currentAddress,
  onSelectWallet,
  onDeleteWallet,
  onAddWallet,
}: WatchlistTabProps) {
  const [livePreviews, setLivePreviews] = useState<{ [addr: string]: WalletLivePreview }>({});
  const [isRefreshing, setIsRefreshing] = useState(false);

  // New wallet inline form
  const [newAddr, setNewAddr] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [formError, setFormError] = useState('');

  // Fetch live positions preview for all saved wallets
  const fetchAllPreviews = async () => {
    setIsRefreshing(true);
    const updated: { [addr: string]: WalletLivePreview } = {};

    await Promise.all(
      wallets.map(async (w) => {
        try {
          const chs = await fetchClearinghouseState(w.address);
          const margin = chs.marginSummary || { accountValue: '0', totalNtlPos: '0' };
          const positions = chs.assetPositions || [];

          let totalUpnl = 0;
          positions.forEach((p) => {
            totalUpnl += parseFloat(p.position.unrealizedPnl) || 0;
          });

          updated[w.address.toLowerCase()] = {
            accountValue: parseFloat(margin.accountValue) || 0,
            totalNotional: parseFloat(margin.totalNtlPos) || 0,
            positions,
            totalUpnl,
            isLoading: false,
          };
        } catch {
          updated[w.address.toLowerCase()] = {
            accountValue: 0,
            totalNotional: 0,
            positions: [],
            totalUpnl: 0,
            isLoading: false,
          };
        }
      })
    );

    setLivePreviews(updated);
    setIsRefreshing(false);
  };

  useEffect(() => {
    if (wallets.length > 0) {
      fetchAllPreviews();
    }
  }, [wallets]);

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newAddr.trim();
    if (!isValidEvmAddress(trimmed)) {
      setFormError('Alamat wallet harus format EVM yang valid (0x...)');
      return;
    }
    const label = newLabel.trim() || 'Tracked Wallet';

    setIsAdding(true);
    setFormError('');
    try {
      await onAddWallet({
        address: trimmed.toLowerCase(),
        label,
        notes: newNotes.trim(),
        isFavorite: true,
      });
      setNewAddr('');
      setNewLabel('');
      setNewNotes('');
    } catch (err: any) {
      setFormError(err.message || 'Gagal menyimpan wallet');
    } finally {
      setIsAdding(false);
    }
  };

  const formatUsd = (num: number) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: Math.abs(num) > 1000 ? 0 : 2,
    }).format(num);

  return (
    <div className="space-y-4 font-mono">
      {/* Top Card: Tambah Wallet Baru ke Neon DB */}
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3 md:p-4 space-y-3">
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
          <div className="flex items-center gap-2">
            <PlusCircle className="w-4 h-4 text-emerald-400" />
            <span className="text-xs font-bold text-zinc-100 uppercase tracking-wider">
              Tambah Wallet Baru (Simpan ke Neon DB)
            </span>
          </div>
          <span className="text-[11px] text-slate-500 flex items-center gap-1">
            <Database className="w-3 h-3 text-cyan-400" /> Real-time Postgres
          </span>
        </div>

        {formError && (
          <div className="p-2 bg-rose-950/50 border border-rose-800 rounded text-xs text-rose-300">
            ⚠️ {formError}
          </div>
        )}

        <form onSubmit={handleAddSubmit} className="grid grid-cols-1 md:grid-cols-4 gap-2 text-xs">
          <div className="md:col-span-2">
            <input
              type="text"
              value={newAddr}
              onChange={(e) => setNewAddr(e.target.value)}
              placeholder="Alamat wallet (0x...)"
              className="w-full bg-[#12161f] border border-slate-700/80 rounded px-3 py-2 text-zinc-100 focus:outline-none focus:border-cyan-500"
              required
            />
          </div>
          <div>
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Label (contoh: Whale BTC)"
              className="w-full bg-[#12161f] border border-slate-700/80 rounded px-3 py-2 text-zinc-100 focus:outline-none focus:border-cyan-500"
              required
            />
          </div>
          <div>
            <button
              type="submit"
              disabled={isAdding}
              className="w-full py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded font-semibold transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              {isAdding ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <PlusCircle className="w-3.5 h-3.5" />}
              <span>{isAdding ? 'Menyimpan...' : 'Simpan Wallet'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Watchlist Header and Refresh */}
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <Bookmark className="w-4 h-4 text-cyan-400" />
          <span className="text-xs font-bold text-zinc-100 uppercase tracking-wider">
            Daftar Wallet Pantauan ({wallets.length})
          </span>
        </div>
        <button
          onClick={fetchAllPreviews}
          disabled={isRefreshing}
          className="text-xs text-slate-400 hover:text-cyan-400 transition-colors flex items-center gap-1"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-cyan-400' : ''}`} />
          <span>Refresh Posisi Semua</span>
        </button>
      </div>

      {/* Grid of Tracked Wallets with Live Open Positions Preview */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {wallets.map((w) => {
          const isSelected = w.address.toLowerCase() === currentAddress.toLowerCase();
          const preview = livePreviews[w.address.toLowerCase()];
          const positions = preview?.positions || [];
          const hasPositions = positions.length > 0;

          return (
            <div
              key={w.address}
              className={`rounded-lg border p-3.5 transition-all flex flex-col justify-between space-y-3 ${
                isSelected
                  ? 'bg-cyan-950/40 border-cyan-500/80 shadow-md ring-1 ring-cyan-500/50'
                  : 'bg-[#0b0e14] hover:bg-slate-900/50 border-slate-800'
              }`}
            >
              {/* Card Header */}
              <div className="flex items-start justify-between gap-2 border-b border-slate-800/80 pb-2">
                <div>
                  <div className="font-sans font-bold text-sm text-zinc-100 flex items-center gap-1.5">
                    <span>{w.label}</span>
                    {isSelected && (
                      <span className="text-[10px] px-1.5 py-0.2 rounded bg-cyan-600 text-white font-mono uppercase">
                        Aktif
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono mt-0.5 break-all">
                    {w.address}
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <a
                    href={`https://app.hyperliquid.xyz/explorer/address/${w.address}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-slate-500 hover:text-cyan-400 p-1"
                    title="Buka di Hyperliquid Explorer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  <button
                    onClick={() => onDeleteWallet(w.address)}
                    className="text-slate-500 hover:text-rose-400 p-1 transition-colors"
                    title="Hapus wallet dari Neon DB"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Account Balance and Floating PnL */}
              {preview && (
                <div className="grid grid-cols-2 gap-2 text-xs bg-[#10141d] p-2 rounded border border-slate-800/60">
                  <div>
                    <span className="text-[10px] text-slate-500 block">Account Value</span>
                    <span className="font-bold text-zinc-100">{formatUsd(preview.accountValue)}</span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-slate-500 block">Floating PnL</span>
                    <span className={`font-bold ${preview.totalUpnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {preview.totalUpnl >= 0 ? '+' : ''}{formatUsd(preview.totalUpnl)}
                    </span>
                  </div>
                </div>
              )}

              {/* LIVE POSISI YANG SEDANG DIBUKA (Active Positions Preview) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="font-semibold flex items-center gap-1">
                    <Layers className="w-3 h-3 text-cyan-400" />
                    <span>Posisi Sedang Dibuka:</span>
                  </span>
                  <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                    hasPositions ? 'bg-cyan-950 text-cyan-300' : 'bg-slate-800 text-slate-400'
                  }`}>
                    {hasPositions ? `${positions.length} Posisi` : 'Flat (0)'}
                  </span>
                </div>

                {hasPositions ? (
                  <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                    {positions.map((p, idx) => {
                      const pos = p.position;
                      const szi = parseFloat(pos.szi) || 0;
                      const isLong = szi > 0;
                      const upnl = parseFloat(pos.unrealizedPnl) || 0;
                      const isUp = upnl >= 0;

                      return (
                        <div
                          key={`${pos.coin}-${idx}`}
                          className="bg-[#12161f] border border-slate-800/80 rounded px-2 py-1 text-[11px] flex items-center justify-between"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-zinc-100">{pos.coin}</span>
                            <span
                              className={`px-1 py-0.2 rounded text-[9px] font-bold ${
                                isLong ? 'bg-emerald-950 text-emerald-400' : 'bg-rose-950 text-rose-400'
                              }`}
                            >
                              {isLong ? 'LONG' : 'SHORT'} {Math.abs(szi).toLocaleString(undefined, { maximumFractionDigits: 3 })}
                            </span>
                          </div>

                          <div className={`font-semibold ${isUp ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {isUp ? '+' : ''}{formatUsd(upnl)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="bg-[#10141d] border border-slate-800/60 rounded p-2 text-center text-[11px] text-slate-500 flex items-center justify-center gap-1">
                    <ShieldCheck className="w-3 h-3 text-slate-500" />
                    <span>Tidak ada posisi aktif (100% Cash)</span>
                  </div>
                )}
              </div>

              {/* Action Button */}
              <div className="pt-2 border-t border-slate-800/60 flex items-center justify-between">
                <span className="text-[10px] text-slate-500">
                  {w.notes || 'Disimpan di Neon DB'}
                </span>
                <button
                  onClick={() => onSelectWallet(w.address)}
                  className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded text-xs font-semibold transition-colors flex items-center gap-1 shadow-sm"
                >
                  <span>Lihat Detail</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
