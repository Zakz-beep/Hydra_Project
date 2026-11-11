'use client';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { ChartLayout, readLayouts, workspaceKey, writeLayouts } from '../../lib/supercharts';
import styles from '../../components/supercharts/Supercharts.module.css';
const Chart = dynamic(() => import('../../components/bloomberg/TerminalChartPage'), { ssr: false, loading: () => <p className={styles.workspaceMessage} role="status">Opening chart workspace…</p> });

function Workspace() {
  const id = useSearchParams().get('layout');
  const [layout, setLayout] = useState<ChartLayout | null>(null), [error, setError] = useState('');
  useEffect(() => {
    try {
      setError(''); setLayout(null);
      const layouts = readLayouts(), selected = layouts.find(l => l.id === id);
      if (!selected) { setError('This layout is unavailable on this device. Create a layout from Supercharts.'); return; }
      setLayout(selected);
      try { writeLayouts(layouts.map(l => l.id === id ? { ...l, updatedAt: Date.now() } : l)); } catch { /* Chart remains usable when metadata cannot be saved. */ }
    } catch { setError('Saved layouts could not be read from this browser.'); }
  }, [id]);
  return <main className={styles.workspaceShell}><header className={styles.workspaceHeader}><Link href={`/supercharts${layout ? `?ticker=${encodeURIComponent(layout.ticker)}` : ''}`}><ArrowLeft size={16} />Supercharts</Link><span>Chart workspace · saved on this device</span></header>
    {error ? <p className={styles.workspaceMessage} role="alert">{error}</p> : layout ? <div className={styles.workspaceContent}><Chart key={layout.id} storageKey={workspaceKey(layout.id)} initialName={layout.name} ticker={layout.ticker} onTickerChange={ticker => setLayout(l => l ? { ...l, ticker } : l)} /></div> : <p className={styles.workspaceMessage} role="status">Loading layout…</p>}
  </main>;
}
export default function SuperchartWorkspacePage() { return <Suspense fallback={<p className={styles.workspaceMessage} role="status">Loading layout…</p>}><Workspace /></Suspense>; }
