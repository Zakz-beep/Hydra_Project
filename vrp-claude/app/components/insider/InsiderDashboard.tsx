"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { filterQuery, insiderGet, insiderPost } from '../../lib/insider';
import type { InsiderDetail, InsiderFilters, InsiderIssuers, InsiderJob, InsiderList, InsiderRow, InsiderStatus, InsiderSummary } from '../../lib/insider';

function isoDaysAgo(days: number) {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}
function money(value: string | null | undefined) {
  if (value == null) return '—';
  const n = Number(value);
  return Number.isFinite(n) ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n) : value;
}
function number(value: string | number | null | undefined) {
  if (value == null) return '—';
  const n = Number(value);
  return Number.isFinite(n) ? new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n) : String(value);
}
function safeSource(url: string) {
  try { const parsed = new URL(url); return parsed.protocol === 'https:' ? parsed.href : null; } catch { return null; }
}
const input = 'w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-slate-100 focus:border-amber-500 focus:outline-none';
const button = 'rounded-md border border-slate-700 px-3 py-2 text-xs text-slate-200 hover:border-amber-500 hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-40';

export default function InsiderDashboard({ ticker, onTickerChange }: { ticker: string; onTickerChange: (ticker: string) => void }) {
  const [filters, setFilters] = useState<InsiderFilters>({ scope: 'ticker', ticker, dateBasis: 'filed', from: isoDaysAgo(29), to: isoDaysAgo(0), codes: 'P,S', role: 'all', ownership: 'all', derivative: 'false', quality: 'all', minValue: '', sort: 'date_desc' });
  const [offset, setOffset] = useState(0);
  const [revisionTick, setRevisionTick] = useState(0);
  const [status, setStatus] = useState<InsiderStatus | null>(null);
  const [list, setList] = useState<InsiderList | null>(null);
  const [summary, setSummary] = useState<InsiderSummary | null>(null);
  const [issuers, setIssuers] = useState<InsiderIssuers | null>(null);
  const [detail, setDetail] = useState<InsiderDetail | null>(null);
  const [job, setJob] = useState<InsiderJob | null>(null);
  const [archiveYears, setArchiveYears] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);

  const update = useCallback((patch: Partial<InsiderFilters>) => {
    setFilters(current => ({ ...current, ...patch }));
    setOffset(0);
  }, []);
  useEffect(() => { update({ ticker, scope: 'ticker' }); }, [ticker, update]);
  const query = useMemo(() => filterQuery(filters), [filters]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null); setList(null); setSummary(null); setIssuers(null);
    insiderGet<InsiderStatus>('status', controller.signal).then(async fresh => {
      if (controller.signal.aborted) return;
      setStatus(fresh);
      setJob(fresh.latestJob);
      if (!fresh.hasData) return;
      const stable = filterQuery(filters, fresh.dataRevision);
      const [rows, totals, leaders] = await Promise.all([
        insiderGet<InsiderList>(`transactions?${stable}&limit=50&offset=${offset}`, controller.signal),
        insiderGet<InsiderSummary>(`summary?${stable}`, controller.signal),
        insiderGet<InsiderIssuers>(`issuers?${stable}`, controller.signal),
      ]);
      if (!controller.signal.aborted) { setList(rows); setSummary(totals); setIssuers(leaders); }
    }).catch(err => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Data unavailable'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [query, offset, revisionTick, filters]);

  useEffect(() => {
    if (!job || !['checking', 'fetching', 'validating', 'committing'].includes(job.status)) return;
    let cancelled = false;
    const timer = setInterval(() => {
      insiderGet<InsiderJob>(`sync/${job.id}`).then(next => {
        if (cancelled) return;
        setJob(next);
        if (['succeeded', 'failed', 'cancelled', 'interrupted'].includes(next.status)) {
          if (next.status === 'succeeded') setRevisionTick(value => value + 1);
          else if (next.detail) setError(next.detail);
        }
      }).catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : 'Job unavailable'); });
    }, 2000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [job?.id, job?.status]);

  useEffect(() => {
    if (!detail) return;
    closeButton.current?.focus();
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setDetail(null); detailTrigger.current?.focus(); } };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [detail]);

  async function openDetail(row: InsiderRow, trigger: HTMLButtonElement) {
    detailTrigger.current = trigger;
    try { setDetail(await insiderGet<InsiderDetail>(`transactions/${encodeURIComponent(row.id)}`)); }
    catch (err) { setError(err instanceof Error ? err.message : 'Detail unavailable'); }
  }
  async function startSync() {
    setError(null);
    const parsed = archiveYears.trim() ? archiveYears.split(',').map(value => Number(value.trim())) : [];
    if (parsed.some(value => !Number.isInteger(value) || value < 1980 || value > new Date().getUTCFullYear() + 1)) {
      setError('Archive years must be comma-separated years.'); return;
    }
    try {
      const result = await insiderPost<{ jobId: string }>('sync', { mode: status?.hasData ? 'incremental' : 'bootstrap', archiveYears: parsed });
      setJob({ id: result.jobId, status: 'checking', mode: status?.hasData ? 'incremental' : 'bootstrap', expected_files: 0, completed_files: 0, rows: 0, invalid_rows: 0, detail: null, cancel_requested: 0 });
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not start sync'); }
  }
  async function cancelSync() {
    if (!job) return;
    try { await insiderPost(`sync/${job.id}/cancel`); } catch (err) { setError(err instanceof Error ? err.message : 'Could not cancel'); }
  }
  async function resumeSync() {
    if (!job) return;
    setError(null);
    try {
      await insiderPost('sync', { resumeJobId: job.id });
      setJob({ ...job, status: 'checking', detail: null, cancel_requested: 0 });
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not resume sync'); }
  }
  const active = job && ['checking', 'fetching', 'validating', 'committing'].includes(job.status);
  const stale = status?.freshness.stale;
  const chart = (summary?.timeline || []).slice(-31);
  const coverage = summary?.valueCoverage;

  return <section className="space-y-4" aria-label="Insider Activity">
    <header className="rounded-xl border border-slate-800 bg-[#0c111b] p-4 md:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><div className="text-[10px] uppercase tracking-[0.22em] text-amber-400">SEC ownership filings · LuxAlgo public data</div>
          <h1 className="mt-1 text-xl font-semibold text-white md:text-2xl">Insider Activity</h1>
          <p className="mt-1 text-xs text-slate-400">Reported corporate insider activity, with links to original filings.</p></div>
        <div className="flex gap-2"><button className={button} onClick={() => setRevisionTick(value => value + 1)}>Refresh cache</button>
          <button className={`${button} border-amber-700 text-amber-200`} onClick={startSync} disabled={Boolean(active)}>Sync data</button></div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3 text-xs">
        <span className={`rounded px-2 py-1 ${stale ? 'bg-amber-950 text-amber-300' : 'bg-emerald-950 text-emerald-300'}`}>{status ? stale ? 'Source stale / unknown' : 'Source within 72h' : 'Checking source'}</span>
        <span className="text-slate-400">Last upstream ingest: {status?.freshness.lastIngestedAt ? new Date(status.freshness.lastIngestedAt).toLocaleString() : 'unknown'}</span>
        <span className="text-slate-400">Manifest: {status?.freshness.manifestAt ? new Date(status.freshness.manifestAt).toLocaleString() : 'unknown'}</span>
        <span className="text-slate-400">Cached rows: {number(status?.rows)}</span>
        <span className="text-slate-400">Quarantined: {number(status?.quarantined)}</span>
      </div>
      {status?.hasData && <p className="mt-2 text-[11px] text-slate-500">Cached filing dates: {status.coverage.firstFiledAt || 'unknown'} to {status.coverage.lastFiledAt || 'unknown'} · {status.coverage.files.length} published files · Archive years: {status.coverage.archiveYears.join(', ') || 'none loaded'}</p>}
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="w-52 text-[11px] text-slate-400">Optional archive years, comma separated<input className={`${input} mt-1`} value={archiveYears} onChange={event => setArchiveYears(event.target.value)} placeholder="2024, 2025" /></label>
        {active && <div role="status" className="text-xs text-amber-200">{job.status} · {job.completed_files}/{job.expected_files || '?'} files · {number(job.rows)} rows {job.detail ? `· ${job.detail}` : ''}</div>}
        {active && <button className={button} onClick={cancelSync} disabled={Boolean(job.cancel_requested)}>Cancel sync</button>}
        {job && ['failed', 'cancelled', 'interrupted'].includes(job.status) && <button className={button} onClick={resumeSync}>Resume sync</button>}
        {job && !active && <span className="text-xs text-slate-400">Last sync: {job.status}{job.detail && job.status !== 'succeeded' ? ` · ${job.detail}` : ''}</span>}
      </div>
    </header>

    {error && <div role="alert" className="rounded-lg border border-rose-800 bg-rose-950/30 p-3 text-xs text-rose-200">{error}</div>}
    {loading && <p role="status" className="text-sm text-slate-400">Loading cached insider data…</p>}
    {!loading && status && !status.hasData && <div className="rounded-xl border border-slate-700 bg-slate-900/50 p-6 text-sm text-slate-300">No insider records loaded yet. Choose archive years if needed, then select <strong>Sync data</strong> to import the live snapshot.</div>}

    {status?.hasData && <>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
        <label className="text-[11px] text-slate-400">Scope<select className={`${input} mt-1`} value={filters.scope} onChange={event => update({ scope: event.target.value as 'ticker' | 'all' })}><option value="ticker">{ticker} only</option><option value="all">All issuers</option></select></label>
        <label className="text-[11px] text-slate-400">Date basis<select className={`${input} mt-1`} value={filters.dateBasis} onChange={event => update({ dateBasis: event.target.value as 'filed' | 'transacted' })}><option value="filed">Filing date</option><option value="transacted">Transaction date</option></select></label>
        <label className="text-[11px] text-slate-400">From<input type="date" className={`${input} mt-1`} value={filters.from} onChange={event => update({ from: event.target.value })} /></label>
        <label className="text-[11px] text-slate-400">To<input type="date" className={`${input} mt-1`} value={filters.to} onChange={event => update({ to: event.target.value })} /></label>
        <label className="text-[11px] text-slate-400">Activity<select className={`${input} mt-1`} value={filters.codes} onChange={event => update({ codes: event.target.value, derivative: event.target.value ? 'false' : 'all' })}><option value="P,S">P / S</option><option value="">All reported</option><option value="P">Purchases</option><option value="S">Sales</option></select></label>
        <label className="text-[11px] text-slate-400">Role<select className={`${input} mt-1`} value={filters.role} onChange={event => update({ role: event.target.value })}><option value="all">Any</option><option value="director">Director</option><option value="officer">Officer</option><option value="ten_pct">10% owner</option></select></label>
        <label className="text-[11px] text-slate-400">Ownership<select className={`${input} mt-1`} value={filters.ownership} onChange={event => update({ ownership: event.target.value })}><option value="all">Any</option><option value="direct">Direct</option><option value="indirect">Indirect</option></select></label>
        <label className="text-[11px] text-slate-400">Min reported value<input type="number" min="0" className={`${input} mt-1`} value={filters.minValue} onChange={event => update({ minValue: event.target.value })} placeholder="USD" /></label>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
        <button className={button} onClick={() => update({ from: isoDaysAgo(364), to: isoDaysAgo(0) })}>Past year</button>
        <button className={button} onClick={() => update({ from: '', to: '' })}>All cached dates</button>
        <label>Quality <select className="ml-1 rounded bg-slate-900 p-1" value={filters.quality} onChange={event => update({ quality: event.target.value })}><option value="all">All</option><option value="eligible">Metric eligible</option></select></label>
        <label>Derivative <select className="ml-1 rounded bg-slate-900 p-1" value={filters.derivative} onChange={event => update({ derivative: event.target.value })}><option value="all">Any</option><option value="false">No</option><option value="true">Yes</option></select></label>
        {filters.scope === 'all' && <span>Terminal ticker {ticker} is not filtering this all issuer view.</span>}
      </div>

      {summary && <>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
          {([['Purchases', number(summary.purchases)], ['Sales', number(summary.sales)], ['Unique buyers', number(summary.uniqueBuyers)],
            ['Purchase value', money(summary.purchaseValue)], ['Sale value', money(summary.saleValue)], ['Net reported', money(summary.netValue)],
            ['Value coverage', coverage?.total ? `${coverage.valued}/${coverage.total}` : '—'],
            ['Avg filing lag', summary.filingLag.averageDays == null ? '—' : `${summary.filingLag.averageDays} days`]] as [string, string][]).map(([label, value]) =>
            <div key={label} className="rounded-lg border border-slate-800 bg-slate-900/50 p-3"><div className="text-[10px] uppercase text-slate-500">{label}</div><div className="mt-1 text-sm font-semibold text-slate-100">{value}</div></div>)}</div>
        <p className="text-[11px] text-slate-500">P/S totals include only valid non-derivative P/A and S/D filings. Values cover priced rows only. Date basis: {filters.dateBasis}. Net is reported value, not exchange capital flow.</p>
      </>}

      <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="min-w-0 overflow-hidden rounded-xl border border-slate-800 bg-[#0c111b] p-4"><h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">Reported P/S activity by {filters.dateBasis} date</h2>
          {chart.length ? <div className="mt-4 h-52"><ResponsiveContainer width="100%" height="100%"><BarChart data={chart}><CartesianGrid stroke="#263244" vertical={false} /><XAxis dataKey="date" tick={{ fill: '#94a3b8', fontSize: 10 }} minTickGap={28} /><YAxis tick={{ fill: '#94a3b8', fontSize: 10 }} /><Tooltip contentStyle={{ background: '#0c111b', border: '1px solid #334155' }} /><Bar dataKey="purchases" fill="#34d399" isAnimationActive={false} /><Bar dataKey="sales" fill="#fb7185" isAnimationActive={false} /></BarChart></ResponsiveContainer></div> : <p className="mt-5 text-xs text-slate-500">No eligible P/S records in this range.</p>}</div>
        <div className="min-w-0 rounded-xl border border-slate-800 bg-[#0c111b] p-4"><h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">Top issuers · reported purchase value</h2>
          <div className="mt-3 max-h-52 space-y-1 overflow-auto">{issuers?.issuers.filter(item => item.purchases).slice(0, 10).map(item => item.ticker ? <button key={item.issuerCik} className="flex w-full justify-between gap-2 border-b border-slate-800 py-1 text-left text-xs hover:text-amber-300" onClick={() => onTickerChange(item.ticker!)}><span className="truncate">{item.ticker} <span className="text-slate-500">{item.uniqueBuyers} buyers</span></span><span className="shrink-0">{money(item.purchaseValue)}</span></button> : <div key={item.issuerCik} className="flex justify-between gap-2 border-b border-slate-800 py-1 text-xs text-slate-400"><span>{item.issuerCik} · {item.uniqueBuyers} buyers</span><span>{money(item.purchaseValue)}</span></div>)}
            {!issuers?.issuers.some(item => item.purchases) && <p className="text-xs text-slate-500">No eligible purchases.</p>}</div></div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-[#0c111b] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">Transactions</h2><p className="mt-1 text-[11px] text-slate-500">{number(list?.total)} rows in local coverage · {filters.dateBasis} date</p></div>
          <div className="flex gap-2"><label className="text-xs text-slate-400">Sort <select className="ml-1 rounded bg-slate-900 p-1" value={filters.sort} onChange={event => update({ sort: event.target.value })}><option value="date_desc">Newest</option><option value="date_asc">Oldest</option><option value="value_desc">Value</option></select></label>
            <a className={button} href={`/api/insider/export.csv?${filterQuery(filters, list?.dataRevision)}`} download>Export CSV</a></div></div>
        <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left text-xs"><thead className="text-[10px] uppercase text-slate-500"><tr>{['Filed','Transaction','Ticker','Issuer','Insider','Role','Code','Shares','Price','Reported value','Quality'].map(head => <th key={head} className="border-b border-slate-800 px-2 py-2">{head}</th>)}</tr></thead>
          <tbody>{list?.rows.map(row => <tr key={row.id} className="border-b border-slate-800/70 hover:bg-slate-900/60"><td className="px-2 py-2">{row.filed_at}</td><td className="px-2 py-2">{row.transacted_at || '—'}</td><td className="px-2 py-2">{row.ticker || row.issuer_cik}</td><td className="max-w-40 truncate px-2 py-2">{row.issuer_name}</td><td className="px-2 py-2"><button className="text-left text-amber-200 hover:underline" onClick={event => openDetail(row, event.currentTarget)}>{row.insider_name}</button></td><td className="px-2 py-2">{row.officer ? 'Officer' : row.director ? 'Director' : row.ten_pct ? '10% owner' : 'Other'}</td><td className={`px-2 py-2 ${row.code === 'P' ? 'text-emerald-300' : row.code === 'S' ? 'text-rose-300' : ''}`}>{row.code || '—'}</td><td className="px-2 py-2">{number(row.shares)}</td><td className="px-2 py-2">{money(row.price)}</td><td className="px-2 py-2">{money(row.notional)}</td><td className="px-2 py-2">{row.eligible ? 'Eligible' : row.exclusions.join(', ')}</td></tr>)}</tbody></table></div>
        {!loading && list?.rows.length === 0 && <p className="py-5 text-center text-xs text-slate-500">No rows in the selected range and local cache. Try a wider date range.</p>}
        <div className="mt-3 flex items-center justify-end gap-2 text-xs"><button className={button} disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 50))}>Previous</button><span className="text-slate-500">{list?.total ? `${offset + 1}–${Math.min(offset + 50, list.total)} / ${list.total}` : '0'}</span><button className={button} disabled={!list || offset + 50 >= list.total} onClick={() => setOffset(offset + 50)}>Next</button></div>
      </div>
    </>}

    {detail && <div className="fixed inset-0 z-50 flex justify-end bg-black/70" onMouseDown={event => { if (event.target === event.currentTarget) setDetail(null); }}>
      <aside role="dialog" aria-modal="true" aria-label="Insider filing detail" className="h-full w-full max-w-lg overflow-y-auto border-l border-slate-700 bg-[#0c111b] p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg text-white">{detail.record.insider_name}</h2><p className="text-xs text-slate-400">{detail.record.issuer_name} · {detail.record.ticker || detail.record.issuer_cik}</p></div><button ref={closeButton} className={button} onClick={() => { setDetail(null); detailTrigger.current?.focus(); }}>Close</button></div>
        <dl className="mt-5 grid grid-cols-2 gap-3 text-xs">{([['Form', detail.record.form_type], ['Accession', detail.record.accession], ['Transaction date', detail.record.transacted_at], ['Filing date', detail.record.filed_at], ['Code / direction', `${detail.record.code || '—'} / ${detail.record.direction || '—'}`], ['Ownership', detail.record.ownership], ['Shares', number(detail.record.shares)], ['Price per share', money(detail.record.price)], ['Reported value', money(detail.record.notional)], ['CIK', detail.record.insider_cik]] as [string, string | null][]).map(([label, value]) => <div key={label}><dt className="text-slate-500">{label}</dt><dd className="mt-1 break-words text-slate-200">{value || '—'}</dd></div>)}</dl>
        <div className="mt-5 border-t border-slate-800 pt-4 text-xs"><p className="text-slate-400">Metric status: {detail.record.eligible ? 'P/S eligible' : detail.record.exclusions.join(', ')}</p><p className="mt-2 text-slate-400">Observed revisions: {detail.revisions.length}</p>
          {safeSource(detail.record.source_url) && <a href={safeSource(detail.record.source_url)!} target="_blank" rel="noopener noreferrer" className="mt-3 inline-block text-amber-300 underline">Open original SEC filing ↗</a>}</div>
      </aside></div>}
  </section>;
}
