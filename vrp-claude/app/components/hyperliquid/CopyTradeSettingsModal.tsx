'use client';

import React, { useState } from 'react';
import {
  CopyTradeConfig,
  LeverageMode,
  CopySizingType,
  CopyDirectionFilter,
} from '@/app/lib/hyperliquid/types';
import {
  Sliders,
  Shield,
  Gauge,
  Percent,
  DollarSign,
  AlertTriangle,
  Repeat,
  CheckCircle,
} from 'lucide-react';

interface CopyTradeSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: CopyTradeConfig;
  onSaveConfig: (updated: CopyTradeConfig) => void;
}

export default function CopyTradeSettingsModal({
  isOpen,
  onClose,
  config,
  onSaveConfig,
}: CopyTradeSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<'leverage' | 'sizing' | 'risk' | 'filters'>('leverage');
  const [form, setForm] = useState<CopyTradeConfig>({ ...config });

  if (!isOpen) return null;

  const handleSave = () => {
    onSaveConfig(form);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 font-mono">
      <div className="bg-[#10141d] border border-slate-700 rounded-lg max-w-xl w-full space-y-4 shadow-2xl flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="p-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sliders className="w-5 h-5 text-cyan-400" />
            <h3 className="text-sm font-bold text-zinc-100 uppercase tracking-wider">
              Pengaturan Lengkap Copy Trade & Manajemen Risiko
            </h3>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white text-xs">✕</button>
        </div>

        {/* Tab Navigation */}
        <div className="px-4 flex items-center gap-1 border-b border-slate-800 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab('leverage')}
            className={`py-2 px-3 border-b-2 font-semibold transition-colors flex items-center gap-1.5 ${
              activeTab === 'leverage'
                ? 'border-cyan-500 text-cyan-400'
                : 'border-transparent text-slate-400 hover:text-zinc-200'
            }`}
          >
            <Gauge className="w-3.5 h-3.5" />
            <span>1. Leverage & Margin</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('sizing')}
            className={`py-2 px-3 border-b-2 font-semibold transition-colors flex items-center gap-1.5 ${
              activeTab === 'sizing'
                ? 'border-cyan-500 text-cyan-400'
                : 'border-transparent text-slate-400 hover:text-zinc-200'
            }`}
          >
            <DollarSign className="w-3.5 h-3.5" />
            <span>2. Sizing Modal</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('risk')}
            className={`py-2 px-3 border-b-2 font-semibold transition-colors flex items-center gap-1.5 ${
              activeTab === 'risk'
                ? 'border-cyan-500 text-cyan-400'
                : 'border-transparent text-slate-400 hover:text-zinc-200'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            <span>3. Proteksi & SL/TP</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('filters')}
            className={`py-2 px-3 border-b-2 font-semibold transition-colors flex items-center gap-1.5 ${
              activeTab === 'filters'
                ? 'border-cyan-500 text-cyan-400'
                : 'border-transparent text-slate-400 hover:text-zinc-200'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
            <span>4. Filter Arah</span>
          </button>
        </div>

        {/* Tab Contents */}
        <div className="p-4 space-y-4 overflow-y-auto text-xs flex-1">
          {/* TAB 1: LEVERAGE & MARGIN */}
          {activeTab === 'leverage' && (
            <div className="space-y-4">
              {/* Leverage Mode */}
              <div className="space-y-2">
                <label className="text-zinc-200 font-semibold block">Mode Leverage:</label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, leverageMode: 'mirror_leader' }))}
                    className={`p-2.5 rounded border text-left transition-colors ${
                      form.leverageMode === 'mirror_leader'
                        ? 'bg-cyan-950/80 border-cyan-500 text-cyan-200'
                        : 'bg-[#181d28] border-slate-700 text-slate-400'
                    }`}
                  >
                    <div className="font-bold">Ikuti Leader</div>
                    <div className="text-[10px] text-slate-500 mt-0.5">Persis seperti leverage leader</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, leverageMode: 'custom_fixed' }))}
                    className={`p-2.5 rounded border text-left transition-colors ${
                      form.leverageMode === 'custom_fixed'
                        ? 'bg-cyan-950/80 border-cyan-500 text-cyan-200'
                        : 'bg-[#181d28] border-slate-700 text-slate-400'
                    }`}
                  >
                    <div className="font-bold">Custom Tetap</div>
                    <div className="text-[10px] text-slate-500 mt-0.5">Tentukan leverage tetap sendiri</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, leverageMode: 'capped' }))}
                    className={`p-2.5 rounded border text-left transition-colors ${
                      form.leverageMode === 'capped'
                        ? 'bg-cyan-950/80 border-cyan-500 text-cyan-200'
                        : 'bg-[#181d28] border-slate-700 text-slate-400'
                    }`}
                  >
                    <div className="font-bold">Batas Maksimal (Cap)</div>
                    <div className="text-[10px] text-slate-500 mt-0.5">Batasi batas atas leverage</div>
                  </button>
                </div>
              </div>

              {/* Slider for Custom Leverage */}
              {form.leverageMode === 'custom_fixed' && (
                <div className="bg-[#181d28] p-3 rounded border border-slate-700 space-y-2">
                  <div className="flex items-center justify-between font-semibold">
                    <span>Atur Leverage Akun Kamu:</span>
                    <span className="text-cyan-400 text-sm font-bold">{form.customLeverage || 10}x</span>
                  </div>
                  <input
                    type="range"
                    min="1"
                    max="50"
                    step="1"
                    value={form.customLeverage || 10}
                    onChange={(e) => setForm((p) => ({ ...p, customLeverage: parseInt(e.target.value, 10) }))}
                    className="w-full accent-cyan-500 cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] text-slate-500">
                    <span>1x (Aman)</span>
                    <span>10x (Standar)</span>
                    <span>25x (Agresif)</span>
                    <span>50x (Maks)</span>
                  </div>
                </div>
              )}

              {/* Max Leverage Cap */}
              {form.leverageMode === 'capped' && (
                <div className="bg-[#181d28] p-3 rounded border border-slate-700 space-y-2">
                  <div className="flex items-center justify-between font-semibold">
                    <span>Batas Atas Leverage (Maksimal):</span>
                    <span className="text-amber-400 text-sm font-bold">{form.maxLeverageCap || 10}x</span>
                  </div>
                  <input
                    type="range"
                    min="1"
                    max="25"
                    step="1"
                    value={form.maxLeverageCap || 10}
                    onChange={(e) => setForm((p) => ({ ...p, maxLeverageCap: parseInt(e.target.value, 10) }))}
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                  <p className="text-[10px] text-slate-400">
                    Bila leader memakai 50x leverage, order copy kamu akan otomatis dibatasi maksimal {form.maxLeverageCap || 10}x saja demi keamanan margin.
                  </p>
                </div>
              )}

              {/* Margin Type */}
              <div className="space-y-2">
                <label className="text-zinc-200 font-semibold block">Tipe Margin:</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, marginType: 'cross' }))}
                    className={`py-2 px-3 rounded border text-center transition-colors font-bold ${
                      form.marginType === 'cross'
                        ? 'bg-cyan-950 border-cyan-500 text-cyan-300'
                        : 'bg-[#181d28] border-slate-700 text-slate-400'
                    }`}
                  >
                    Cross Margin (Rekomendasi)
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, marginType: 'isolated' }))}
                    className={`py-2 px-3 rounded border text-center transition-colors font-bold ${
                      form.marginType === 'isolated'
                        ? 'bg-cyan-950 border-cyan-500 text-cyan-300'
                        : 'bg-[#181d28] border-slate-700 text-slate-400'
                    }`}
                  >
                    Isolated Margin
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: POSITION SIZING */}
          {activeTab === 'sizing' && (
            <div className="space-y-4">
              <div>
                <label className="text-zinc-200 font-semibold block mb-1">Metode Ukuran Order (Sizing):</label>
                <select
                  value={form.sizingType}
                  onChange={(e) => setForm((p) => ({ ...p, sizingType: e.target.value as CopySizingType }))}
                  className="w-full bg-[#181d28] border border-slate-700 rounded px-3 py-2 text-zinc-100 focus:outline-none focus:border-cyan-500"
                >
                  <option value="fixed_usd">Fixed USD (Nominal Tetap per Transaksi)</option>
                  <option value="portfolio_pct">% Portofolio (Persentase dari Saldo Akun Kamu)</option>
                  <option value="proportional">Proportional Equity (Rasio Modal Kamu : Modal Leader)</option>
                  <option value="multiplier">Multiplier (Penggali Langsung Ukuran Leader)</option>
                </select>
              </div>

              <div>
                <label className="text-zinc-200 font-semibold block mb-1">
                  {form.sizingType === 'fixed_usd'
                    ? 'Nominal USD per Trade ($):'
                    : form.sizingType === 'portfolio_pct'
                    ? 'Persentase Saldo per Trade (%):'
                    : form.sizingType === 'multiplier'
                    ? 'Multiplier (contoh: 0.1 untuk 10% ukuran leader):'
                    : 'Nilai Default ($):'}
                </label>
                <input
                  type="number"
                  step={form.sizingType === 'multiplier' ? '0.01' : '1'}
                  value={form.sizingValue}
                  onChange={(e) => setForm((p) => ({ ...p, sizingValue: parseFloat(e.target.value) || 0 }))}
                  className="w-full bg-[#181d28] border border-slate-700 rounded px-3 py-2 text-zinc-100 focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div>
                <label className="text-zinc-200 font-semibold block mb-1">
                  Maksimal Kapital per Posisi ($ USD Cap):
                </label>
                <input
                  type="number"
                  value={form.maxPositionUsd}
                  onChange={(e) => setForm((p) => ({ ...p, maxPositionUsd: parseFloat(e.target.value) || 0 }))}
                  className="w-full bg-[#181d28] border border-slate-700 rounded px-3 py-2 text-zinc-100 focus:outline-none focus:border-cyan-500"
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  Mencegah akun over-exposure bila leader melakukan averaging down berkali-kali.
                </p>
              </div>

              <div>
                <label className="text-zinc-200 font-semibold block mb-1">
                  Maksimal Jumlah Koin Terbuka Bersamaan:
                </label>
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={form.maxOpenPositions || 5}
                  onChange={(e) => setForm((p) => ({ ...p, maxOpenPositions: parseInt(e.target.value, 10) || 5 }))}
                  className="w-full bg-[#181d28] border border-slate-700 rounded px-3 py-2 text-zinc-100 focus:outline-none focus:border-cyan-500"
                />
              </div>
            </div>
          )}

          {/* TAB 3: RISK & SL/TP */}
          {activeTab === 'risk' && (
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between font-semibold mb-1">
                  <span>Toleransi Maksimal Slippage (%):</span>
                  <span className="text-cyan-400 font-bold">{form.maxSlippagePct}%</span>
                </div>
                <input
                  type="range"
                  min="0.05"
                  max="1.5"
                  step="0.05"
                  value={form.maxSlippagePct}
                  onChange={(e) => setForm((p) => ({ ...p, maxSlippagePct: parseFloat(e.target.value) }))}
                  className="w-full accent-cyan-500 cursor-pointer"
                />
                <p className="text-[10px] text-slate-500">
                  Bila harga di pasar bergeser lebih dari {form.maxSlippagePct}% dari harga beli leader, order otomatis dibatalkan demi menghindari beli di pucuk.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-zinc-200 font-semibold block mb-1">
                    Auto Stop Loss (% Rugi):
                  </label>
                  <input
                    type="number"
                    placeholder="Contoh: 10 (10%)"
                    value={form.stopLossPct || ''}
                    onChange={(e) => setForm((p) => ({ ...p, stopLossPct: parseFloat(e.target.value) || undefined }))}
                    className="w-full bg-[#181d28] border border-slate-700 rounded px-3 py-2 text-zinc-100 focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="text-zinc-200 font-semibold block mb-1">
                    Auto Take Profit (% Cuan):
                  </label>
                  <input
                    type="number"
                    placeholder="Contoh: 25 (25%)"
                    value={form.takeProfitPct || ''}
                    onChange={(e) => setForm((p) => ({ ...p, takeProfitPct: parseFloat(e.target.value) || undefined }))}
                    className="w-full bg-[#181d28] border border-slate-700 rounded px-3 py-2 text-zinc-100 focus:outline-none focus:border-cyan-500"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-800 space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="autoCloseCb"
                    checked={form.autoCloseWithLeader}
                    onChange={(e) => setForm((p) => ({ ...p, autoCloseWithLeader: e.target.checked }))}
                    className="rounded bg-slate-800 border-slate-700 text-cyan-500 cursor-pointer"
                  />
                  <label htmlFor="autoCloseCb" className="text-zinc-200 cursor-pointer font-semibold">
                    Auto-Close Saat Leader Menutup Posisi
                  </label>
                </div>
                <p className="text-[10px] text-slate-500 ml-5">
                  Bila leader melakukan take profit atau cut loss, order copy trade kamu akan otomatis ikut menutup posisi secara proporsional.
                </p>
              </div>
            </div>
          )}

          {/* TAB 4: FILTERS & REVERSE COPY */}
          {activeTab === 'filters' && (
            <div className="space-y-4">
              <div>
                <label className="text-zinc-200 font-semibold block mb-1">Filter Arah Transaksi:</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['all', 'long_only', 'short_only'] as CopyDirectionFilter[]).map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => setForm((p) => ({ ...p, directionFilter: dir }))}
                      className={`py-2 px-2 rounded border text-center font-bold uppercase transition-colors ${
                        form.directionFilter === dir
                          ? 'bg-cyan-950 border-cyan-500 text-cyan-300'
                          : 'bg-[#181d28] border-slate-700 text-slate-400'
                      }`}
                    >
                      {dir.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-3 bg-purple-950/30 border border-purple-800/40 rounded-lg space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-purple-300 flex items-center gap-1.5">
                    <Repeat className="w-4 h-4" />
                    <span>Reverse Copy (Inverse Trading):</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={form.reverseCopy}
                    onChange={(e) => setForm((p) => ({ ...p, reverseCopy: e.target.checked }))}
                    className="rounded bg-slate-800 border-slate-700 text-purple-500 cursor-pointer"
                  />
                </div>
                <p className="text-[10px] text-slate-400">
                  Jika diaktifkan, arah trading akan dibalik: saat leader melakukan <b>LONG</b>, akunmu akan otomatis <b>SHORT</b>, dan sebaliknya (cocok untuk mem-fade trader yang sering boncos).
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t border-slate-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-slate-400 hover:text-zinc-200"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-5 py-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded font-bold transition-colors flex items-center gap-1.5 shadow-sm"
          >
            <CheckCircle className="w-4 h-4" />
            <span>Terapkan Pengaturan</span>
          </button>
        </div>
      </div>
    </div>
  );
}
