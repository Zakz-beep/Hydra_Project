'use client';
import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { ChartCandlestick, FileSearch, Grid2X2, Home, Minus, Network, Plus, SlidersHorizontal, Square, TrendingUp, X } from 'lucide-react';
import SuperchartsHome from '../supercharts/SuperchartsHome';
import { type ChartLayout, workspaceKey } from '../../lib/supercharts';
import styles from './Desktop.module.css';

declare global { interface Window { vrpDesktop?: { platform: string; minimize(): Promise<void>; toggleMaximize(): Promise<void>; close(): Promise<void> } } }
const loading = () => <p className={styles.message} role="status">Opening workspace…</p>;
const Chart = dynamic(() => import('../bloomberg/TerminalChartPage'), { ssr: false, loading });
const Greeks = dynamic(() => import('../greeks/GreeksWorkspace'), { ssr: false, loading });
const Correlations = dynamic(() => import('../dcc/DCCDashboard'), { ssr: false, loading });
const Beta = dynamic(() => import('../beta/BetaDashboard'), { ssr: false, loading });
const Insider = dynamic(() => import('../insider/InsiderDashboard'), { ssr: false, loading });
const modules = [
  { id: 'chart', name: 'Chart', caption: 'Price & volume', icon: ChartCandlestick },
  { id: 'greeks', name: 'The Greeks', caption: 'Options exposure', icon: SlidersHorizontal },
  { id: 'correlations', name: 'Correlations', caption: 'DCC research', icon: Network },
  { id: 'beta', name: 'Beta', caption: 'Market sensitivity', icon: TrendingUp },
  { id: 'insider', name: 'Insider Activity', caption: 'SEC filings & ownership', icon: FileSearch },
] as const;
type Module = typeof modules[number]['id'];
type Tab = { id: string; module: Module; title: string; ticker: string; layout?: ChartLayout };

class WorkspaceBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <div className={styles.message} role="alert"><p>This workspace could not open.</p><button onClick={() => this.setState({ failed: false })}>Try again</button></div> : this.props.children; }
}

export default function DesktopShell() {
  const [tabs, setTabs] = useState<Tab[]>([]), [active, setActive] = useState('home');
  const [native, setNative] = useState(false), [windowError, setWindowError] = useState('');
  const content = useRef<HTMLElement>(null);
  useEffect(() => { setNative(Boolean(window.vrpDesktop)); }, []);
  function select(id: string) { setActive(id); requestAnimationFrame(() => { content.current?.focus({ preventScroll: true }); content.current?.scrollTo({ top: 0 }); }); }
  function open(module: Module, layout?: ChartLayout) {
    const id = layout ? `layout:${layout.id}` : module;
    if (!tabs.some(tab => tab.id === id)) setTabs(current => [...current, { id, module, layout, title: layout?.name ?? modules.find(item => item.id === module)!.name, ticker: layout?.ticker ?? 'SPY' }]);
    select(id);
  }
  function close(id: string) { setTabs(current => current.filter(tab => tab.id !== id)); if (active === id) select('home'); }
  async function nativeAction(action: 'minimize' | 'toggleMaximize' | 'close') {
    try { await window.vrpDesktop?.[action](); setWindowError(''); } catch { setWindowError('Window control failed. Use Alt+F4 to close the app.'); }
  }
  const tab = tabs.find(item => item.id === active);
  const changeTicker = (ticker: string) => setTabs(current => current.map(item => item.id === active ? { ...item, ticker } : item));
  return <div className={styles.shell}>
    <header className={styles.titlebar}>
      <span className={styles.wordmark}>VRP</span>
      <nav className={styles.tabs} aria-label="Desktop workspaces">
        <button className={active === 'home' ? styles.selected : ''} aria-current={active === 'home' ? 'page' : undefined} onClick={() => select('home')}><Home size={16} />New tab</button>
        {tabs.map(item => <div className={`${styles.tab} ${active === item.id ? styles.selected : ''}`} key={item.id}>
          <button aria-current={active === item.id ? 'page' : undefined} onClick={() => select(item.id)} title={item.title}>{item.title}</button>
          <button className={styles.closeTab} aria-label={`Close ${item.title}`} onClick={() => close(item.id)}><X size={14} /></button>
        </div>)}
      </nav>
      <button className={styles.launcher} aria-label="Open new workspace" title="Open new workspace" onClick={() => select('home')}><Plus size={18} /></button>
      <div className={styles.dragSpace} aria-hidden="true" />
      {native && <div className={styles.windowControls}>
        <button aria-label="Minimize window" onClick={() => nativeAction('minimize')}><Minus size={16} /></button>
        <button aria-label="Maximize or restore window" onClick={() => nativeAction('toggleMaximize')}><Square size={13} /></button>
        <button className={styles.closeWindow} aria-label="Close window" onClick={() => nativeAction('close')}><X size={18} /></button>
      </div>}
    </header>
    {windowError && <p role="alert" className={styles.message}>{windowError}</p>}
    <main ref={content} tabIndex={-1} className={styles.content} aria-label={tab?.title ?? 'Desktop home'}>
      {!tab ? <div className={styles.homeLayout}>
        <aside className={styles.homeNav}><div className={styles.homeNavHeading}><Grid2X2 size={20} aria-hidden="true" /><strong>Workspace</strong></div><nav aria-label="Research tools">
          {modules.map(({ id, name, caption, icon: Icon }) => <button key={id} aria-label={`${name} ${caption}`} onClick={() => open(id)} title={name}><Icon size={20} strokeWidth={1.5} aria-hidden="true" /><span>{name}<small>{caption}</small></span></button>)}
        </nav><p>VRP Desktop</p></aside>
        <div className={styles.homeLayouts}><SuperchartsHome desktop onOpenLayout={layout => open('chart', layout)} tools={<></>} /></div>
      </div> : <section className={tab.module === 'chart' ? styles.chartWorkspace : styles.workspace}>
        {tab.module !== 'chart' && <div className={styles.workspaceHeading}><h1>{tab.title}</h1><button onClick={() => select('home')}>All workspaces</button></div>}
        <WorkspaceBoundary key={tab.id}>
          {tab.module === 'chart' && <Chart desktop ticker={tab.ticker} onTickerChange={changeTicker} storageKey={workspaceKey(tab.layout?.id ?? 'desktop')} initialName={tab.title} />}
          {tab.module === 'greeks' && <Greeks ticker={tab.ticker} onTickerChange={changeTicker} />}
          {tab.module === 'correlations' && <Correlations />}
          {tab.module === 'beta' && <Beta />}
          {tab.module === 'insider' && <Insider ticker={tab.ticker} onTickerChange={changeTicker} />}
        </WorkspaceBoundary>
      </section>}
    </main>
  </div>;
}
