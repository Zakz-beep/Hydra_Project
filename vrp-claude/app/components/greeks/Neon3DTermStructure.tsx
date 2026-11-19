"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Compass, Layers3, Orbit, RotateCcw, Sparkles } from "lucide-react";
import type { CameraPreset, PaletteChoice } from "./NeonSurfacePlot";

// Dynamically import Plotly surface with ssr: false to prevent SSR errors
const NeonSurfacePlot = dynamic(() => import("./NeonSurfacePlot"), {
  ssr: false,
  loading: () => (
    <div role="status" className="flex h-96 items-center justify-center text-xs text-zinc-400">
      Loading 3D term structure renderer…
    </div>
  ),
});

interface Neon3DTermStructureProps {
  spot: number;
  ticker: string;
  chainItems: Array<{
    strike: number;
    dte_bucket: number;
    net_gex?: number;
    call_iv?: number | null;
    put_iv?: number | null;
    call_oi?: number;
    put_oi?: number;
  }>;
}

export default function Neon3DTermStructure({
  spot,
  ticker,
  chainItems,
}: Neon3DTermStructureProps) {
  const [metric, setMetric] = useState<"gex" | "iv">("gex");
  const [palette, setPalette] = useState<PaletteChoice>("oceanic");
  const [camera, setCamera] = useState<CameraPreset>("isometric");

  // Construct 3D grid: X = strikes, Y = DTE buckets, Z = 2D matrix
  const surfaceData = useMemo(() => {
    if (!chainItems || chainItems.length === 0) return null;

    // Unique sorted strikes and DTEs
    const dteSet = new Set<number>();
    const strikeSet = new Set<number>();

    for (const it of chainItems) {
      if (Number.isFinite(it.dte_bucket)) dteSet.add(it.dte_bucket);
      if (Number.isFinite(it.strike) && it.strike > 0) strikeSet.add(it.strike);
    }

    const dtes = Array.from(dteSet).sort((a, b) => a - b);
    const strikes = Array.from(strikeSet).sort((a, b) => a - b);

    if (dtes.length === 0 || strikes.length === 0) return null;

    // Build map: key = `${dte}_${strike}`
    const valMap = new Map<string, number>();
    for (const it of chainItems) {
      const key = `${it.dte_bucket}_${it.strike}`;
      let val = 0;
      if (metric === "gex") {
        val = (it.net_gex || 0) / 1e6; // in Millions USD
      } else {
        val = ((it.call_iv ?? it.put_iv ?? 0.20) * 100); // in %
      }
      valMap.set(key, val);
    }

    // Generate Z matrix [dtes.length][strikes.length]
    const zMatrix: number[][] = [];
    for (let r = 0; r < dtes.length; r++) {
      const row: number[] = [];
      const dte = dtes[r];
      for (let c = 0; c < strikes.length; c++) {
        const k = strikes[c];
        const v = valMap.get(`${dte}_${k}`) ?? 0;
        row.push(v);
      }
      zMatrix.push(row);
    }

    return {
      dtes,
      strikes,
      zMatrix,
    };
  }, [chainItems, metric]);

  return (
    <div className="space-y-4 font-mono">
      {/* ── Controls Bar ────────────────────────────────────────────── */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-200">
              3D Options Term Structure &amp; Volatility / GEX Surface ({ticker})
            </h3>
            <p className="text-[11px] text-zinc-400">
              Visualisasi 3 dimensi: Sumbu X (Strike) × Sumbu Y (DTE Expiry) × Sumbu Z ({metric === "gex" ? "Net GEX ($M)" : "Implied Volatility (%)"})
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {/* Metric Mode */}
            <div className="flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
              <button
                type="button"
                onClick={() => setMetric("gex")}
                className={`rounded px-2.5 py-1 text-xs cursor-pointer transition-colors ${
                  metric === "gex"
                    ? "bg-zinc-800 text-cyan-300 font-bold"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Net GEX Surface ($M)
              </button>
              <button
                type="button"
                onClick={() => setMetric("iv")}
                className={`rounded px-2.5 py-1 text-xs cursor-pointer transition-colors ${
                  metric === "iv"
                    ? "bg-zinc-800 text-cyan-300 font-bold"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                IV Smile Surface (%)
              </button>
            </div>

            {/* Camera Presets */}
            <div className="flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5">
              {(
                [
                  ["isometric", "Iso 3D"],
                  ["skew", "Front Skew"],
                  ["term", "Term Side"],
                  ["top", "Top-Down"],
                ] as const
              ).map(([cam, label]) => (
                <button
                  key={cam}
                  type="button"
                  onClick={() => setCamera(cam)}
                  className={`rounded px-2 py-1 text-xs cursor-pointer transition-colors ${
                    camera === cam
                      ? "bg-zinc-800 text-cyan-300 font-bold"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Color Palette */}
            <select
              value={palette}
              onChange={(e) => setPalette(e.target.value as PaletteChoice)}
              className="rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-200 focus:border-cyan-400 focus:outline-none"
            >
              <option value="oceanic">Palette: Oceanic</option>
              <option value="thermal">Palette: Thermal</option>
              <option value="viridis">Palette: Viridis</option>
              <option value="plasma">Palette: Plasma</option>
            </select>
          </div>
        </div>
      </div>

      {/* ── 3D Canvas / Plotly Container ─────────────────────────────── */}
      <div className="h-[520px] w-full min-w-0 rounded-xl border border-zinc-800 bg-zinc-950 p-2 shadow-inner overflow-hidden">
        {!surfaceData || surfaceData.strikes.length < 2 ? (
          <div className="flex h-full items-center justify-center text-xs text-zinc-500">
            Data strike atau DTE tidak cukup untuk merekonstruksi permukaan 3D term structure.
          </div>
        ) : (
          <NeonSurfacePlot
            xStrikes={surfaceData.strikes}
            yDtes={surfaceData.dtes}
            zMatrix={surfaceData.zMatrix}
            metric={metric}
            spot={spot}
            cameraPreset={camera}
            palette={palette}
          />
        )}
      </div>

      {/* Surface Legend and Interpretation */}
      <div className="rounded-lg border border-zinc-800/80 bg-zinc-900/30 p-3 text-xs text-zinc-400 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Orbit size={14} className="text-cyan-400" />
          <span>
            <strong>Kontrol 3D:</strong> Klik &amp; drag mouse untuk merotasi permukaan 3D dari berbagai sudut pandang; scroll mouse untuk zoom in/out.
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span>Grid: <strong>{surfaceData?.strikes.length || 0} Strikes</strong> × <strong>{surfaceData?.dtes.length || 0} DTE Expiries</strong></span>
          {spot > 0 && <span>Spot ATM: <strong>${spot.toFixed(2)}</strong></span>}
        </div>
      </div>

      {/* Microstructure explanation grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
        <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-3">
          <div className="flex items-center gap-2 font-bold text-cyan-300 mb-1">
            <Layers3 size={13} />
            <span>Dimensi Strike (X-Axis)</span>
          </div>
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            Menunjukkan sebaran likuiditas dan volatilitas implied dari sayap Put OTM (kiri), At-The-Money (tengah), hingga Call OTM (kanan). Lembah dan bukit mengindikasikan konsentrasi open interest dealer.
          </p>
        </div>

        <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-3">
          <div className="flex items-center gap-2 font-bold text-amber-300 mb-1">
            <Compass size={13} />
            <span>Dimensi DTE Term (Y-Axis)</span>
          </div>
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            Menampilkan evolusi waktu dari 0DTE (intraday) hingga LEAPS (jangka panjang). Di 0DTE, kurva gamma sangat curam (high pin risk), sedangkan di tenor panjang kurva mendatar karena efek vega dominan.
          </p>
        </div>

        <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-3">
          <div className="flex items-center gap-2 font-bold text-emerald-300 mb-1">
            <Sparkles size={13} />
            <span>Elevasi Z-Axis ({metric === "gex" ? "Net GEX" : "IV Smile"})</span>
          </div>
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            {metric === "gex"
              ? "Puncak positif (hijau/kuning) adalah Call GEX di mana dealer long gamma (peredam volatilitas). Palung negatif (biru gelap) adalah Put GEX di mana dealer short gamma (akselerator volatilitas)."
              : "Menampilkan kontur Volatility Smile & Surface. Sudut kemiringan (skew) merefleksikan harga proteksi tail-risk crash downside oleh institusi."}
          </p>
        </div>
      </div>
    </div>
  );
}
