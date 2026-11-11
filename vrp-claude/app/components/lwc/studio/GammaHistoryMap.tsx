'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { captureIdentity, fmt, money, OptionsCapture } from '../../../lib/chart-studio/optionsMap';

export default function GammaHistoryMap({ captures }: { captures: OptionsCapture[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [band, setBand] = useState(15); const [metric, setMetric] = useState<'net' | 'call' | 'put'>('net');
  const [selected, setSelected] = useState<number | null>(null); const [width, setWidth] = useState(900); const [strike, setStrike] = useState<number | null>(null);
  const rows = useMemo(() => captures.slice(-120), [captures]);
  const latest = rows.at(-1);
  const strikes = useMemo(() => !latest ? [] : Array.from(new Set(rows.flatMap(c => c.profile.map(p => p.strike))))
    .filter(k => Math.abs(k / latest.spot - 1) * 100 <= band)
    .sort((a, b) => Math.abs(a - latest.spot) - Math.abs(b - latest.spot)).slice(0, 120).sort((a, b) => a - b), [rows, latest, band]);
  const start = (rows[0]?.capture_time || 0) - 180; const end = (latest?.capture_time || 0) + 180;
  const low = (strikes[0] || 0) - (strikes.length > 1 ? (strikes[1] - strikes[0]) / 2 : 1);
  const high = (strikes.at(-1) || 0) + (strikes.length > 1 ? (strikes.at(-1)! - strikes.at(-2)!) / 2 : 1);
  const maximum = Math.max(0, ...rows.flatMap(c => c.profile.filter(p => strikes.includes(p.strike)).map(p => Math.abs(p[metric]))));
  const active = rows[Math.min(selected ?? rows.length - 1, rows.length - 1)];
  const selectedStrike = strike != null && strikes.includes(strike) ? strike : strikes.reduce((best, k) => Math.abs(k - (active?.spot || 0)) < Math.abs(best - (active?.spot || 0)) ? k : best, strikes[0]);
  const cell = active?.profile.find(p => p.strike === selectedStrike);
  useEffect(() => {
    if (!canvas.current) return;
    const observer = new ResizeObserver(entries => setWidth(Math.max(300, entries[0].contentRect.width)));
    observer.observe(canvas.current); return () => observer.disconnect();
  }, [rows.length > 0, strikes.length > 0]);
  useEffect(() => {
    const el = canvas.current; if (!el || !rows.length || !strikes.length) return;
    const dpr = window.devicePixelRatio || 1; el.width = width * dpr; el.height = 240 * dpr;
    const ctx = el.getContext('2d'); if (!ctx) return; ctx.scale(dpr, dpr);
    ctx.fillStyle = '#0c1119'; ctx.fillRect(0, 0, width, 240); ctx.font = '10px monospace';
    const x = (t: number) => 62 + (t - start) / (end - start) * (width - 80);
    const y = (k: number) => 208 - (k - low) / (high - low) * 195;
    const gaps = strikes.slice(1).map((k, i) => k - strikes[i]).sort((a, b) => a - b);
    const step = gaps[Math.floor(gaps.length / 2)] || 2;
    ctx.save(); ctx.beginPath(); ctx.rect(62, 13, width - 80, 195); ctx.clip();
    rows.forEach((c, index) => {
      // Thin sample markers at actual times; widths never imply a filled history.
      const before = index ? (c.capture_time - rows[index - 1].capture_time) / 2 : 150;
      const after = index < rows.length - 1 ? (rows[index + 1].capture_time - c.capture_time) / 2 : 150;
      const left = x(c.capture_time - Math.min(150, before)); const right = x(c.capture_time + Math.min(150, after));
      c.profile.forEach(p => {
        const i = strikes.indexOf(p.strike); if (i < 0) return;
        const bottom = p.strike - Math.min(step, i ? p.strike - strikes[i - 1] : step) / 2;
        const top = p.strike + Math.min(step, i < strikes.length - 1 ? strikes[i + 1] - p.strike : step) / 2;
        const value = p[metric]; const intensity = .1 + .9 * Math.sqrt(Math.abs(value) / (maximum || 1));
        ctx.fillStyle = value === 0 ? '#192331' : value > 0 ? `rgba(69,201,176,${intensity})` : `rgba(237,128,149,${intensity})`;
        ctx.fillRect(left, y(top), Math.max(1, right - left), Math.max(1, y(bottom) - y(top)));
      });
      ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff'; ctx.lineWidth = 1.3;
      const prior = rows[index - 1];
      if (prior && c.capture_time - prior.capture_time <= 300 && captureIdentity(prior) === captureIdentity(c)) {
        ctx.beginPath(); ctx.moveTo(x(prior.capture_time), y(prior.spot)); ctx.lineTo(x(c.capture_time), y(c.spot)); ctx.stroke();
      }
      ctx.beginPath(); ctx.arc(x(c.capture_time), y(c.spot), 2, 0, Math.PI * 2); ctx.fill();
    });
    if (active) { ctx.strokeStyle = '#c6d0df'; ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.moveTo(x(active.capture_time), 13); ctx.lineTo(x(active.capture_time), 208); ctx.stroke(); ctx.setLineDash([]); }
    ctx.restore(); ctx.fillStyle = '#a7b5c8';
    for (let n = 0; n <= 4; n++) { const k = low + (high - low) * n / 4; ctx.fillText(fmt(k), 3, y(k) + 3); }
    [0, .5, 1].forEach((fraction, i) => {
      const t = start + (end - start) * fraction; ctx.textAlign = i === 0 ? 'left' : i === 2 ? 'right' : 'center';
      ctx.fillText(new Date(t * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }), x(t), 229);
    });
  }, [rows, strikes, metric, maximum, width, start, end, low, high, active]);
  if (!rows.length) return <p className="om-message">No recorded profiles yet. Capture a snapshot to start this source and expiry archive. Older dates remain empty.</p>;
  return <div className="om-heatmap">
    <div className="om-controls"><label>Exposure<select aria-label="Heatmap exposure" value={metric} onChange={e => setMetric(e.target.value as typeof metric)}><option value="net">Net gamma</option><option value="call">Call gamma</option><option value="put">Put gamma</option></select></label><label>Strike window<select aria-label="Heatmap strike window" value={band} onChange={e => setBand(Number(e.target.value))}>{[5, 10, 15, 30, 100].map(v => <option key={v} value={v}>±{v}% of latest spot</option>)}</select></label><span><i className="om-negative" /> negative <i className="om-positive" /> positive · peak |GEX| {money(maximum)} · white: captured spot</span></div>
    {strikes.length ? <canvas ref={canvas} role="img" aria-label="Gamma exposure by actual capture time and strike. Use capture slider for values." style={{ width: '100%', height: 240 }} onMouseMove={e => { const rect = e.currentTarget.getBoundingClientRect(); const t = start + (e.clientX - rect.left - 62) / (width - 80) * (end - start); setSelected(rows.reduce((best, c, i) => Math.abs(c.capture_time - t) < Math.abs(rows[best].capture_time - t) ? i : best, 0)); }} /> : <p className="om-message">No eligible strikes in this window.</p>}
    <label className="om-capture-slider">Inspect capture<input aria-label="Inspect gamma capture" type="range" min="0" max={Math.max(0, rows.length - 1)} value={Math.max(0, rows.indexOf(active))} onChange={e => setSelected(Number(e.target.value))} /></label>
    <div className="om-controls"><label>Inspect strike<select aria-label="Inspect gamma strike" value={selectedStrike ?? ''} onChange={e => setStrike(Number(e.target.value))}>{strikes.map(k => <option key={k} value={k}>{fmt(k)}</option>)}</select></label><span>Call {money(cell?.call)} · put {money(cell?.put)} · net {money(cell?.net)}{!cell ? ' · no observation at this strike' : ''}</span></div>
    {active && <p className="om-provenance">{new Date(active.capture_time * 1000).toLocaleString()} · spot {fmt(active.spot)} · net {money(active.metrics.net_gex)} · call wall {fmt(active.call_wall)} · put wall {fmt(active.put_wall)} · {active.contracts} contracts · OI {active.provenance.oi_dates?.join(', ') || 'unknown'}</p>}
    <p className="om-footnote">Latest {rows.length} captures / {strikes.length} strikes displayed. Numeric time axis; blank gaps are unobserved. Each colored strip is a captured sample (up to 5-minute display width), not continuous coverage. Color magnitude uses a square-root scale shared across this view. No backfill or interpolation of GEX.</p>
  </div>;
}
