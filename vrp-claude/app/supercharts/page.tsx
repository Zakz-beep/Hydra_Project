'use client';
import Link from 'next/link';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import SuperchartsHome from '../components/supercharts/SuperchartsHome';
import { normalizeTicker } from '../lib/terminal/commands';
import styles from '../components/supercharts/Supercharts.module.css';

function Landing() {
  const params = useSearchParams();
  const ticker = normalizeTicker(params.get('ticker') || 'SPY') || 'SPY';
  return <main><header className={styles.standaloneHeader}><Link href={`/?view=gp&ticker=${encodeURIComponent(ticker)}`}><ArrowLeft size={16} />Dashboard</Link><span className={styles.brand}>VRP / SUPERCHARTS</span></header><SuperchartsHome ticker={ticker} /></main>;
}
export default function SuperchartsPage() { return <Suspense fallback={<p className={styles.workspaceMessage} role="status">Opening Supercharts…</p>}><Landing /></Suspense>; }
