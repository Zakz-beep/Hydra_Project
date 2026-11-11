"use client";

import type { HedgeExpiryCalendarRow, HedgeWall } from '../../lib/hedgeFlow';

const fmt = (n: number, digits = 0) => n.toLocaleString(undefined, { maximumFractionDigits: digits });
const tone = (n: number) => n > 0 ? 'text-emerald-300' : n < 0 ? 'text-rose-300' : 'text-zinc-300';
const signed = (n: number) => `${n > 0 ? '+' : ''}${fmt(n)}`;
const wallKey = (wall: HedgeWall) => `${wall.expiry}:${wall.strike}`;
const weekday = (value: string) => new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${value}T12:00:00Z`));

export default function HedgeFlowCalendar({ rows, peak, selected, onSelect }: {
  rows: HedgeExpiryCalendarRow[]; peak: HedgeWall; selected: string | null;
  onSelect: (wall: HedgeWall) => void;
}) {
  const maxGross = Math.max(1, ...rows.map(row => row.gross_abs_hedge_shares));
  return <section className="rounded-xl border border-zinc-800 bg-[#0d131b] p-4 sm:p-5" aria-label="Hedge flow expiry calendar">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-[10px] uppercase tracking-[.18em] text-cyan-300">Expiry × strike</p><h5 className="mt-1 text-base font-semibold text-zinc-100">Hedge pressure calendar</h5><p className="mt-1 text-[11px] text-zinc-400">Strike terkuat di setiap actual expiry, dihitung dari nilai absolut perubahan hedge pada skenario terpilih.</p></div>
      <div className="rounded-lg border border-cyan-800/50 bg-cyan-950/20 px-3 py-2 text-right"><p className="text-[10px] uppercase tracking-wider text-cyan-300">Strongest overall</p><p className="mt-1 text-sm font-semibold text-zinc-100">${fmt(peak.strike, 2)} · {weekday(peak.expiry)} {peak.expiry.slice(5)}</p><p className={`mt-1 text-[11px] ${tone(peak.hedge_shares)}`}>{peak.hedge_shares >= 0 ? 'BUY' : 'SELL'} {fmt(Math.abs(peak.hedge_shares))} shares</p></div>
    </div>
    <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {rows.map(row => {
        const strongest = row.top_walls[0];
        const buy = (row.gross_abs_hedge_shares + row.net_hedge_shares) / 2;
        const sell = (row.gross_abs_hedge_shares - row.net_hedge_shares) / 2;
        const intensity = Math.max(1, row.gross_abs_hedge_shares / maxGross * 100);
        return <article key={row.expiry} className={`rounded-lg border p-3 ${strongest && wallKey(strongest) === selected ? 'border-cyan-600/70 bg-cyan-950/10' : 'border-zinc-800 bg-[#090d13]'}`}>
          <div className="flex items-start justify-between gap-2"><div><p className="text-[10px] uppercase tracking-[.14em] text-zinc-500">{weekday(row.expiry)} · {row.strike_count} strikes</p><p className="mt-1 text-sm font-semibold text-zinc-100">{row.expiry}</p></div><div className="text-right"><p className="text-[10px] text-zinc-500">Net hedge</p><p className={`mt-1 text-xs font-semibold ${tone(row.net_hedge_shares)}`}>{signed(row.net_hedge_shares)} sh</p></div></div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-zinc-800" title={`${fmt(row.gross_abs_hedge_shares)} gross absolute shares · ${fmt(row.gross_share_pct, 1)}% of selected-universe gross pressure`}><div className="flex h-full" style={{ width: `${intensity}%` }}><div className="h-full bg-emerald-400" style={{ width: `${row.gross_abs_hedge_shares ? buy / row.gross_abs_hedge_shares * 100 : 0}%` }} /><div className="h-full bg-rose-400" style={{ width: `${row.gross_abs_hedge_shares ? sell / row.gross_abs_hedge_shares * 100 : 0}%` }} /></div></div>
          <div className="mt-2 flex justify-between text-[10px] text-zinc-500"><span>Gross {fmt(row.gross_abs_hedge_shares)} sh</span><span>{fmt(row.gross_share_pct, 1)}% of total gross</span></div>
          <p className="mt-4 text-[10px] uppercase tracking-wider text-zinc-500">Strongest strike</p>
          {strongest && <button type="button" onClick={() => onSelect(strongest)} className="mt-1 flex w-full items-center justify-between rounded border border-zinc-700/70 px-2 py-2 text-xs hover:bg-zinc-800 focus-visible:outline focus-visible:outline-cyan-400"><span className="font-semibold text-zinc-100">${fmt(strongest.strike, 2)}</span><span className={tone(strongest.hedge_shares)}>{strongest.hedge_shares >= 0 ? 'BUY' : 'SELL'} {fmt(Math.abs(strongest.hedge_shares))}</span></button>}
          <div className="mt-2 flex flex-wrap gap-1">{row.top_walls.slice(1).map(item => <button type="button" key={wallKey(item)} onClick={() => onSelect(item)} className={`rounded border px-2 py-1 text-[10px] hover:bg-zinc-800 focus-visible:outline focus-visible:outline-cyan-400 ${wallKey(item) === selected ? 'border-cyan-500 text-cyan-200' : 'border-zinc-800 text-zinc-400'}`} title={`${item.hedge_shares >= 0 ? 'Buy' : 'Sell'} ${fmt(Math.abs(item.hedge_shares))} estimated shares`}>${fmt(item.strike, 2)} · {item.hedge_shares >= 0 ? '+' : '−'}{fmt(Math.abs(item.hedge_shares))}</button>)}</div>
        </article>;
      })}
    </div>
    <p className="mt-4 text-[10px] leading-4 text-zinc-500">Gross = jumlah absolut pressure setiap strike, sehingga buy dan sell tidak saling menghapus. Skala bar dibanding expiry terpadat di hasil ini; merah/hijau adalah arah hedge yang diasumsikan. Ini bukan kalender order dealer yang teramati.</p>
  </section>;
}
