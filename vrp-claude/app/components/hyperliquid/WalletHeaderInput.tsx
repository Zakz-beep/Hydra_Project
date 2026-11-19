'use client';

import React, { useState } from 'react';
import {
  Search,
  Bookmark,
  RefreshCw,
  PlusCircle,
  Copy,
  Check,
  AlertCircle,
  Database,
  ExternalLink,
} from 'lucide-react';
import { isValidEvmAddress } from '@/app/lib/hyperliquid/hyperliquidClient';
import { TrackedWallet } from '@/app/lib/hyperliquid/types';

interface WalletHeaderInputProps {
  currentAddress: string;
  onAddressSelect: (address: string) => void;
  isLoading: boolean;
  onRefresh: () => void;
  autoRefresh: boolean;
  setAutoRefresh: (val: boolean) => void;
  watchlist: TrackedWallet[];
  onAddWalletToNeon: (wallet: { address: string; label: string; notes?: string; isFavorite?: boolean }) => Promise<void>;
  isSaved?: boolean;
}

export default function WalletHeaderInput({
  currentAddress,
  onAddressSelect,
  isLoading,
  onRefresh,
  autoRefresh,
  setAutoRefresh,
  watchlist,
  onAddWalletToNeon,
  isSaved = false,
}: WalletHeaderInputProps) {
  const [inputVal, setInputVal] = useState(currentAddress);
  const [inputError, setInputError] = useState('');
  const [copied, setCopied] = useState(false);

  // Add wallet modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [newAddr, setNewAddr] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [isFavorite, setIsFavorite] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [modalError, setModalError] = useState('');

  const handleSearchSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = inputVal.trim();
    if (!isValidEvmAddress(trimmed)) {
      setInputError('Format address salah! Harus diawali 0x dan 40 karakter hex.');
      return;
    }
    setInputError('');
    onAddressSelect(trimmed.toLowerCase());
  };

  const handleCopyAddress = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(currentAddress);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedAddr = newAddr.trim();
    if (!isValidEvmAddress(trimmedAddr)) {
      setModalError('Format address tidak valid! Harus format 0x... (40 hex chars).');
      return;
    }
    const label = newLabel.trim() || 'Tracked Wallet';

    setIsSaving(true);
    setModalError('');
    try {
      await onAddWalletToNeon({
        address: trimmedAddr.toLowerCase(),
        label,
        notes: newNotes.trim(),
        isFavorite,
      });
      setShowAddModal(false);
      setNewAddr('');
      setNewLabel('');
      setNewNotes('');
      // Automatically switch to the newly added wallet!
      onAddressSelect(trimmedAddr.toLowerCase());
      setInputVal(trimmedAddr.toLowerCase());
    } catch (err: any) {
      setModalError(err.message || 'Gagal menyimpan wallet ke Neon DB');
    } finally {
      setIsSaving(false);
    }
  };

  const openAddModalWithCurrent = () => {
    setNewAddr(currentAddress);
    setNewLabel('');
    setNewNotes('');
    setShowAddModal(true);
  };

  return (
    <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3 md:p-4 space-y-3 font-mono">
      {/* Search Bar & Action Buttons */}
      <form onSubmit={handleSearchSubmit} className="flex flex-wrap items-center gap-2">
        {/* Address Search Input */}
        <div className="relative flex-1 min-w-[260px]">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
            <Search className="w-4 h-4" />
          </div>
          <input
            type="text"
            value={inputVal}
            onChange={(e) => {
              setInputVal(e.target.value);
              if (inputError) setInputError('');
            }}
            placeholder="Paste address wallet Hyperliquid (0x...)"
            className="w-full bg-[#12161f] border border-slate-700/80 rounded pl-9 pr-8 py-2 text-xs md:text-sm text-zinc-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 transition-colors"
          />
          {inputVal && (
            <button
              type="button"
              onClick={() => setInputVal('')}
              className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-slate-500 hover:text-zinc-300 text-xs"
            >
              ✕
            </button>
          )}
        </div>

        {/* Track Button */}
        <button
          type="submit"
          disabled={isLoading}
          className="px-3.5 py-2 bg-cyan-600 hover:bg-cyan-500 active:bg-cyan-700 text-white rounded text-xs md:text-sm font-semibold transition-colors flex items-center gap-1.5 shadow-sm disabled:opacity-50"
        >
          {isLoading ? (
            <>
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>Fetching...</span>
            </>
          ) : (
            <>
              <Search className="w-3.5 h-3.5" />
              <span>Cari Wallet</span>
            </>
          )}
        </button>

        {/* Add Wallet to Neon DB Button */}
        <button
          type="button"
          onClick={openAddModalWithCurrent}
          className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white rounded text-xs md:text-sm font-semibold transition-colors flex items-center gap-1.5 shadow-sm"
          title="Tambah wallet baru dan simpan ke Neon DB"
        >
          <PlusCircle className="w-4 h-4" />
          <span>+ Tambah Wallet</span>
        </button>

        {/* Copy Address */}
        <button
          type="button"
          onClick={handleCopyAddress}
          className="p-2 bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-300 rounded transition-colors"
          title="Copy current address"
        >
          {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
        </button>

        {/* Manual Refresh */}
        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoading}
          className="p-2 bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-300 rounded transition-colors"
          title="Refresh Data"
        >
          <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-cyan-400' : ''}`} />
        </button>

        {/* Auto refresh checkbox */}
        <div className="flex items-center gap-1.5 ml-auto text-xs text-slate-400">
          <input
            type="checkbox"
            id="autoRefreshCb"
            checked={autoRefresh}
            onChange={(e) => setAutoRefresh(e.target.checked)}
            className="rounded bg-slate-800 border-slate-700 text-cyan-500 focus:ring-0 cursor-pointer"
          />
          <label htmlFor="autoRefreshCb" className="cursor-pointer select-none text-[11px]">
            Auto (10s)
          </label>
        </div>
      </form>

      {/* Error message */}
      {inputError && (
        <div className="flex items-center gap-1.5 text-xs text-rose-400 bg-rose-950/30 border border-rose-800/50 rounded px-2.5 py-1.5">
          <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
          <span>{inputError}</span>
        </div>
      )}

      {/* Presets & Neon DB Saved Wallets Chips */}
      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/60">
        <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1">
          <Database className="w-3 h-3 text-cyan-400" />
          <span>Tracked Wallets:</span>
        </span>

        {watchlist.slice(0, 8).map((w) => {
          const isSelected = currentAddress.toLowerCase() === w.address.toLowerCase();
          return (
            <button
              key={w.address}
              onClick={() => {
                setInputVal(w.address);
                onAddressSelect(w.address);
              }}
              className={`px-2.5 py-1 rounded text-xs transition-all flex items-center gap-1.5 border ${
                isSelected
                  ? 'bg-cyan-950/80 border-cyan-500 text-cyan-200 font-bold shadow-sm'
                  : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-300'
              }`}
            >
              <span>{w.label}</span>
              <span className="text-[10px] text-slate-500">
                {w.address.slice(0, 6)}...{w.address.slice(-4)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Add Wallet Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 font-sans">
          <div className="bg-[#10141d] border border-slate-700 rounded-lg p-5 max-w-md w-full space-y-4 shadow-2xl font-mono">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                <PlusCircle className="w-4 h-4 text-emerald-400" />
                <span>Tambah Wallet ke Neon DB</span>
              </h3>
              <button
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-zinc-200 text-xs"
              >
                ✕
              </button>
            </div>

            {modalError && (
              <div className="p-2.5 bg-rose-950/50 border border-rose-800 rounded text-xs text-rose-300">
                ⚠️ {modalError}
              </div>
            )}

            <form onSubmit={handleSaveModal} className="space-y-3 text-xs">
              <div>
                <label className="text-slate-300 block mb-1 font-semibold">
                  Alamat Wallet Hyperliquid (0x...):
                </label>
                <input
                  type="text"
                  value={newAddr}
                  onChange={(e) => setNewAddr(e.target.value)}
                  placeholder="0x..."
                  className="w-full bg-[#181d28] border border-slate-700 rounded px-3 py-2 text-zinc-100 focus:outline-none focus:border-cyan-500"
                  required
                />
              </div>

              <div>
                <label className="text-slate-300 block mb-1 font-semibold">
                  Nama / Label Wallet:
                </label>
                <input
                  type="text"
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="Contoh: Whale BTC Perp King"
                  className="w-full bg-[#181d28] border border-slate-700 rounded px-3 py-2 text-zinc-100 focus:outline-none focus:border-cyan-500"
                  required
                />
              </div>

              <div>
                <label className="text-slate-300 block mb-1 font-semibold">
                  Catatan / Keterangan (Opsional):
                </label>
                <textarea
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Contoh: Sering open short di pucuk BTC & altcoins"
                  rows={2}
                  className="w-full bg-[#181d28] border border-slate-700 rounded px-3 py-1.5 text-zinc-100 focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="favCb"
                  checked={isFavorite}
                  onChange={(e) => setIsFavorite(e.target.checked)}
                  className="rounded bg-slate-800 border-slate-700 text-cyan-500 cursor-pointer"
                />
                <label htmlFor="favCb" className="text-slate-300 cursor-pointer select-none">
                  Tandai sebagai Favorit (Pin di atas)
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-3 py-1.5 text-slate-400 hover:text-zinc-200"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  {isSaving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}
                  <span>{isSaving ? 'Menyimpan...' : 'Simpan ke Neon DB'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
