import { INTERVALS, type Workspace } from './chart-studio/types';
import { normalizeTicker } from './terminal/commands';

export const LAYOUTS_KEY = 'vrp.supercharts.layouts.v1';
export const LEGACY_KEY = 'vrp.chart-studio.v1';
export interface ChartLayout { id: string; name: string; ticker: string; interval: string; updatedAt: number; favorite: boolean }
export function workspaceKey(id: string) { return id === 'legacy' ? LEGACY_KEY : `vrp.supercharts.workspace.${id}`; }
export function readLayouts(): ChartLayout[] {
  const raw = localStorage.getItem(LAYOUTS_KEY);
  const parsed: unknown = raw ? JSON.parse(raw) : [];
  if (!Array.isArray(parsed)) throw new Error('Layout list could not be read. Existing chart data is still stored in this browser.');
  const layouts = parsed.filter((v): v is ChartLayout => Boolean(v && typeof v === 'object' &&
    typeof v.id === 'string' && /^(legacy|[a-f0-9-]{36})$/.test(v.id) &&
    typeof v.name === 'string' && v.name.length <= 80 && typeof v.ticker === 'string' && normalizeTicker(v.ticker) &&
    INTERVALS.includes(v.interval) && Number.isFinite(v.updatedAt) && typeof v.favorite === 'boolean'));
  const legacy = localStorage.getItem(LEGACY_KEY);
  if (legacy && !layouts.some(l => l.id === 'legacy')) {
    const w = JSON.parse(legacy) as Workspace;
    if (w.version === 1 && w.instrument?.symbol && INTERVALS.includes(w.interval)) {
      layouts.unshift({ id: 'legacy', name: typeof w.name === 'string' ? w.name.slice(0, 80) : 'Research workspace',
        ticker: chartTicker(w), interval: w.interval, updatedAt: 0, favorite: false });
    }
  }
  return layouts.map(l => {
    try {
      const rawWorkspace = localStorage.getItem(workspaceKey(l.id));
      const w = rawWorkspace ? JSON.parse(rawWorkspace) as Workspace : null;
      return w?.version === 1 && w.instrument?.symbol && INTERVALS.includes(w.interval)
        ? { ...l, name: typeof w.name === 'string' ? w.name.slice(0, 80) : l.name, ticker: chartTicker(w), interval: w.interval } : l;
    } catch { return l; }
  });
}
function chartTicker(w: Workspace) {
  return w.instrument.provider === 'hyperliquid' && !w.instrument.symbol.includes(':') ? `${w.instrument.symbol}USDT.P` : w.instrument.symbol;
}
export function writeLayouts(layouts: ChartLayout[]) { localStorage.setItem(LAYOUTS_KEY, JSON.stringify(layouts)); }
export function layoutUrl(layout: ChartLayout) {
  return `/supercharts/workspace?${new URLSearchParams({ layout: layout.id, ticker: layout.ticker })}`;
}
