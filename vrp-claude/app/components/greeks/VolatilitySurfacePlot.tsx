"use client";

import { memo, useEffect, useMemo, useRef } from "react";
import createPlotlyComponent from "react-plotly.js/factory";
import Plotly from "plotly.js/lib/core";
import surface from "plotly.js/lib/surface";
import heatmap from "plotly.js/lib/heatmap";
import scatter3d from "plotly.js/lib/scatter3d";
import type { Config, Data, Layout } from "plotly.js";
import { surfaceAxisTitle, type SurfaceGrid } from "../../lib/volatilitySurface";

Plotly.register([surface, heatmap, scatter3d]);
const Plot = createPlotlyComponent(Plotly);

export type SurfaceCameraPreset = "isometric" | "skew" | "term" | "top";
export type SurfaceRotationMode = "turntable" | "orbit";
export type SurfacePalette = "oceanic" | "viridis" | "plasma" | "thermal";

export const SURFACE_CAMERA_PRESETS: Record<
  SurfaceCameraPreset,
  { label: string; eye: { x: number; y: number; z: number }; up: { x: number; y: number; z: number }; center: { x: number; y: number; z: number } }
> = {
  isometric: { label: "Iso", eye: { x: 1.5, y: -1.65, z: 1.1 }, up: { x: 0, y: 0, z: 1 }, center: { x: 0, y: 0, z: 0 } },
  skew: { label: "Front Skew", eye: { x: 0.02, y: -2.42, z: 0.34 }, up: { x: 0, y: 0, z: 1 }, center: { x: 0, y: 0, z: 0 } },
  term: { label: "Term Side", eye: { x: 2.42, y: 0.02, z: 0.34 }, up: { x: 0, y: 0, z: 1 }, center: { x: 0, y: 0, z: 0 } },
  top: { label: "Top-Down", eye: { x: 0.01, y: -0.02, z: 2.55 }, up: { x: 0, y: 0, z: 1 }, center: { x: 0, y: 0, z: 0 } },
};

const PALETTES: Record<SurfacePalette, [number, string][]> = {
  oceanic: [
    [0, "#0f2744"],
    [0.25, "#0e7490"],
    [0.5, "#2dd4bf"],
    [0.75, "#facc15"],
    [1, "#fb7185"],
  ],
  viridis: [
    [0, "#24124d"],
    [0.25, "#3b528b"],
    [0.5, "#21918c"],
    [0.75, "#5ec962"],
    [1, "#fde725"],
  ],
  plasma: [
    [0, "#0d0887"],
    [0.25, "#7e03a8"],
    [0.5, "#cc4778"],
    [0.75, "#f89540"],
    [1, "#f0f921"],
  ],
  thermal: [
    [0, "#10182b"],
    [0.3, "#1d4ed8"],
    [0.55, "#06b6d4"],
    [0.8, "#f59e0b"],
    [1, "#ef4444"],
  ],
};

const style = { width: "100%", height: "100%" };
const config: Partial<Config> = {
  displaylogo: false,
  responsive: true,
  scrollZoom: false,
  plotGlPixelRatio: 1,
  displayModeBar: false,
};

interface GlSceneCamera {
  eye: { x: number; y: number; z: number };
  up: { x: number; y: number; z: number };
  center: { x: number; y: number; z: number };
  projection?: { type: string };
}

interface PlotlySceneController {
  getCamera: () => GlSceneCamera;
  setViewport: (sceneLayout: Record<string, unknown>) => void;
  saveLayout?: (layout: unknown) => void;
  glplot?: { redraw: () => void };
}

interface PlotlyGraphElement extends HTMLElement {
  layout?: Record<string, unknown>;
  _fullLayout?: {
    scene?: Record<string, unknown> & {
      _scene?: PlotlySceneController;
    };
  };
}

interface Props {
  grid: SurfaceGrid;
  ticker: string;
  mode: "surface" | "heatmap";
  reset: number;
  cameraPreset?: SurfaceCameraPreset;
  presetNonce?: number;
  rotationMode?: SurfaceRotationMode;
  autoRotate?: boolean;
  showContours?: boolean;
  showObserved?: boolean;
  palette?: SurfacePalette;
  onUserInteract?: () => void;
  onError: (error: Error) => void;
}

export default memo(function VolatilitySurfacePlot({
  grid,
  ticker,
  mode,
  reset,
  cameraPreset = "isometric",
  presetNonce = 0,
  rotationMode = "turntable",
  autoRotate = false,
  showContours = true,
  showObserved = true,
  palette = "oceanic",
  onUserInteract,
  onError,
}: Props) {
  const graphDivRef = useRef<PlotlyGraphElement | null>(null);
  const lastPresetNonceRef = useRef(presetNonce);

  const hoverText = useMemo(() => {
    const ivLabel =
      grid.modelUsed === "ssvi"
        ? "SSVI IV"
        : grid.modelUsed === "essvi"
          ? "eSSVI IV"
          : grid.modelUsed === "raw_svi" || grid.modelUsed === "svi"
            ? "Raw SVI IV"
            : "Interpolated IV";
    return grid.y.map((dte, row) =>
      grid.xStrikes.map((strike, col) => {
        const moneynessPct = grid.spot > 0 ? (strike / grid.spot) * 100 : 100;
        const logM = grid.spot > 0 && strike > 0 ? Math.log(strike / grid.spot) : 0;
        const ivVal = grid.z[row]?.[col] ?? 0;
        return `Strike $${strike.toFixed(2)} (${moneynessPct.toFixed(1)}% · ln ${logM >= 0 ? "+" : ""}${logM.toFixed(3)})<br>DTE ${dte.toFixed(1)}d<br>${ivLabel} ${ivVal.toFixed(2)}%`;
      }),
    );
  }, [grid]);

  const traces = useMemo<Data[]>(() => {
    const colorscale = PALETTES[palette] ?? PALETTES.oceanic;
    const baseTrace = {
      // Plotly can mutate input arrays; keep the analysis model immutable.
      x: [...grid.x],
      y: [...grid.y],
      z: grid.z.map((row) => [...row]),
      text: hoverText as unknown as string[],
      type: mode,
      colorscale,
      showscale: true,
      connectgaps: false,
      colorbar: {
        title: { text: "IV %", font: { size: 11, color: "#a1a1aa" } },
        tickfont: { size: 10, color: "#a1a1aa" },
        thickness: 10,
        len: 0.78,
        outlinewidth: 0,
      },
      hovertemplate: "%{text}<extra></extra>",
      hoverlabel: {
        bgcolor: "#09090b",
        bordercolor: "#22d3ee",
        font: { family: "ui-monospace, monospace", size: 11, color: "#f4f4f5" },
      },
      ...(mode === "surface"
        ? {
            lighting: {
              ambient: 0.72,
              diffuse: 0.84,
              fresnel: 0.25,
              roughness: 0.52,
              specular: 0.28,
            },
            lightposition: { x: 80, y: -120, z: 160 },
            contours: showContours
              ? {
                  x: { show: false, highlightcolor: "rgba(34, 211, 238, 0.55)", highlightwidth: 1 },
                  y: { show: false, highlightcolor: "rgba(34, 211, 238, 0.55)", highlightwidth: 1 },
                  z: {
                    show: true,
                    usecolormap: true,
                    highlightcolor: "#22d3ee",
                    highlightwidth: 2,
                    project: { z: true },
                  },
                }
              : { z: { show: false } },
          }
        : { zsmooth: "best" }),
    } as Data;

    if (mode === "surface" && showObserved && grid.observedPoints.length > 0) {
      const obsTrace = {
        type: "scatter3d",
        mode: "markers",
        name: "Observed IV",
        x: grid.observedPoints.map((p) => p.x),
        y: grid.observedPoints.map((p) => p.y),
        z: grid.observedPoints.map((p) => p.z),
        text: grid.observedPoints.map(
          (p) =>
            `Observed quote · ${p.expiry}<br>Strike $${p.strike.toFixed(2)} (${p.moneynessPct.toFixed(1)}%)<br>DTE ${p.y.toFixed(0)}d · OI ${p.oi.toLocaleString()}<br>Market IV ${p.z.toFixed(2)}%`,
        ),
        marker: {
          size: 2.8,
          color: "#fbbf24",
          opacity: 0.92,
          line: { width: 0.6, color: "#09090b" },
        },
        hovertemplate: "%{text}<extra></extra>",
        hoverlabel: {
          bgcolor: "#09090b",
          bordercolor: "#fbbf24",
          font: { family: "ui-monospace, monospace", size: 11, color: "#fef3c7" },
        },
      } as Data;
      return [baseTrace, obsTrace];
    }

    return [baseTrace];
  }, [grid, hoverText, mode, palette, showContours, showObserved]);

  const layout = useMemo<Partial<Layout>>(() => {
    const xTitle = surfaceAxisTitle(grid.axisMode);
    const xTicksuffix = grid.axisMode === "moneyness" ? "%" : "";
    const xTickprefix = grid.axisMode === "strike" ? "$" : "";

    const axis3d = (text: string, prefix = "", suffix = "") => ({
      title: { text, font: { size: 11, color: "#cbd5e1" } },
      color: "#94a3b8",
      gridcolor: "#1e293b",
      zerolinecolor: "#334155",
      tickfont: { size: 10, color: "#94a3b8" },
      tickprefix: prefix,
      ticksuffix: suffix,
      showbackground: true,
      backgroundcolor: "rgba(9, 13, 22, 0.55)",
      showspikes: true,
      spikecolor: "#22d3ee",
      spikethickness: 1,
      spikesides: false,
    });

    const iso = SURFACE_CAMERA_PRESETS.isometric;
    return {
      autosize: true,
      margin: mode === "surface" ? { l: 0, r: 16, b: 0, t: 0 } : { l: 56, r: 28, b: 46, t: 12 },
      paper_bgcolor: "rgba(0,0,0,0)",
      plot_bgcolor: "rgba(0,0,0,0)",
      font: { color: "#a1a1aa", family: "ui-monospace, monospace" },
      showlegend: false,
      uirevision: `${ticker}-${reset}`,
      scene: {
        uirevision: `${ticker}-${reset}`,
        xaxis: axis3d(xTitle, xTickprefix, xTicksuffix),
        yaxis: axis3d("Days to expiry", "", "d"),
        zaxis: axis3d("Implied vol (%)", "", "%"),
        camera: {
          eye: { ...iso.eye },
          up: { ...iso.up },
          center: { ...iso.center },
        },
        aspectmode: "manual",
        aspectratio: { x: 1.55, y: 1.32, z: 0.84 },
        dragmode: rotationMode,
      },
      xaxis: {
        title: { text: xTitle, font: { size: 11, color: "#cbd5e1" } },
        color: "#94a3b8",
        gridcolor: "#1e293b",
        zerolinecolor: "#334155",
        tickfont: { size: 10, color: "#94a3b8" },
        tickprefix: xTickprefix,
        ticksuffix: xTicksuffix,
      },
      yaxis: {
        title: { text: "Days to expiry", font: { size: 11, color: "#cbd5e1" } },
        color: "#94a3b8",
        gridcolor: "#1e293b",
        zerolinecolor: "#334155",
        tickfont: { size: 10, color: "#94a3b8" },
        ticksuffix: "d",
      },
    };
  }, [ticker, mode, reset, grid.axisMode, rotationMode]);

  // Smoothly animate camera transitions when user selects a camera preset.
  useEffect(() => {
    if (presetNonce === lastPresetNonceRef.current) return;
    lastPresetNonceRef.current = presetNonce;
    if (mode !== "surface") return;
    const gd = graphDivRef.current;
    const fullScene = gd?._fullLayout?.scene;
    const ctrl = fullScene?._scene;
    const target = SURFACE_CAMERA_PRESETS[cameraPreset];
    if (!gd || !fullScene || !ctrl?.getCamera || !ctrl?.setViewport) return;

    const startCam = ctrl.getCamera();
    const startEye = { ...startCam.eye };
    const startCenter = { ...startCam.center };
    const startTime = performance.now();
    const duration = 280;
    let rafId = 0;

    const tick = (now: number) => {
      const rawT = Math.min(1, (now - startTime) / duration);
      const ease = 1 - Math.pow(1 - rawT, 3);
      const nextEye = {
        x: startEye.x + (target.eye.x - startEye.x) * ease,
        y: startEye.y + (target.eye.y - startEye.y) * ease,
        z: startEye.z + (target.eye.z - startEye.z) * ease,
      };
      const nextCenter = {
        x: startCenter.x + (target.center.x - startCenter.x) * ease,
        y: startCenter.y + (target.center.y - startCenter.y) * ease,
        z: startCenter.z + (target.center.z - startCenter.z) * ease,
      };
      ctrl.setViewport({
        ...fullScene,
        camera: {
          eye: nextEye,
          center: nextCenter,
          up: { ...target.up },
          projection: startCam.projection ?? { type: "perspective" },
        },
      });
      ctrl.glplot?.redraw();
      if (rawT < 1) {
        rafId = requestAnimationFrame(tick);
      } else if (gd.layout) {
        ctrl.saveLayout?.(gd.layout);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [cameraPreset, presetNonce, mode]);

  // Continuous turntable spin around Z-axis when Auto-Rotate is active.
  useEffect(() => {
    if (!autoRotate || mode !== "surface") return;
    let rafId = 0;
    let lastTs = performance.now();

    const spin = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      const gd = graphDivRef.current;
      const fullScene = gd?._fullLayout?.scene;
      const ctrl = fullScene?._scene;
      if (gd && fullScene && ctrl?.getCamera && ctrl?.setViewport) {
        const cur = ctrl.getCamera();
        const angle = dt * 0.28;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const dx = cur.eye.x - cur.center.x;
        const dy = cur.eye.y - cur.center.y;
        const nextEye = {
          x: cur.center.x + dx * cos - dy * sin,
          y: cur.center.y + dx * sin + dy * cos,
          z: cur.eye.z,
        };
        ctrl.setViewport({
          ...fullScene,
          camera: {
            ...cur,
            eye: nextEye,
            up: cur.up ?? { x: 0, y: 0, z: 1 },
            projection: cur.projection ?? { type: "perspective" },
          },
        });
        ctrl.glplot?.redraw();
        if (gd.layout) ctrl.saveLayout?.(gd.layout);
      }
      rafId = requestAnimationFrame(spin);
    };

    rafId = requestAnimationFrame(spin);
    return () => {
      cancelAnimationFrame(rafId);
      const gd = graphDivRef.current;
      const ctrl = gd?._fullLayout?.scene?._scene;
      if (gd?.layout && ctrl?.saveLayout) ctrl.saveLayout(gd.layout);
    };
  }, [autoRotate, mode]);

  return (
    <div
      className="h-full w-full"
      onPointerDown={() => {
        if (autoRotate && onUserInteract) onUserInteract();
      }}
    >
      <Plot
        data={traces}
        layout={layout}
        config={config}
        style={style}
        onInitialized={(_fig, gd) => {
          graphDivRef.current = gd as unknown as PlotlyGraphElement;
        }}
        onUpdate={(_fig, gd) => {
          graphDivRef.current = gd as unknown as PlotlyGraphElement;
        }}
        onError={onError}
      />
    </div>
  );
});
