"use client";

import { useMemo, useState } from 'react';
import type { HedgeContract, HedgeContractGreeks, HedgeWall } from '../../lib/hedgeFlow';

const panel = 'rounded-xl border border-zinc-800 bg-[#0d131b] p-4 sm:p-5';
const fmt = (value: number, digits = 2) => {
  if (!Number.isFinite(value)) return '—';
  if (value !== 0 && Math.abs(value) < .0001) return value.toExponential(2);
  return value.toLocaleString(undefined, { maximumFractionDigits: digits });
};
const signed = (value: number, digits = 2) => `${value > 0 ? '+' : ''}${fmt(value, digits)}`;
const tone = (value: number) => value > 0 ? 'text-emerald-300' : value < 0 ? 'text-rose-300' : 'text-zinc-300';

type Metric = { key: keyof HedgeContractGreeks; label: string; unit: string; scale?: number; digits?: number };
const metrics: Metric[] = [
  { key: 'delta', label: 'Delta', unit: 'shares / option', digits: 4 },
  { key: 'gamma', label: 'Gamma', unit: 'delta / $ spot', digits: 6 },
  { key: 'vega', label: 'Vega', unit: 'option $ / IV pp', scale: .01, digits: 4 },
  { key: 'theta_day', label: 'Theta', unit: 'option $ / calendar day', digits: 4 },
  { key: 'rho_per_rate_pp', label: 'Rho', unit: 'option $ / rate pp', digits: 4 },
  { key: 'vanna', label: 'Vanna', unit: 'delta / IV pp', scale: .01, digits: 5 },
  { key: 'charm_day', label: 'Charm', unit: 'delta / elapsed day', digits: 5 },
  { key: 'speed', label: 'Speed', unit: 'gamma / $ spot', digits: 6 },
  { key: 'zomma', label: 'Zomma', unit: 'gamma / IV pp', scale: .01, digits: 6 },
  { key: 'color_hour', label: 'Color', unit: 'gamma / elapsed hour', digits: 6 },
  { key: 'volga', label: 'Volga', unit: 'option $ / IV pp²', scale: .0001, digits: 6 },
];

export default function HedgeFlowContracts({ contracts, selectedWall, overrides, onOverride, onReset, onSelectWall, updating, live = false }: {
  live?: boolean;
  contracts: HedgeContract[];
  selectedWall: HedgeWall | null;
  overrides: Record<string, string>;
  onOverride: (symbol: string, value: string) => void;
  onReset: (symbol?: string) => void;
  onSelectWall: (expiry: string, strike: number) => void;
  updating: boolean;
}) {
  const [query, setQuery] = useState('');
  const [visible, setVisible] = useState(80);
  const [expanded, setExpanded] = useState<string | null>(null);
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return term ? contracts.filter(row => `${row.expiry} ${row.strike} ${row.option_type} ${row.contract_symbol}`.toLowerCase().includes(term)) : contracts;
  }, [contracts, query]);
  const activeOverrides = Object.keys(overrides).length;
  const detail = contracts.find(row => row.contract_symbol === expanded);

  return <section className={panel} aria-label="Hedge flow by strike and contract">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-[10px] uppercase tracking-[.18em] text-cyan-300">Expiry × strike × option side</p>
        <h5 className="mt-1 text-base font-semibold text-zinc-100">IV &amp; Greeks per contract</h5>
        <p className="mt-1 max-w-3xl text-[11px] leading-5 text-zinc-400">{live ? 'IV referensi → IV asli Alpaca terbaru untuk kontrak yang sama. Delta, gamma, vega dan hedge diperbarui otomatis; OI memakai referensi tetap.' : 'Original IV berasal dari snapshot terpilih. IV skenario = original + perubahan paralel di atas, kecuali baris yang kamu override. Setiap call/put punya IV sendiri.'}</p>
      </div>
      <div className="flex items-center gap-2 text-[11px]">
        {updating && <span role="status" className="text-cyan-300">{live ? 'Updating monitor…' : 'Updating scenario…'}</span>}
        {activeOverrides > 0 && <button type="button" onClick={() => onReset()} className="rounded border border-zinc-700 px-2 py-1 text-zinc-300 hover:bg-zinc-800 focus-visible:outline focus-visible:outline-cyan-400">Reset {activeOverrides} IV edit{activeOverrides === 1 ? '' : 's'}</button>}
      </div>
    </div>
    <div className="mt-4 flex flex-wrap items-end gap-3">
      <label className="w-full max-w-xs text-[11px] text-zinc-400">Find strike, expiry or contract
        <input type="search" value={query} onChange={event => { setQuery(event.target.value); setVisible(80); }} placeholder="e.g. 450 or 2026-10-02" className="mt-1 w-full rounded-md border border-zinc-700 bg-[#090d13] px-3 py-2 text-xs text-zinc-100 focus-visible:outline focus-visible:outline-cyan-400" />
      </label>
      {selectedWall && <button type="button" onClick={() => { setQuery(`${selectedWall.expiry} ${selectedWall.strike}`); setVisible(80); }} className="mb-0.5 rounded border border-cyan-800/70 px-3 py-2 text-[11px] text-cyan-300 hover:bg-cyan-950/30 focus-visible:outline focus-visible:outline-cyan-400">Show ${fmt(selectedWall.strike)} · {selectedWall.expiry}</button>}
      {query && <button type="button" onClick={() => setQuery('')} className="mb-0.5 rounded border border-zinc-700 px-3 py-2 text-[11px] text-zinc-300 hover:bg-zinc-800 focus-visible:outline focus-visible:outline-cyan-400">Show all</button>}
      <p className="pb-2 text-[11px] text-zinc-500">{filtered.length} of {contracts.length} modeled contracts · IV in %, change in percentage points</p>
    </div>
    <div className="mt-3 max-h-[560px] overflow-auto rounded-lg border border-zinc-800">
      <table className="min-w-[1050px] w-full border-collapse text-left text-[11px]">
        <thead className="sticky top-0 z-10 bg-[#141b24] text-zinc-400"><tr>
          <th scope="col" className="px-3 py-2 font-medium">Expiry / strike</th>
          <th scope="col" className="px-2 py-2 font-medium">Side · OI</th>
          <th scope="col" className="px-2 py-2 font-medium">{live ? 'Reference IV' : 'Original IV'}</th>
          <th scope="col" className="px-2 py-2 font-medium">{live ? 'Latest native IV · Δ pp' : 'Scenario IV %'}</th>
          <th scope="col" className="px-2 py-2 font-medium">Delta before → after</th>
          <th scope="col" className="px-2 py-2 font-medium">Gamma before → after</th>
          <th scope="col" className="px-2 py-2 font-medium">Vega before → after</th>
          <th scope="col" className="px-3 py-2 text-right font-medium">Hedge shares</th>
          <th scope="col" className="px-2 py-2 font-medium">Details</th>
        </tr></thead>
        <tbody className="divide-y divide-zinc-800/70">
          {filtered.slice(0, visible).map(row => {
            const edited = Object.prototype.hasOwnProperty.call(overrides, row.contract_symbol);
            const entered = overrides[row.contract_symbol];
            const invalid = edited && (entered.trim() === '' || !Number.isFinite(Number(entered)) || Number(entered) < 1 || Number(entered) > 500);
            return <tr key={row.contract_symbol} className={expanded === row.contract_symbol ? 'bg-cyan-950/20' : 'hover:bg-zinc-800/30'}>
              <td className="whitespace-nowrap px-3 py-2 font-mono text-zinc-200">{row.expiry} · ${fmt(row.strike)}</td>
              <td className="whitespace-nowrap px-2 py-2"><span className={row.option_type === 'call' ? 'text-cyan-300' : 'text-amber-300'}>{row.option_type.toUpperCase()}</span><span className="ml-2 text-zinc-500">{fmt(row.oi, 0)} OI</span></td>
              <td className="whitespace-nowrap px-2 py-2 font-mono text-zinc-200">{fmt(row.original_iv_pct, 2)}% <span title={row.iv_source === 'mid_bsm' ? 'IV inferred from indicative quote midpoint with BSM' : 'Native Alpaca snapshot IV'} className="ml-1 text-[10px] text-zinc-500">{row.iv_source === 'mid_bsm' ? 'mid BSM' : 'Alpaca'}</span></td>
              <td className="min-w-[155px] px-2 py-2">{live ? <div><span className="font-mono text-zinc-100">{fmt(row.scenario_iv_pct, 2)}%</span><span className={`ml-2 ${tone(row.scenario_iv_pct-row.original_iv_pct)}`}>{signed(row.scenario_iv_pct-row.original_iv_pct, 3)} pp</span><p className="mt-1 break-all text-[9px] text-zinc-500">{row.quote_timestamp}</p></div> : <div className="flex items-center gap-1"><input aria-label={`Scenario IV percent for ${row.contract_symbol}`} aria-invalid={invalid || undefined} type="number" min="1" max="500" step="0.1" value={edited ? entered : String(row.scenario_iv_pct)} onChange={event => onOverride(row.contract_symbol, event.target.value)} className={`w-20 rounded border bg-[#090d13] px-2 py-1 font-mono text-zinc-100 focus-visible:outline focus-visible:outline-cyan-400 ${invalid ? 'border-amber-500' : edited ? 'border-cyan-600' : 'border-zinc-700'}`} />{edited && <button type="button" onClick={() => onReset(row.contract_symbol)} aria-label={`Reset scenario IV for ${row.contract_symbol}`} className="rounded px-1 text-zinc-400 hover:text-zinc-100 focus-visible:outline focus-visible:outline-cyan-400">Reset</button>}</div>}</td>
              <td className="whitespace-nowrap px-2 py-2 font-mono text-zinc-300">{fmt(row.before.delta, 4)} → {fmt(row.after.delta, 4)}</td>
              <td className="whitespace-nowrap px-2 py-2 font-mono text-zinc-300">{fmt(row.before.gamma, 6)} → {fmt(row.after.gamma, 6)}</td>
              <td className="whitespace-nowrap px-2 py-2 font-mono text-zinc-300">{fmt(row.before.vega * .01, 4)} → {fmt(row.after.vega * .01, 4)}</td>
              <td className={`whitespace-nowrap px-3 py-2 text-right font-mono ${tone(row.hedge_shares)}`}>{signed(row.hedge_shares, 1)}</td>
              <td className="px-2 py-2"><button type="button" aria-expanded={expanded === row.contract_symbol} onClick={() => { setExpanded(expanded === row.contract_symbol ? null : row.contract_symbol); onSelectWall(row.expiry, row.strike); }} className="rounded border border-zinc-700 px-2 py-1 text-cyan-300 hover:bg-zinc-800 focus-visible:outline focus-visible:outline-cyan-400">{expanded === row.contract_symbol ? 'Hide' : 'View'}</button></td>
            </tr>;
          })}
        </tbody>
      </table>
      {filtered.length === 0 && <p className="p-4 text-xs text-zinc-500">No modeled contract matches this search.</p>}
    </div>
    {visible < filtered.length && <button type="button" onClick={() => setVisible(count => count + 80)} className="mt-3 rounded border border-zinc-700 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 focus-visible:outline focus-visible:outline-cyan-400">Show next 80 contracts</button>}
    {detail && <div className="mt-4 rounded-lg border border-cyan-900/50 bg-[#090d13] p-3 sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-mono text-xs text-zinc-200">{detail.contract_symbol}</p><p className="mt-1 text-[11px] text-zinc-500">BSM Greeks per option · {live ? 'reference' : 'original'} IV {fmt(detail.original_iv_pct, 2)}% → {live ? 'latest native' : 'scenario'} IV {fmt(detail.scenario_iv_pct, 2)}% · quote {detail.quote_timestamp || 'time unavailable'}</p>{live && <p className="mt-1 text-[10px] text-zinc-500">Reference quote {detail.reference_quote_timestamp || 'unavailable'}</p>}</div><p className={`text-xs font-medium ${tone(detail.hedge_shares)}`}>Assumed hedge {signed(detail.hedge_shares, 1)} shares</p></div>
      <p className="mt-2 text-[11px] text-zinc-500">Assumed dealer option delta: {signed(detail.dealer_delta_before_shares, 1)} → {signed(detail.dealer_delta_after_shares, 1)} shares. Hedge change is the negative of this delta change.</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{metrics.map(metric => { const scale = metric.scale ?? 1; return <div key={metric.key} className="rounded border border-zinc-800 px-3 py-2"><p className="text-[10px] text-zinc-400">{metric.label} <span className="text-zinc-600">· {metric.unit}</span></p><p className="mt-1 font-mono text-[11px] text-zinc-200">{fmt(detail.before[metric.key] * scale, metric.digits)} → {fmt(detail.after[metric.key] * scale, metric.digits)}</p></div>; })}</div>
    </div>}
    <p className="mt-3 text-[10px] leading-4 text-zinc-500">{live ? 'Native IV only; reference OI stays fixed. Missing or stale contracts are excluded, never assigned zero flow.' : 'Original IV is the captured model input; “mid BSM” is quote-derived, not native provider IV.'} All after values reprice spot, IV and elapsed calendar time together. Contract Greeks are per option; hedge shares use the selected assumed dealer OI fraction. These are modeled sensitivities, not observed trading.</p>
  </section>;
}
