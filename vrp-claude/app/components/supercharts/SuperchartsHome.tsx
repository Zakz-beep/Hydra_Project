'use client';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Activity, Compass, Copy, EllipsisVertical, LayoutGrid, Pencil, Plus, Search, Star, Trash2, X, ArrowDownWideNarrow } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { ChartLayout, layoutUrl, readLayouts, workspaceKey, writeLayouts } from '../../lib/supercharts';
import type { TerminalPage } from '../../lib/terminal/commands';
import FeatureTiles from './FeatureTiles';
import LayoutDialog, { DialogAction } from './LayoutDialog';
import styles from './Supercharts.module.css';

const HyperliquidStockScanner = dynamic(() => import('./HyperliquidStockScanner'), {
  ssr: false,
  loading: () => <div role="status" className="rounded-xl border border-zinc-800 p-8 text-xs font-mono text-zinc-400">Memuat Hyperliquid HIP-3 Stock Scanner…</div>,
});

const HyperliquidBenchmarkScanner = dynamic(() => import('./HyperliquidBenchmarkScanner'), {
  ssr: false,
  loading: () => <div role="status" className="rounded-xl border border-zinc-800 p-8 text-xs font-mono text-zinc-400">Memuat RS & Beta Benchmark Screener…</div>,
});

export default function SuperchartsHome({ ticker = 'SPY', onNavigate, onOpenLayout, tools, desktop = false }: { ticker?: string; onNavigate?: (page: TerminalPage) => void; onOpenLayout?: (layout: ChartLayout) => void; tools?: ReactNode; desktop?: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<'layouts' | 'scanner' | 'benchmark'>('layouts');
  const [layouts, setLayouts] = useState<ChartLayout[]>([]), [ready, setReady] = useState(false);
  const [query, setQuery] = useState(''), [sort, setSort] = useState('recent'), [favorites, setFavorites] = useState(false);
  const [action, setAction] = useState<DialogAction | null>(null), [notice, setNotice] = useState('');
  const opener = useRef<HTMLElement | null>(null);
  const dialogWasOpen = useRef(false);
  useEffect(() => {
    const load = () => { try { setLayouts(readLayouts()); setNotice(''); } catch { setNotice('Saved layouts could not be read. Browser storage may be unavailable; existing chart data has been kept.'); } setReady(true); };
    load(); window.addEventListener('storage', load); return () => window.removeEventListener('storage', load);
  }, []);
  useLayoutEffect(() => {
    if (action) {
      dialogWasOpen.current = true;
      return;
    }
    if (dialogWasOpen.current) {
      dialogWasOpen.current = false;
      const target = opener.current?.isConnected ? opener.current : document.getElementById('create-superchart');
      target?.focus();
    }
  }, [action]);
  function openDialog(next: DialogAction) { opener.current = document.activeElement as HTMLElement; setAction(next); }
  function closeDialog() { setAction(null); }
  function persist(next: ChartLayout[]) { try { writeLayouts(next); setLayouts(next); setNotice(''); return true; } catch { setNotice('Could not save layouts. Browser storage may be full or unavailable.'); return false; } }
  function duplicate(layout: ChartLayout) {
    const copy = { ...layout, id: crypto.randomUUID(), name: `${layout.name.slice(0, 70)} (copy)`, updatedAt: Date.now(), favorite: false };
    try { const raw = localStorage.getItem(workspaceKey(layout.id)); if (raw) localStorage.setItem(workspaceKey(copy.id), JSON.stringify({ ...JSON.parse(raw), name: copy.name })); if (!persist([...layouts, copy])) localStorage.removeItem(workspaceKey(copy.id)); } catch { setNotice('Could not duplicate this layout.'); }
  }
  function submit(name: string) {
    if (!action) return false;
    try {
      if (action.kind === 'create') {
        const layout = { id: crypto.randomUUID(), name, ticker, interval: desktop ? '15m' : '1h', updatedAt: Date.now(), favorite: false };
        if (!persist([...layouts, layout])) return false;
        closeDialog(); if (onOpenLayout) onOpenLayout(layout); else router.push(layoutUrl(layout)); return true;
      }
      const layout = layouts.find(l => l.id === action.id); if (!layout) return false;
      if (action.kind === 'rename') {
        const raw = localStorage.getItem(workspaceKey(layout.id));
        if (raw) localStorage.setItem(workspaceKey(layout.id), JSON.stringify({ ...JSON.parse(raw), name }));
        if (!persist(layouts.map(l => l.id === layout.id ? { ...l, name } : l))) return false;
      } else if (action.kind === 'delete') {
        if (!persist(layouts.filter(l => l.id !== layout.id))) return false;
        localStorage.removeItem(workspaceKey(layout.id));
      }
      closeDialog(); return true;
    } catch { return false; }
  }
  const visible = layouts.filter(l => (!favorites || l.favorite) && `${l.name} ${l.ticker}`.toLowerCase().includes(query.toLowerCase())).sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : b.updatedAt - a.updatedAt);
  const navigate = (page: TerminalPage) => onNavigate ? onNavigate(page) : router.push(`/?${new URLSearchParams({ view: page, ticker })}`);
  return <div className={`${styles.home} ${desktop ? styles.desktop : ''}`}>
    <div className="mx-auto mb-3 flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 pt-3 sm:px-6">
      <div role="tablist" aria-label="Supercharts workspace modes" className="inline-flex max-w-full flex-wrap gap-1 rounded-lg border border-zinc-800 bg-zinc-950 p-1 font-mono text-xs">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'layouts'}
          onClick={() => setMode('layouts')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 cursor-pointer ${mode === 'layouts' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'}`}
        >
          <LayoutGrid size={13} />
          Chart Layouts
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'scanner'}
          onClick={() => setMode('scanner')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 cursor-pointer ${mode === 'scanner' ? 'border border-cyan-500/40 bg-cyan-500/15 text-cyan-200' : 'text-zinc-400 hover:text-zinc-200'}`}
        >
          <Activity size={13} />
          HIP-3 Stock Scanner
          <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">LIVE WS</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'benchmark'}
          onClick={() => setMode('benchmark')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 cursor-pointer ${mode === 'benchmark' ? 'border border-amber-500/40 bg-amber-500/15 text-amber-200' : 'text-zinc-400 hover:text-zinc-200'}`}
        >
          <Compass size={13} />
          RS & Beta Benchmark
          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">NDX / SPX</span>
        </button>
      </div>
    </div>

    {mode === 'scanner' ? (
      <div className="mx-auto w-full max-w-[1440px] px-4 pb-8 sm:px-6">
        <HyperliquidStockScanner onOpenLayout={onOpenLayout} desktop={desktop} />
      </div>
    ) : mode === 'benchmark' ? (
      <div className="mx-auto w-full max-w-[1440px] px-4 pb-8 sm:px-6">
        <HyperliquidBenchmarkScanner onOpenLayout={onOpenLayout} />
      </div>
    ) : (
    <>
    <section className={styles.layoutsSection} aria-labelledby="supercharts-title">
      <div className={styles.headingRow}><h1 id="supercharts-title">Supercharts</h1><div className={styles.searchTools}>
        <div className={styles.search}><Search size={20} /><input type="search" aria-label="Search layouts" placeholder="Search" value={query} onChange={e => setQuery(e.target.value)} />{query && <button aria-label="Clear search" onClick={() => setQuery('')}><X size={16} /></button>}</div>
        <details className={styles.sortMenu} onKeyDown={e => { if (e.key === 'Escape') { e.currentTarget.removeAttribute('open'); e.currentTarget.querySelector('summary')?.focus(); } }}><summary aria-label="Sort and filter layouts" title="Sort and filter layouts"><ArrowDownWideNarrow size={21} /></summary><div className={styles.menu}>
          <label htmlFor="layout-sort">Sort by</label><select id="layout-sort" value={sort} onChange={e => setSort(e.target.value)}><option value="recent">Recently opened</option><option value="name">Name A–Z</option></select>
          <label className={styles.checkbox}><input type="checkbox" checked={favorites} onChange={e => setFavorites(e.target.checked)} />Favorites only</label>
        </div></details>
      </div></div>
      {notice && <p role="alert" className={styles.notice}>{notice}</p>}
      <div className={styles.layoutGrid} aria-busy={!ready}>
        <button id="create-superchart" className={styles.createCard} onClick={() => openDialog({ kind: 'create' })}><Plus size={24} strokeWidth={1.3} /><span>Create new layout</span></button>
        {visible.map(layout => <article className={styles.layoutCard} key={layout.id}>
          <button className={`${styles.star} ${layout.favorite ? styles.starred : ''}`} aria-label={`Favorite ${layout.name}`} aria-pressed={layout.favorite} onClick={() => persist(layouts.map(l => l.id === layout.id ? { ...l, favorite: !l.favorite } : l))}><Star size={17} fill={layout.favorite ? 'currentColor' : 'none'} /></button>
          <Link href={layoutUrl(layout)} className={styles.layoutLink} title={layout.name} onClick={e => { persist(layouts.map(l => l.id === layout.id ? { ...l, updatedAt: Date.now() } : l)); if (onOpenLayout && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) { e.preventDefault(); onOpenLayout(layout); } }}><h2>{layout.name}</h2><p><span>{layout.ticker}</span> · {layout.interval === '1d' ? '1D' : layout.interval} · {layout.updatedAt ? new Date(layout.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' }) : 'Saved locally'}</p></Link>
          <details className={styles.cardMenu} onKeyDown={e => { if (e.key === 'Escape') { e.currentTarget.removeAttribute('open'); e.currentTarget.querySelector('summary')?.focus(); } }}><summary aria-label={`Layout actions for ${layout.name}`}><EllipsisVertical size={20} /></summary><div className={styles.menu}>
            <button onClick={e => { e.currentTarget.closest('details')?.removeAttribute('open'); openDialog({ kind: 'rename', id: layout.id, name: layout.name }); }}><Pencil size={15} />Rename</button>
            <button onClick={e => { e.currentTarget.closest('details')?.removeAttribute('open'); duplicate(layout); }}><Copy size={15} />Duplicate</button>
            <button onClick={e => { e.currentTarget.closest('details')?.removeAttribute('open'); openDialog({ kind: 'delete', id: layout.id, name: layout.name }); }}><Trash2 size={15} />Delete</button>
          </div></details>
        </article>)}
      </div>
      <p role="status" className={styles.layoutHint}>{!ready ? 'Loading layouts from this device…' : query || favorites ? `${visible.length} layout${visible.length === 1 ? '' : 's'} found` : layouts.length ? 'Your layouts, saved on this device.' : 'Create your first layout to start charting.'}</p>
    </section>
    {tools ?? <FeatureTiles onNavigate={navigate} onPreview={name => openDialog({ kind: 'preview', name })} />}
    {action && <LayoutDialog action={action} onClose={closeDialog} onSubmit={submit} />}
    </>
    )}
  </div>;
}
