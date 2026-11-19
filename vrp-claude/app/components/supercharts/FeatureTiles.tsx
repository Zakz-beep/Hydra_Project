'use client';
import { ArrowUpRight, BriefcaseBusiness, CalendarDays, Globe2, LayoutGrid, LineChart, Newspaper, Target, TrendingUp } from 'lucide-react';
import type { TerminalPage } from '../../lib/terminal/commands';
import styles from './Supercharts.module.css';

const features = [
  { title: 'Screeners · Stocks', icon: Target, art: 'symbols', preview: 'Stock screener' },
  { title: 'Heatmaps · Stocks', icon: LayoutGrid, art: 'blocks', preview: 'Stock heatmap' },
  { title: 'Insider Activity', icon: CalendarDays, art: 'calendar', page: 'insider' },
  { title: 'News & Charts', icon: Newspaper, art: 'news', page: 'gp' },
  { title: 'Beta Sensitivity', icon: BriefcaseBusiness, art: 'rings', page: 'beta' },
  { title: 'Options Research', icon: TrendingUp, art: 'line', page: 'gex' },
  { title: 'Supercharts Studio', icon: LineChart, art: 'curve', page: 'gp' },
  { title: 'Market Correlation', icon: Globe2, art: 'globe', page: 'dcc' },
] as const;

export default function FeatureTiles({ onNavigate, onPreview }: { onNavigate: (page: TerminalPage) => void; onPreview: (name: string) => void }) {
  return <section className={styles.discover} aria-label="Explore research tools">
    <div className={styles.featureGrid}>{features.map(feature => <button key={feature.title} className={styles.feature}
      onClick={() => 'page' in feature ? onNavigate(feature.page) : onPreview(feature.preview)}>
      <div className={`${styles.art} ${styles[feature.art]}`} aria-hidden="true">
        {feature.art === 'symbols' && <div className={styles.symbolsRow}><span>A</span><span>NV</span><span>∞</span><span>G</span></div>}
        {feature.art === 'blocks' && <div className={styles.blocksGrid}>{['MSFT', 'AAPL', 'NVDA', 'META', 'GOOG', 'AMZN'].map(t => <span key={t}>{t}</span>)}</div>}
        {feature.art === 'calendar' && <div className={styles.calendarGrid}>{['9', '10', '11', '12', '13', '14', '15', '16'].map(t => <span key={t}>{t}</span>)}</div>}
        {feature.art === 'news' && <div className={styles.newsLines}>{[1, 2, 3, 4].map(n => <span key={n}>ϟ<i /></span>)}</div>}
        {(feature.art === 'line' || feature.art === 'curve') && <svg viewBox="0 0 300 160" preserveAspectRatio="none"><path d={feature.art === 'line' ? 'M0 116 L18 102 L32 115 L50 58 L62 79 L78 52 L94 88 L110 72 L130 92 L148 25 L165 57 L182 46 L199 87 L217 69 L235 97 L253 50 L270 70 L300 18' : 'M0 143 C50 140 30 5 90 26 S138 168 182 111 S240 65 300 0'} /><path d="M0 155 L300 25" /></svg>}
        <div className={styles.featureIcon}><feature.icon size={44} strokeWidth={1.65} /></div>
      </div>
      <div className={styles.featureLabel}><span>{feature.title}</span>{'preview' in feature ? <small>UI preview</small> : <ArrowUpRight size={15} />}</div>
    </button>)}</div>
  </section>;
}
