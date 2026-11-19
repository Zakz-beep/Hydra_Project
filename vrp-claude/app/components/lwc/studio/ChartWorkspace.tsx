'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Settings2,
  PencilRuler,
  Activity,
  ArrowUpRight,
  Brush,
  Camera,
  ChevronDown,
  Crosshair,
  Database,
  Ellipsis,
  Eraser,
  Expand,
  EyeOff,
  Hash,
  Layers,
  List,
  LockKeyhole,
  Maximize2,
  Minus,
  Moon,
  MousePointer2,
  MoveUpRight,
  PanelRight,
  Pause,
  Play,
  Plus,
  RectangleHorizontal,
  Redo2,
  RefreshCw,
  Ruler,
  Save,
  Search,
  Shapes,
  SkipForward,
  Sun,
  Trash2,
  TrendingDown,
  TrendingUp,
  Type,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import StudioChart, { ChartHandle } from './StudioChart';
import SymbolPicker from './SymbolPicker';
import Inspector from './Inspector';
import GreeksInputPanel from './GreeksInputPanel';
import ChartSettings from './ChartSettings';
import IndicatorSettings from './IndicatorSettings';
import StudyLegend from './StudyLegend';
import { normalizeAppearance, appearanceDefaults, CLASSIC_APPEARANCE } from '../../../lib/chart-studio/appearance';
import { fetchGreeksInput, GreeksInput } from '../../../lib/chart-studio/greeksInput';
import MarketMicrostructure from './MarketMicrostructure';
import FootprintPanel from './FootprintPanel';
import OptionsMapPanel from './OptionsMapPanel';
import type { LevelLine } from '../../../lib/chart-studio/optionsMap';
import { VolumeProfile } from '../../../lib/chart-studio/orderflow';
import {
  ALPACA_FEEDS,
  Bar,
  Drawing,
  Instrument,
  Interval,
  INTERVALS,
  keyOf,
  Study,
  StudyResult,
  Tool,
  WATCHLIST,
  Workspace,
  seconds,
} from '../../../lib/chart-studio/types';
import {
  BUILTIN_INDICATORS,
  BuiltInIndicatorDef,
  calculateBuiltInStudy,
} from '../../../lib/chart-studio/builtInIndicators';
import { useMarket } from '../../../lib/chart-studio/useMarket';
import ExportHDModal from '../../bloomberg/ExportHDModal';
import WatermarkSettingsModal from '../../bloomberg/WatermarkSettingsModal';
import ChartWatermarkOverlay from '../../bloomberg/ChartWatermarkOverlay';
import { WatermarkConfig } from '../../../lib/chartExportEngine';
import './studio.css';

const defaultWatermark: WatermarkConfig = {
  enabled: true,
  userSignature: '@HydraQuant',
  showMetrics: true,
  opacity: 0.12,
  position: 'center',
  theme: 'bloomberg',
};

const STORAGE = 'vrp.chart-studio.v1';

const initial: Workspace = {
  version: 1,
  name: 'Research workspace',
  instrument: WATCHLIST[0],
  interval: '1h',
  drawings: {},
  studies: [
    {
      id: 'ema-20',
      name: 'EMA (Exponential Moving Average)',
      code: 'built_in:ema',
      params: { period: 20 },
      enabled: true,
      auto: false,
    },
    {
      id: 'orb-15',
      name: 'Opening Range Breakout (ORB)',
      code: 'built_in:orb',
      params: { rangeMinutes: 15 },
      enabled: true,
      auto: false,
    },
    {
      id: 'keltner-channel',
      name: 'Keltner Channel',
      code: 'built_in:keltner',
      params: { length: 20, multiplier: 2.0, atrLength: 10 },
      enabled: true,
      auto: false,
    },
  ],
  watchlist: WATCHLIST,
  light: false,
};

const TOOLS: [Tool, string, typeof Crosshair][] = [
  ['cursor', 'Select / move', MousePointer2],
  ['trend', 'Trendline', TrendingUp],
  ['ray', 'Ray', MoveUpRight],
  ['horizontal', 'Horizontal line', Minus],
  ['vertical', 'Vertical line', Plus],
  ['rectangle', 'Rectangle / zone', RectangleHorizontal],
  ['fib', 'Fibonacci retracement', Hash],
  ['brush', 'Freehand brush', Brush],
  ['text', 'Text note', Type],
  ['measure', 'Measure', Ruler],
  ['long', 'Long position', TrendingUp],
  ['short', 'Short position', TrendingDown],
  ['eraser', 'Eraser', Eraser],
];

function validWorkspace(value: unknown): value is Workspace {
  const w = value as Workspace;
  return Boolean(
    w &&
      w.version === 1 &&
      (!w.greeks ||
        (typeof w.greeks.enabled === 'boolean' &&
          typeof w.greeks.ticker === 'string' &&
          /^[A-Z0-9.^=-]{0,30}$/.test(w.greeks.ticker))) &&
      ['hyperliquid', 'yahoo', 'alpaca'].includes(w.instrument?.provider) &&
      (w.instrument?.provider !== 'alpaca' || !w.instrument.feed || ALPACA_FEEDS.includes(w.instrument.feed)) &&
      typeof w.instrument?.symbol === 'string' &&
      INTERVALS.includes(w.interval) &&
      Array.isArray(w.studies) &&
      w.studies.length <= 12 &&
      Array.isArray(w.watchlist) &&
      w.watchlist.length <= 100 &&
      w.drawings &&
      typeof w.drawings === 'object'
  );
}

export default function ChartWorkspace({
  onLegacy,
  initialInstrument,
  onInstrumentChange,
  storageKey = STORAGE,
  initialName,
  desktop = false,
}: {
  onLegacy?: () => void;
  initialInstrument?: Instrument;
  onInstrumentChange?: (i: Instrument) => void;
  storageKey?: string;
  initialName?: string;
  desktop?: boolean;
}) {
  const [workspace, setWorkspace] = useState<Workspace>(() => ({
    ...initial,
    ...(desktop ? { interval: '15m' as const, light: true, appearance: CLASSIC_APPEARANCE, studies: [] } : {}),
    ...(initialInstrument ? { instrument: initialInstrument } : {}),
    ...(initialName ? { name: initialName } : {}),
  }));
  const [hydrated, setHydrated] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [search, setSearch] = useState(false);
  const [inspector, setInspector] = useState(!desktop);
  const [tab, setTab] = useState('Markets');
  const [indicatorLibrary, setIndicatorLibrary] = useState(false);
  const [toolMenu, setToolMenu] = useState<number | null>(null);
  const toolGroups = [TOOLS.slice(1, 5), TOOLS.slice(5, 8), TOOLS.slice(8, 12)];
  const toolOpener = useRef<HTMLButtonElement | null>(null);
  const [settings, setSettings] = useState(false);
  const [studySettings, setStudySettings] = useState('');
  const settingsStudy = workspace.studies.find((s) => s.id === studySettings);
  const [stayInDrawing, setStayInDrawing] = useState(false);
  const appearance = useMemo(
    () => normalizeAppearance(workspace.appearance, workspace.light),
    [workspace.appearance, workspace.light]
  );
  const [tool, setTool] = useState<Tool>('cursor');
  const [color, setColor] = useState(desktop ? '#787b86' : '#eab86b');
  const [magnet, setMagnet] = useState(false);
  const [chartType, setChartType] = useState('candles');
  const [logScale, setLogScale] = useState(false);
  const [results, setResults] = useState<Record<string, StudyResult>>({});
  const [hover, setHover] = useState<Bar | null>(null);
  const [saveStatus, setSaveStatus] = useState('Local autosave');
  const [notice, setNotice] = useState('');
  const [greeksInfo, setGreeksInfo] = useState<GreeksInput | null>(null);
  const [greeksStatus, setGreeksStatus] = useState('');
  const [compare, setCompare] = useState('');
  const [compareInterval, setCompareInterval] = useState<Interval>('1d');
  const [showFootprint, setShowFootprint] = useState(false);
  const [footprintInterval, setFootprintInterval] = useState<Interval>('1m');
  const [showFlow, setShowFlow] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showOptionsMap, setShowOptionsMap] = useState(false);
  const [optionLines, setOptionLines] = useState<{ key: string; lines: LevelLine[] }>({ key: '', lines: [] });
  const [profile, setProfile] = useState<VolumeProfile | null>(null);
  const [visibleRange, setVisibleRange] = useState<{ from: number; to: number } | null>(null);
  const [replayTime, setReplayTime] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [exportHDOpen, setExportHDOpen] = useState(false);
  const [watermarkOpen, setWatermarkOpen] = useState(false);
  const [watermarkConfig, setWatermarkConfig] = useState<WatermarkConfig>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('vrp.watermark.config');
      if (saved) {
        try {
          return JSON.parse(saved);
        } catch {}
      }
    }
    return desktop ? { ...defaultWatermark, enabled: false, userSignature: '' } : defaultWatermark;
  });

  const handleWatermarkChange = (cfg: WatermarkConfig) => {
    setWatermarkConfig(cfg);
    if (typeof window !== 'undefined') {
      localStorage.setItem('vrp.watermark.config', JSON.stringify(cfg));
    }
  };

  const chart = useRef<ChartHandle>(null);
  const container = useRef<HTMLDivElement>(null);
  const importFile = useRef<HTMLInputElement>(null);
  const undo = useRef<Drawing[][]>([]);
  const redo = useRef<Drawing[][]>([]);
  const [, historyChanged] = useState(0);

  const { data, status, error } = useMarket(workspace.instrument, workspace.interval, refresh);
  const instrumentKey = keyOf(workspace.instrument);
  const context = `${instrumentKey}:${workspace.interval}:${replayTime ?? 'live'}:greeks:${
    workspace.greeks?.enabled ? workspace.greeks.ticker : ''
  }`;

  const receiveOptionLines = useCallback(
    (lines: LevelLine[]) => setOptionLines({ key: instrumentKey, lines }),
    [instrumentKey]
  );

  const bars = useMemo(
    () => (replayTime == null ? data?.bars || [] : (data?.bars || []).filter((b) => b.time <= replayTime)),
    [data?.bars, replayTime]
  );
  const drawings = workspace.drawings[instrumentKey] || [];
  const currentBar = hover || bars.at(-1);

  // ─── Real-Time Native Indicator Calculation Engine ───────────────────────
  useEffect(() => {
    if (!bars.length) {
      setResults({});
      return;
    }
    const nextResults: Record<string, StudyResult> = {};
    for (const s of workspace.studies) {
      if (s.enabled) {
        try {
          nextResults[s.id] = calculateBuiltInStudy(s, bars, context);
        } catch (e) {
          console.error(`Failed to calculate study ${s.name}:`, e);
        }
      }
    }
    setResults(nextResults);
  }, [bars, workspace.studies, context]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (validWorkspace(parsed)) {
          const restored =
            desktop && !parsed.appearance
              ? { ...parsed, light: true, appearance: CLASSIC_APPEARANCE }
              : parsed;
          setWorkspace(
            initialInstrument &&
              !(
                parsed.instrument.provider === 'alpaca' &&
                parsed.instrument.symbol === initialInstrument.symbol
              )
              ? { ...restored, instrument: initialInstrument }
              : restored
          );
          setChartType(parsed.chartType || 'candles');
          setLogScale(Boolean(parsed.logScale));
          setCompare(parsed.compare?.key || '');
          setCompareInterval(parsed.compare?.interval || '1d');
        } else {
          localStorage.setItem(`${storageKey}.recovery`, saved);
          setNotice('Unsupported saved workspace was backed up locally.');
        }
      }
    } catch {
      setNotice('Saved workspace could not be read. You can import a backup.');
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (desktop) return;
    const mq = window.matchMedia('(max-width: 900px)');
    const resize = () => setInspector(!mq.matches);
    resize();
    mq.addEventListener('change', resize);
    return () => mq.removeEventListener('change', resize);
  }, [desktop]);

  const save = useCallback(() => {
    try {
      const view = chart.current?.view();
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          ...workspace,
          chartType,
          logScale,
          compare: { key: compare, interval: compareInterval },
          viewport: view
            ? { ...view, key: `${keyOf(workspace.instrument)}:${workspace.interval}` }
            : workspace.viewport,
        })
      );
      setSaveStatus('Saved locally');
    } catch {
      setSaveStatus('Save failed');
      setNotice('Browser storage is full or unavailable. Export a workspace backup.');
    }
  }, [workspace, chartType, logScale, compare, compareInterval, storageKey]);

  const saveOnExit = useRef<(() => void) | null>(null);
  saveOnExit.current = hydrated ? save : null;
  useEffect(() => {
    if (!desktop) return;
    const flush = () => saveOnExit.current?.();
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      flush();
    };
  }, [desktop]);

  useEffect(() => {
    if (toolMenu != null) container.current?.querySelector<HTMLButtonElement>('.cs-tool-menu button')?.focus();
  }, [toolMenu]);

  useEffect(() => {
    if (!hydrated) return;
    setSaveStatus('Saving…');
    const t = setTimeout(save, 600);
    return () => clearTimeout(t);
  }, [workspace, hydrated, save]);

  useEffect(() => {
    setHover(null);
    setGreeksInfo(null);
    setGreeksStatus('');
    setTool('cursor');
  }, [context]);

  useEffect(() => {
    undo.current = [];
    redo.current = [];
    historyChanged((v) => v + 1);
  }, [instrumentKey]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 8000);
    return () => clearTimeout(t);
  }, [notice]);

  const changeDrawings = (next: Drawing[]) => {
    if (next.length > 500) {
      setNotice('Maximum 500 drawings per instrument. Remove an unused drawing.');
      return;
    }
    undo.current = [...undo.current.slice(-49), drawings];
    redo.current = [];
    setWorkspace((w) => ({ ...w, drawings: { ...w.drawings, [instrumentKey]: next } }));
  };

  const history = (direction: 'undo' | 'redo') => {
    const source = direction === 'undo' ? undo : redo;
    const target = direction === 'undo' ? redo : undo;
    const next = source.current.pop();
    if (next) {
      target.current.push(drawings);
      setWorkspace((w) => ({ ...w, drawings: { ...w.drawings, [instrumentKey]: next } }));
    }
  };

  const hotkeys = useRef({ history, save });
  hotkeys.current = { history, save };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,select,[contenteditable]')) return;
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const shortcuts: Record<string, Tool> = {
          t: 'trend',
          h: 'horizontal',
          v: 'vertical',
          r: 'rectangle',
        };
        const next = shortcuts[e.key.toLowerCase()];
        if (next) {
          e.preventDefault();
          setTool(next);
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && ['z', 'y', 's'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        if (e.key.toLowerCase() === 's') hotkeys.current.save();
        else hotkeys.current.history(e.key.toLowerCase() === 'y' || e.shiftKey ? 'redo' : 'undo');
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  useEffect(() => {
    if (initialInstrument)
      setWorkspace((w) =>
        keyOf(w.instrument) === keyOf(initialInstrument) ||
        (w.instrument.provider === 'alpaca' && w.instrument.symbol === initialInstrument.symbol)
          ? w
          : { ...w, instrument: initialInstrument }
      );
  }, [initialInstrument]);

  function chooseInstrument(i: Instrument) {
    const next = {
      ...workspace,
      instrument: i,
      watchlist: workspace.watchlist.some((v) => keyOf(v) === keyOf(i))
        ? workspace.watchlist
        : [...workspace.watchlist, i],
    };
    setReplayTime(null);
    setPlaying(false);
    setWorkspace(next);
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({ ...next, chartType, logScale, compare: { key: compare, interval: compareInterval } })
      );
    } catch {
      setNotice('Workspace could not be saved locally.');
    }
    if (i.symbol !== workspace.instrument.symbol || i.provider !== workspace.instrument.provider)
      onInstrumentChange?.(i);
  }

  function changeStudy(study: Study) {
    setWorkspace((w) => ({ ...w, studies: w.studies.map((s) => (s.id === study.id ? study : s)) }));
  }

  function addBuiltInStudy(def: BuiltInIndicatorDef) {
    if (workspace.studies.length >= 12) {
      setNotice('Maximum 12 indicators per workspace');
      return;
    }
    const s: Study = {
      id: `${def.id}-${Date.now()}`,
      name: def.name,
      code: `built_in:${def.id}`,
      params: { ...def.defaultParams },
      enabled: true,
      auto: false,
    };
    setWorkspace((w) => ({ ...w, studies: [...w.studies, s] }));
    setNotice(`Added ${def.name}`);
  }

  async function addGreeksTemplate(file: string, name: string) {
    try {
      const r = await fetch(`/chart-studio/indicators/${file}`);
      if (!r.ok) throw new Error('Indicator template unavailable');
      const code = await r.text();
      const s: Study = {
        id: crypto.randomUUID(),
        name,
        code,
        params: {},
        enabled: true,
        auto: false,
      };
      setWorkspace((w) => ({ ...w, studies: [...w.studies, s] }));
    } catch (e) {
      setNotice(String(e));
    }
  }

  const stepReplay = useCallback(() => {
    if (!data || replayTime == null) return;
    const next = data.bars.find((b) => b.time > replayTime);
    if (next) setReplayTime(next.time);
    else setPlaying(false);
  }, [data, replayTime]);

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(stepReplay, 1000);
    return () => clearInterval(t);
  }, [playing, stepReplay]);

  const exportWorkspace = () => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(workspace, null, 2)], { type: 'application/json' })
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'chart-workspace.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const screenshot = async () => {
    try {
      const url = await chart.current?.image();
      if (url) {
        const a = document.createElement('a');
        a.href = url;
        a.download = `${workspace.instrument.symbol}-chart.png`;
        a.click();
      }
    } catch {
      setNotice('Chart image export failed. Please retry.');
    }
  };

  const fmt = (v?: number) =>
    v == null
      ? '—'
      : v.toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) < 1 ? 6 : 2 });
  const delta = currentBar ? currentBar.close - currentBar.open : 0;
  const changeInterval = (i: Interval) => {
    setReplayTime(null);
    setPlaying(false);
    if (showFootprint) setFootprintInterval(i);
    else setWorkspace((w) => ({ ...w, interval: i }));
  };

  const toggleReplay = () => {
    if (replayTime == null && data?.bars.length)
      setReplayTime(data.bars[Math.max(0, data.bars.length - 60)].time);
    else {
      setReplayTime(null);
      setPlaying(false);
    }
  };

  const pickTool = (next: Tool) => {
    setTool(next);
    setToolMenu(null);
    toolOpener.current?.focus();
  };

  const openPanel = (next: string) => {
    setInspector(tab === next ? !inspector : true);
    setTab(next);
  };

  const range = (duration: number) => {
    chart.current?.range(duration);
    if (bars.length && bars.at(-1)!.time - bars[0].time < duration)
      setNotice('Range limited to loaded history.');
  };

  return (
    <div
      className={`chart-studio ${desktop ? 'cs-desktop' : ''} ${workspace.light ? 'cs-light' : ''} ${
        showFootprint ? 'cs-footprint-mode' : ''
      } ${!inspector ? 'cs-no-inspector' : ''}`}
      ref={container}
      style={
        {
          '--cs-canvas': appearance.background,
          '--cs-canvas-text': appearance.text,
          '--cs-up': appearance.up,
          '--cs-down': appearance.down,
        } as React.CSSProperties
      }
    >
      {desktop && (
        <>
          <div className="cs-desktop-toolbar" role="toolbar" aria-label="Chart controls">
            <div className="cs-desktop-controls">
              <button
                className="cs-symbol-button"
                aria-label={`Search symbols: ${workspace.instrument.symbol}`}
                onClick={() => setSearch(true)}
              >
                <Search size={16} />
                <strong>{workspace.instrument.symbol}</strong>
                <ChevronDown size={13} />
              </button>
              <div className="cs-divider" />
              <div className="cs-timeframes" aria-label="Chart timeframe">
                {INTERVALS.map((i) => (
                  <button
                    key={i}
                    aria-label={`Timeframe ${i}`}
                    aria-pressed={i === (showFootprint ? footprintInterval : workspace.interval)}
                    onClick={() => changeInterval(i)}
                  >
                    {i}
                  </button>
                ))}
              </div>
              <div className="cs-divider" />
              <select
                aria-label="Chart type"
                value={chartType}
                onChange={(e) => setChartType(e.target.value)}
              >
                <option value="candles">Candles</option>
                <option value="bars">OHLC bars</option>
                <option value="line">Line</option>
                <option value="area">Area</option>
              </select>
              <button aria-label="Add indicators" onClick={() => setIndicatorLibrary(true)}>
                <Activity size={18} />
                <span>Indicators</span>
              </button>
              <button
                disabled={!data?.bars.length}
                aria-label="Toggle bar replay"
                aria-pressed={replayTime != null}
                onClick={toggleReplay}
              >
                <SkipForward size={18} />
                <span>Replay</span>
              </button>
              <button
                disabled={!undo.current.length}
                aria-label="Undo drawing"
                onClick={() => history('undo')}
              >
                <Undo2 size={18} />
              </button>
              <button
                disabled={!redo.current.length}
                aria-label="Redo drawing"
                onClick={() => history('redo')}
              >
                <Redo2 size={18} />
              </button>
            </div>
            <div className="cs-desktop-actions">
              <input
                aria-label="Workspace name"
                value={workspace.name}
                maxLength={60}
                onChange={(e) => setWorkspace((w) => ({ ...w, name: e.target.value }))}
              />
              <button aria-label="Save layout" title={saveStatus} onClick={save}>
                <Save size={17} />
              </button>
              <button aria-label="Chart settings" onClick={() => setSettings(true)}>
                <Settings2 size={18} />
              </button>
              <button aria-label="Export chart image" onClick={() => void screenshot()}>
                <Camera size={18} />
              </button>
              <details
                className="cs-more"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.currentTarget.open = false;
                    e.currentTarget.querySelector('summary')?.focus();
                  }
                }}
              >
                <summary aria-label="More chart tools" title="More chart tools">
                  <Ellipsis size={20} />
                </summary>
                <div
                  className="cs-more-menu"
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest('button'))
                      e.currentTarget.closest('details')?.removeAttribute('open');
                  }}
                >
                  <button onClick={() => setRefresh((v) => v + 1)}>
                    <RefreshCw size={16} />
                    Refresh market data
                  </button>
                  <button
                    aria-pressed={showFlow}
                    onClick={() => {
                      setShowFlow(!showFlow);
                    }}
                  >
                    <Activity size={16} />
                    Order flow
                  </button>
                  <button
                    aria-pressed={showProfile}
                    onClick={() => setShowProfile(!showProfile)}
                  >
                    <Hash size={16} />
                    Volume profile
                  </button>
                  <button
                    aria-pressed={showFootprint}
                    onClick={() => {
                      setShowFootprint(!showFootprint);
                      if (!showFootprint) {
                        setShowFlow(false);
                        setShowProfile(false);
                      }
                    }}
                  >
                    <Hash size={16} />
                    Footprint
                  </button>
                  <button
                    aria-pressed={showOptionsMap}
                    onClick={() => {
                      setShowOptionsMap((v) => !v);
                    }}
                  >
                    <Layers size={16} />
                    Options Map
                  </button>
                  <button
                    aria-pressed={Boolean(workspace.greeks?.enabled)}
                    onClick={() =>
                      setWorkspace((w) => ({
                        ...w,
                        greeks: {
                          enabled: !w.greeks?.enabled,
                          ticker:
                            w.greeks?.ticker ||
                            (w.instrument.provider === 'yahoo' ||
                            w.instrument.provider === 'alpaca' ||
                            w.instrument.symbol.includes(':')
                              ? w.instrument.symbol.split(':').at(-1)!
                              : 'SPY'),
                        },
                      }))
                    }
                  >
                    <Activity size={16} />
                    The Greeks input
                  </button>
                  <button
                    onClick={() =>
                      setWorkspace((w) => ({
                        ...w,
                        light: !w.light,
                        appearance: appearanceDefaults(!w.light),
                      }))
                    }
                  >
                    {workspace.light ? <Moon size={16} /> : <Sun size={16} />}
                    Switch canvas theme
                  </button>
                  <button onClick={exportWorkspace}>
                    <ArrowUpRight size={16} />
                    Export workspace backup
                  </button>
                  <button onClick={() => importFile.current?.click()}>
                    <Upload size={16} />
                    Import workspace backup
                  </button>
                  <button
                    onClick={() => {
                      if (document.fullscreenElement) void document.exitFullscreen();
                      else
                        void container.current
                          ?.requestFullscreen()
                          .catch(() => setNotice('Fullscreen is unavailable'));
                    }}
                  >
                    <Maximize2 size={16} />
                    Fullscreen chart
                  </button>
                </div>
              </details>
            </div>
          </div>
          <nav className="cs-desktop-drawings" aria-label="Drawing tools">
            <button
              aria-label="Select / move"
              title="Select / move"
              aria-pressed={tool === 'cursor'}
              onClick={() => pickTool('cursor')}
            >
              <Crosshair size={21} />
            </button>
            {toolGroups.map((group, i) => {
              const labels = ['Line tools', 'Shapes and Fibonacci', 'Annotations and positions'];
              const Icon = i === 0 ? TrendingUp : i === 1 ? Shapes : Type;
              return (
                <button
                  key={i}
                  aria-label={labels[i]}
                  title={labels[i]}
                  aria-expanded={toolMenu === i}
                  aria-controls="desktop-drawing-menu"
                  aria-pressed={group.some(([id]) => id === tool)}
                  onClick={(e) => {
                    toolOpener.current = e.currentTarget;
                    setToolMenu(toolMenu === i ? null : i);
                  }}
                >
                  <Icon size={21} />
                  <ChevronDown size={9} />
                </button>
              );
            })}
            <button
              aria-label="Eraser"
              title="Eraser"
              aria-pressed={tool === 'eraser'}
              onClick={() => pickTool('eraser')}
            >
              <Eraser size={21} />
            </button>
            <div className="cs-rail-separator" />
            <label title="Drawing color">
              <input
                type="color"
                aria-label="Drawing color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
              />
            </label>
            <button
              title="Snap to OHLC"
              aria-label="Snap to OHLC"
              aria-pressed={magnet}
              onClick={() => setMagnet(!magnet)}
            >
              <Crosshair size={19} />
            </button>
            <button
              title="Stay in drawing mode"
              aria-label="Stay in drawing mode"
              aria-pressed={stayInDrawing}
              onClick={() => setStayInDrawing(!stayInDrawing)}
            >
              <PencilRuler size={19} />
            </button>
            <button
              title="Hide all drawings"
              aria-label="Hide all drawings"
              disabled={!drawings.length}
              aria-pressed={Boolean(drawings.length && drawings.every((d) => d.hidden))}
              onClick={() =>
                changeDrawings(
                  drawings.map((d) => ({ ...d, hidden: !drawings.every((d) => d.hidden) }))
                )
              }
            >
              <EyeOff size={21} />
            </button>
            <button
              title="Lock all drawings"
              aria-label="Lock all drawings"
              disabled={!drawings.length}
              aria-pressed={Boolean(drawings.length && drawings.every((d) => d.locked))}
              onClick={() =>
                changeDrawings(
                  drawings.map((d) => ({ ...d, locked: !drawings.every((d) => d.locked) }))
                )
              }
            >
              <LockKeyhole size={21} />
            </button>
            <div className="cs-rail-separator" />
            <button
              title="Remove unlocked drawings"
              aria-label="Remove unlocked drawings"
              disabled={!drawings.some((d) => !d.locked)}
              onClick={() => changeDrawings(drawings.filter((d) => d.locked))}
            >
              <Trash2 size={20} />
            </button>
          </nav>
          {toolMenu != null && (
            <div
              id="desktop-drawing-menu"
              className="cs-tool-menu"
              role="group"
              aria-label="Choose drawing tool"
              style={{ top: 44 + (toolMenu + 1) * 44 }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setToolMenu(null);
                  toolOpener.current?.focus();
                }
              }}
            >
              {toolGroups[toolMenu].map(([id, label, Icon]) => (
                <button key={id} aria-pressed={tool === id} onClick={() => pickTool(id)}>
                  <Icon size={18} />
                  {label}
                </button>
              ))}
            </div>
          )}
          <nav className="cs-desktop-widgets" aria-label="Chart panels">
            {(
              [
                ['Markets', 'Watchlist', List],
                ['Studies', 'Indicator list', Activity],
                ['Objects', 'Object tree', Layers],
                ['Data', 'Data provenance', Database],
              ] as const
            ).map(([next, label, Icon]) => (
              <button
                key={next}
                aria-label={label}
                title={label}
                aria-pressed={inspector && tab === next}
                onClick={() => openPanel(next)}
              >
                <Icon size={21} />
              </button>
            ))}
          </nav>
        </>
      )}

      <header className="cs-top-bar">
        <div className="cs-top-left">
          <div className="cs-brand-compact" title="SUPERCHARTS">
            <span className="cs-brand-mark">
              <Activity size={16} />
            </span>
            <strong className="cs-brand-title">SUPERCHARTS</strong>
          </div>

          <button className="cs-symbol-button" onClick={() => setSearch(true)} title="Search symbol">
            <Search size={14} />
            <strong>{workspace.instrument.symbol}</strong>
            <span className="cs-provider-badge">
              {workspace.instrument.provider === 'hyperliquid'
                ? 'PERP'
                : workspace.instrument.provider === 'alpaca'
                ? (workspace.instrument.feed || 'iex').toUpperCase()
                : 'YF'}
            </span>
            <ChevronDown size={12} />
          </button>

          <div className="cs-divider" />

          <div className="cs-timeframes">
            {INTERVALS.map((i) => (
              <button
                key={i}
                className={i === (showFootprint ? footprintInterval : workspace.interval) ? 'active' : ''}
                onClick={() => {
                  setReplayTime(null);
                  setPlaying(false);
                  if (showFootprint) setFootprintInterval(i);
                  else setWorkspace((w) => ({ ...w, interval: i }));
                }}
              >
                {i}
              </button>
            ))}
          </div>

          <div className="cs-divider" />

          <select
            aria-label="Chart type"
            value={chartType}
            onChange={(e) => setChartType(e.target.value)}
            className="cs-select-compact"
          >
            <option value="candles">Candles</option>
            <option value="bars">Bars</option>
            <option value="line">Line</option>
            <option value="area">Area</option>
          </select>

          <button
            className="cs-btn-pill"
            onClick={() => setIndicatorLibrary(true)}
            title="Built-in Indicators (EMA, RSI, Keltner, ORB, etc.)"
          >
            <Activity size={14} />
            <span>Indicators</span>
            {workspace.studies.filter((s) => s.enabled).length > 0 && (
              <span className="cs-count-badge">
                {workspace.studies.filter((s) => s.enabled).length}
              </span>
            )}
          </button>
        </div>

        <div className="cs-top-right">
          <button
            disabled={!data?.bars.length}
            onClick={() => {
              if (replayTime == null && data?.bars.length)
                setReplayTime(data.bars[Math.max(0, data.bars.length - 60)].time);
              else {
                setReplayTime(null);
                setPlaying(false);
              }
            }}
            className={`cs-btn-tool ${replayTime != null ? 'active' : ''}`}
            title="Replay"
          >
            <Play size={13} />
            <span>Replay</span>
          </button>

          <button
            className={`cs-btn-tool ${workspace.greeks?.enabled ? 'active' : ''}`}
            onClick={() =>
              setWorkspace((w) => ({
                ...w,
                greeks: {
                  enabled: !w.greeks?.enabled,
                  ticker:
                    w.greeks?.ticker ||
                    (w.instrument.provider === 'yahoo' ||
                    w.instrument.provider === 'alpaca' ||
                    w.instrument.symbol.includes(':')
                      ? w.instrument.symbol.split(':').at(-1)!
                      : 'SPY'),
                },
              }))
            }
            title="Toggle Greeks Analysis"
          >
            Greeks
          </button>

          <button
            className={`cs-btn-tool ${showOptionsMap ? 'active' : ''}`}
            onClick={() => setShowOptionsMap((v) => !v)}
            title="Toggle Options Map"
          >
            Options
          </button>

          <button
            className={`cs-btn-tool ${showProfile ? 'active' : ''}`}
            onClick={() => setShowProfile((v) => !v)}
            title="Volume Profile"
          >
            VP
          </button>

          <button
            className={`cs-btn-tool ${showFootprint ? 'active' : ''}`}
            onClick={() => {
              setShowFootprint(!showFootprint);
              if (!showFootprint) {
                setShowFlow(false);
                setShowProfile(false);
              }
            }}
            title="Footprint"
          >
            FP
          </button>

          <div className="cs-divider" />

          <button
            onClick={() => setSettings(true)}
            title="Chart settings"
            aria-label="Chart settings"
            className="cs-icon-btn"
          >
            <Settings2 size={16} />
          </button>

          <button
            onClick={save}
            title="Save workspace"
            aria-label="Save workspace"
            className="cs-icon-btn"
          >
            <Save size={15} />
          </button>

          <button
            onClick={() =>
              setWorkspace((w) => ({ ...w, light: !w.light, appearance: appearanceDefaults(!w.light) }))
            }
            title="Toggle light/dark theme"
            aria-label="Toggle theme"
            className="cs-icon-btn"
          >
            {workspace.light ? <Moon size={15} /> : <Sun size={15} />}
          </button>

          <button
            title="Fullscreen chart workspace"
            aria-label="Fullscreen chart workspace"
            className="cs-icon-btn cs-hide-mobile"
            onClick={() => {
              if (document.fullscreenElement) void document.exitFullscreen();
              else
                void container.current
                  ?.requestFullscreen()
                  .catch(() => setNotice('Fullscreen is unavailable in this browser'));
            }}
          >
            <Maximize2 size={15} />
          </button>

          <button
            className={`cs-mobile-inspector cs-icon-btn ${inspector ? 'active' : ''}`}
            aria-label="Toggle inspector"
            onClick={() => setInspector(!inspector)}
            title="Toggle inspector panel"
          >
            <PanelRight size={15} />
          </button>
        </div>
      </header>

      <div className="cs-main">
        <nav className="cs-drawing-toolbar" aria-label="Drawing tools">
          {TOOLS.map(([id, label, Icon], i) => (
            <button
              key={id}
              title={
                label +
                (({
                  trend: ' (Alt T)',
                  horizontal: ' (Alt H)',
                  vertical: ' (Alt V)',
                  rectangle: ' (Alt R)',
                } as Record<string, string>)[id] || '')
              }
              aria-label={label}
              aria-pressed={tool === id}
              className={`${tool === id ? 'active' : ''} ${
                i === 6 || i === 10 ? 'cs-tool-separated' : ''
              }`}
              onClick={() => setTool(id)}
            >
              <Icon size={19} />
            </button>
          ))}
          <div className="cs-tool-separated">
            <input
              type="color"
              aria-label="Drawing color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
            />
          </div>
          <button
            className={magnet ? 'active' : ''}
            title="Snap to OHLC"
            aria-label="Snap to OHLC"
            aria-pressed={magnet}
            onClick={() => setMagnet(!magnet)}
          >
            <Crosshair size={18} />
          </button>
          <button
            aria-label="Stay in drawing mode"
            aria-pressed={stayInDrawing}
            title="Stay in drawing mode"
            onClick={() => setStayInDrawing(!stayInDrawing)}
          >
            <PencilRuler size={18} />
          </button>
          <button
            disabled={!undo.current.length}
            title="Undo (Ctrl Z)"
            aria-label="Undo drawing"
            onClick={() => history('undo')}
          >
            <Undo2 size={17} />
          </button>
          <button
            disabled={!redo.current.length}
            title="Redo (Ctrl Shift Z)"
            aria-label="Redo drawing"
            onClick={() => history('redo')}
          >
            <Redo2 size={17} />
          </button>
        </nav>

        <main className="cs-center">
          {showFootprint && (
            <FootprintPanel
              interval={seconds(footprintInterval)}
              onIntervalChange={(n) =>
                setFootprintInterval(INTERVALS.find((i) => seconds(i) === n) || '1m')
              }
              key={instrumentKey}
              instrument={workspace.instrument}
              light={workspace.light}
              replay={replayTime != null}
            />
          )}

          <div className="cs-chart-stage" style={{ display: showFootprint ? 'none' : undefined }}>
            {/* Floating TradingView HUD (OHLC + Study Legend) */}
            <div className="cs-chart-floating-hud">
              <div className="cs-hud-ohlc-line">
                <span className="cs-hud-sym">{workspace.instrument.symbol}</span>
                <span className="cs-hud-int">{workspace.interval}</span>
                {(['open', 'high', 'low', 'close'] as const).map((k) => (
                  <span key={k} className="cs-hud-ohlc-item">
                    <small>{k[0].toUpperCase()}</small>
                    <b className={delta >= 0 ? 'cs-positive' : 'cs-negative'}>
                      {fmt(currentBar?.[k])}
                    </b>
                  </span>
                ))}
                <span className={`cs-hud-ohlc-item ${delta >= 0 ? 'cs-positive' : 'cs-negative'}`}>
                  {delta >= 0 ? '+' : ''}
                  {fmt(delta)}{' '}
                  {currentBar?.open ? `(${((100 * delta) / currentBar.open).toFixed(2)}%)` : ''}
                </span>
                <span className={`cs-feed-status ${error ? 'cs-error' : ''}`}>
                  <span className="cs-status-dot" />
                  {replayTime != null ? 'REPLAY' : status}
                </span>
              </div>

              <StudyLegend
                studies={workspace.studies}
                results={results}
                onSettings={setStudySettings}
                onChange={changeStudy}
                onRemove={(id) =>
                  setWorkspace((w) => ({
                    ...w,
                    studies: w.studies.filter((s) => s.id !== id),
                  }))
                }
              />
            </div>

            <StudioChart
              desktop={desktop}
              levels={
                showOptionsMap && replayTime == null && optionLines.key === instrumentKey
                  ? optionLines.lines
                  : undefined
              }
              appearance={appearance}
              intervalSeconds={seconds(workspace.interval)}
              stayInDrawing={stayInDrawing}
              ref={chart}
              profile={showProfile ? profile : null}
              onVisibleRange={setVisibleRange}
              viewport={workspace.viewport}
              bars={bars}
              instrumentKey={`${instrumentKey}:${workspace.interval}`}
              light={workspace.light}
              chartType={chartType}
              logScale={logScale}
              studies={workspace.studies}
              results={results}
              drawings={drawings}
              tool={tool}
              color={color}
              magnet={magnet}
              onDrawings={changeDrawings}
              onTool={setTool}
              onCrosshair={setHover}
            />

            {!bars.length && (
              <div className="cs-chart-empty">
                <Activity size={28} />
                <h2>{error ? 'Market data unavailable' : 'Connecting your market'}</h2>
                <p>{error || 'Loading candles and preparing your workspace…'}</p>
                {error && <button onClick={() => setRefresh((v) => v + 1)}>Retry connection</button>}
              </div>
            )}

            <ChartWatermarkOverlay
              ticker={workspace.instrument.symbol}
              interval={workspace.interval}
              provider={workspace.instrument.provider}
              config={watermarkConfig}
            />

            {desktop && bars.length > 0 && (
              <div className="cs-favorite-tools" role="toolbar" aria-label="Quick drawing tools">
                {TOOLS.filter(([id]) =>
                  ['trend', 'horizontal', 'rectangle', 'long', 'measure'].includes(id)
                ).map(([id, label, Icon]) => (
                  <button
                    key={id}
                    title={label}
                    aria-label={label}
                    aria-pressed={tool === id}
                    onClick={() => pickTool(id)}
                  >
                    <Icon size={19} />
                  </button>
                ))}
              </div>
            )}
          </div>

          {replayTime != null && (
            <div className="cs-replay">
              <button onClick={() => setPlaying(!playing)} aria-label={playing ? 'Pause replay' : 'Play replay'}>
                {playing ? <Pause size={14} /> : <Play size={14} />}
              </button>
              <button onClick={stepReplay} aria-label="Next replay candle">
                <SkipForward size={14} />
              </button>
              <span>REPLAY</span>
              <input
                aria-label="Replay position"
                type="range"
                min={0}
                max={Math.max(0, (data?.bars.length || 1) - 1)}
                value={Math.max(
                  0,
                  data?.bars.findIndex((b) => b.time === replayTime) || 0
                )}
                onChange={(e) => {
                  setPlaying(false);
                  const b = data?.bars[Number(e.target.value)];
                  if (b) setReplayTime(b.time);
                }}
              />
              <time>{new Date(replayTime * 1000).toLocaleString()}</time>
              <button
                onClick={() => {
                  setReplayTime(null);
                  setPlaying(false);
                }}
              >
                Exit
              </button>
            </div>
          )}

          <div className="cs-chart-footer">
            {desktop && (
              <nav className="cs-range-controls" aria-label="Visible chart range">
                {(
                  [
                    ['1D', 1],
                    ['5D', 5],
                    ['1M', 30],
                    ['3M', 90],
                    ['6M', 180],
                    ['1Y', 365],
                  ] as const
                ).map(([label, days]) => (
                  <button
                    key={label}
                    aria-label={`Show ${label} range`}
                    title="Within loaded history"
                    disabled={!bars.length || showFootprint}
                    onClick={() => range(days * 86400)}
                  >
                    {label}
                  </button>
                ))}
                <button disabled={!bars.length || showFootprint} onClick={() => chart.current?.fit()}>
                  All
                </button>
              </nav>
            )}
            <span>{bars.length.toLocaleString()} bars</span>
            <span>{data?.timezone || 'UTC'}</span>
            <span className="cs-footer-note">
              {tool === 'cursor'
                ? 'Scroll to zoom · drag to pan'
                : `${TOOLS.find((t) => t[0] === tool)?.[1]} · click twice or drag · Shift to constrain · Esc to cancel`}
            </span>
            <button
              aria-label="Toggle logarithmic scale"
              aria-pressed={logScale}
              className={logScale ? 'active' : ''}
              onClick={() => setLogScale(!logScale)}
            >
              log
            </button>
            <button onClick={() => chart.current?.reset()}>auto</button>
            <button aria-label="Fit chart to data" onClick={() => chart.current?.fit()}>
              <Expand size={13} />
            </button>
          </div>

          {(showFlow || showProfile) && (
            <MarketMicrostructure
              intervalSeconds={seconds(workspace.interval)}
              key={instrumentKey}
              instrument={workspace.instrument}
              bars={bars}
              flow={showFlow}
              profile={showProfile}
              replay={replayTime != null}
              range={visibleRange}
              onProfile={setProfile}
            />
          )}

          {showOptionsMap && (
            <OptionsMapPanel
              key={instrumentKey}
              instrument={workspace.instrument}
              data={data}
              replayTime={replayTime}
              onLines={receiveOptionLines}
              onNotice={setNotice}
              onInstrument={chooseInstrument}
              onClose={() => setShowOptionsMap(false)}
            />
          )}

          {workspace.greeks?.enabled && (
            <GreeksInputPanel
              ticker={workspace.greeks.ticker}
              instrument={workspace.instrument}
              data={greeksInfo}
              status={greeksStatus}
              onTicker={(ticker) =>
                setWorkspace((w) => ({ ...w, greeks: { enabled: true, ticker } }))
              }
              onChart={() =>
                chooseInstrument({
                  provider: 'yahoo',
                  symbol: workspace.greeks!.ticker,
                  name: workspace.greeks!.ticker,
                })
              }
              onTemplate={addGreeksTemplate}
              onClose={() =>
                setWorkspace((w) => ({ ...w, greeks: { enabled: false, ticker: w.greeks!.ticker } }))
              }
            />
          )}
        </main>

        {inspector && (
          <Inspector
            onSettings={setStudySettings}
            tab={tab}
            onTab={setTab}
            watchlist={workspace.watchlist}
            instrument={workspace.instrument}
            onInstrument={chooseInstrument}
            onSearch={() => setSearch(true)}
            onWatchlist={(watchlist) => setWorkspace((w) => ({ ...w, watchlist }))}
            studies={workspace.studies}
            results={results}
            onStudy={changeStudy}
            onAddIndicator={() => setIndicatorLibrary(true)}
            onRemove={(id) => {
              setWorkspace((w) => ({
                ...w,
                studies: w.studies.filter((s) => s.id !== id),
              }));
            }}
            drawings={drawings}
            onDrawings={changeDrawings}
            data={data && replayTime != null ? { ...data, stock: undefined, market: undefined } : data}
            bars={bars}
            replay={replayTime != null}
            compare={compare}
            compareInterval={compareInterval}
            onCompare={(v, i) => {
              setCompare(v);
              setCompareInterval(i);
            }}
            context={context}
          />
        )}
      </div>

      {notice && (
        <div className="cs-toast" role="status">
          {notice}
          <button aria-label="Dismiss notification" onClick={() => setNotice('')}>
            ×
          </button>
        </div>
      )}

      {settingsStudy && (
        <IndicatorSettings
          study={settingsStudy}
          result={results[settingsStudy.id]}
          context={context}
          onChange={changeStudy}
          onClose={() => setStudySettings('')}
        />
      )}

      {settings && (
        <ChartSettings
          desktop={desktop}
          value={appearance}
          light={workspace.light}
          onChange={(appearance) => setWorkspace((w) => ({ ...w, appearance }))}
          onPreset={(appearance, light) => setWorkspace((w) => ({ ...w, appearance, light }))}
          onClose={() => setSettings(false)}
        />
      )}

      {search && (
        <SymbolPicker
          current={workspace.instrument}
          onSelect={chooseInstrument}
          onClose={() => setSearch(false)}
        />
      )}

      {indicatorLibrary && (
        <IndicatorLibrary
          onClose={() => setIndicatorLibrary(false)}
          onAdd={(def) => {
            addBuiltInStudy(def);
            setIndicatorLibrary(false);
          }}
        />
      )}

      <ExportHDModal
        isOpen={exportHDOpen}
        onClose={() => setExportHDOpen(false)}
        getChartCanvas={() => chart.current?.getCanvas?.() || null}
        getDrawingSvg={() => chart.current?.getSvg?.() || null}
        metadata={{
          ticker: workspace.instrument.symbol,
          interval: workspace.interval,
          provider: workspace.instrument.provider,
          lastPrice: currentBar ? fmt(currentBar.close) : undefined,
          priceChangePercent:
            currentBar && currentBar.open ? ((100 * delta) / currentBar.open).toFixed(2) : undefined,
          open: currentBar ? fmt(currentBar.open) : undefined,
          high: currentBar ? fmt(currentBar.high) : undefined,
          low: currentBar ? fmt(currentBar.low) : undefined,
          volume: bars.length ? bars.length.toString() : undefined,
        }}
        watermark={watermarkConfig}
      />

      <WatermarkSettingsModal
        isOpen={watermarkOpen}
        onClose={() => setWatermarkOpen(false)}
        config={watermarkConfig}
        onChange={handleWatermarkChange}
      />

      <input
        type="file"
        accept=".json"
        hidden
        ref={importFile}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) {
            try {
              if (f.size > 5000000) throw new Error('Workspace exceeds 5 MB');
              const w = JSON.parse(await f.text());
              if (!validWorkspace(w)) throw new Error('Invalid workspace format');
              localStorage.setItem(`${storageKey}.backup`, JSON.stringify(workspace));
              setWorkspace(w);
              setChartType(w.chartType || 'candles');
              setLogScale(Boolean(w.logScale));
              setCompare(w.compare?.key || '');
              setCompareInterval(w.compare?.interval || '1d');
              setResults({});
              setReplayTime(null);
              setNotice('Workspace imported. Previous workspace backed up locally.');
            } catch (e) {
              setNotice(e instanceof Error ? e.message : 'Import failed');
            }
          }
          e.target.value = '';
        }}
      />
    </div>
  );
}

function IndicatorLibrary({
  onClose,
  onAdd,
}: {
  onClose: () => void;
  onAdd: (def: BuiltInIndicatorDef) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    const prior = document.activeElement as HTMLElement | null;
    dialog.current?.showModal();
    return () => {
      prior?.focus();
    };
  }, []);

  const matches = BUILTIN_INDICATORS.filter(
    (t) =>
      t.name.toLowerCase().includes(query.toLowerCase()) ||
      t.shortName.toLowerCase().includes(query.toLowerCase()) ||
      t.description.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <dialog
      ref={dialog}
      className="cs-dialog cs-indicator-library"
      aria-labelledby="indicator-library-title"
      onCancel={onClose}
      onClose={onClose}
    >
      <div className="cs-dialog-head">
        <h2 id="indicator-library-title">Built-In Indicators</h2>
        <button aria-label="Close indicators" onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      <label className="cs-search-field">
        <Search size={18} />
        <input
          autoFocus
          type="search"
          aria-label="Search indicators"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search indicators (EMA, RSI, Keltner Channel…)"
        />
      </label>
      <div className="cs-search-results">
        {matches.map((t) => (
          <button
            key={t.id}
            onClick={() => {
              onAdd(t);
              onClose();
            }}
            className="flex items-center justify-between p-3 hover:bg-zinc-800/60 rounded transition-colors"
          >
            <div className="flex flex-col text-left">
              <span className="font-semibold text-zinc-100 flex items-center gap-2">
                <Activity size={15} className="text-cyan-400" />
                {t.name}
              </span>
              <span className="text-[11px] text-zinc-400 mt-0.5">{t.description}</span>
            </div>
            <Plus size={18} className="text-zinc-400 hover:text-cyan-300" />
          </button>
        ))}
        {!matches.length && <p className="cs-empty">No matching indicators found.</p>}
      </div>
      <p className="cs-dialog-note cs-muted">
        Select any indicator to add it immediately to your chart with real-time recalculation.
      </p>
    </dialog>
  );
}
