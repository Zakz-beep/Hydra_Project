"use client";

import { memo, useMemo } from "react";
import createPlotlyComponent from "react-plotly.js/factory";
import Plotly from "plotly.js/lib/core";
import surface from "plotly.js/lib/surface";
import type { Config, Data, Layout } from "plotly.js";

Plotly.register([surface]);
const Plot = createPlotlyComponent(Plotly);

export type CameraPreset = "isometric" | "skew" | "term" | "top";
export type PaletteChoice = "oceanic" | "thermal" | "viridis" | "plasma";

const PALETTES: Record<PaletteChoice, [number, string][]> = {
  oceanic: [
    [0, "#0f2744"],
    [0.25, "#0e7490"],
    [0.5, "#2dd4bf"],
    [0.75, "#facc15"],
    [1, "#fb7185"],
  ],
  thermal: [
    [0, "#10182b"],
    [0.3, "#1d4ed8"],
    [0.55, "#06b6d4"],
    [0.8, "#f59e0b"],
    [1, "#ef4444"],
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
};

const CAMERAS: Record<CameraPreset, { eye: { x: number; y: number; z: number }; up: { x: number; y: number; z: number }; center: { x: number; y: number; z: number } }> = {
  isometric: { eye: { x: 1.55, y: -1.65, z: 1.15 }, up: { x: 0, y: 0, z: 1 }, center: { x: 0, y: 0, z: 0 } },
  skew: { eye: { x: 0.05, y: -2.35, z: 0.4 }, up: { x: 0, y: 0, z: 1 }, center: { x: 0, y: 0, z: 0 } },
  term: { eye: { x: 2.35, y: 0.05, z: 0.4 }, up: { x: 0, y: 0, z: 1 }, center: { x: 0, y: 0, z: 0 } },
  top: { eye: { x: 0.01, y: -0.02, z: 2.5 }, up: { x: 0, y: 0, z: 1 }, center: { x: 0, y: 0, z: 0 } },
};

interface NeonSurfacePlotProps {
  xStrikes: number[];
  yDtes: number[];
  zMatrix: number[][];
  metric: "gex" | "iv";
  spot: number;
  cameraPreset: CameraPreset;
  palette: PaletteChoice;
}

export default memo(function NeonSurfacePlot({
  xStrikes,
  yDtes,
  zMatrix,
  metric,
  spot,
  cameraPreset,
  palette,
}: NeonSurfacePlotProps) {
  const traces = useMemo<Data[]>(() => {
    const colorscale = PALETTES[palette] || PALETTES.oceanic;

    const hovertext = yDtes.map((dte, r) =>
      xStrikes.map((strike, c) => {
        const val = zMatrix[r]?.[c] ?? 0;
        const spotDist = spot > 0 ? (((strike - spot) / spot) * 100).toFixed(1) : "0.0";
        const spotDistStr = Number(spotDist) >= 0 ? `+${spotDist}%` : `${spotDist}%`;
        return `Strike: $${strike.toFixed(2)} (${spotDistStr} ATM)<br>DTE: ${dte}d<br>${
          metric === "gex" ? `Net GEX: $${val.toFixed(2)}M` : `IV: ${val.toFixed(2)}%`
        }`;
      })
    );

    return [
      {
        type: "surface",
        x: xStrikes,
        y: yDtes,
        z: zMatrix,
        text: hovertext as any,
        hoverinfo: "text",
        colorscale,
        showscale: true,
        colorbar: {
          title: {
            text: metric === "gex" ? "Net GEX ($M)" : "IV (%)",
            side: "right",
            font: { color: "#a1a1aa", size: 10, family: "monospace" },
          },
          tickfont: { color: "#a1a1aa", size: 9, family: "monospace" },
          len: 0.75,
          thickness: 14,
        },
        contours: {
          z: {
            show: true,
            usecolormap: true,
            highlightcolor: "#38bdf8",
            project: { z: false },
          },
        },
      } as Data,
    ];
  }, [xStrikes, yDtes, zMatrix, metric, spot, palette]);

  const layout = useMemo<Partial<Layout>>(() => {
    const cam = CAMERAS[cameraPreset] || CAMERAS.isometric;
    return {
      autosize: true,
      paper_bgcolor: "#09090b",
      plot_bgcolor: "#09090b",
      margin: { l: 0, r: 0, t: 10, b: 10 },
      scene: {
        camera: cam,
        xaxis: {
          title: { text: "Strike ($)", font: { color: "#a1a1aa", size: 11, family: "monospace" } },
          tickfont: { color: "#71717a", size: 9, family: "monospace" },
          gridcolor: "#27272a",
          zerolinecolor: "#3f3f46",
          showbackground: true,
          backgroundcolor: "#0d0d10",
        },
        yaxis: {
          title: { text: "DTE (Days)", font: { color: "#a1a1aa", size: 11, family: "monospace" } },
          tickfont: { color: "#71717a", size: 9, family: "monospace" },
          gridcolor: "#27272a",
          zerolinecolor: "#3f3f46",
          showbackground: true,
          backgroundcolor: "#0d0d10",
        },
        zaxis: {
          title: {
            text: metric === "gex" ? "Net GEX ($M)" : "IV (%)",
            font: { color: "#a1a1aa", size: 11, family: "monospace" },
          },
          tickfont: { color: "#71717a", size: 9, family: "monospace" },
          gridcolor: "#27272a",
          zerolinecolor: metric === "gex" ? "#e11d48" : "#3f3f46",
          showbackground: true,
          backgroundcolor: "#0d0d10",
        },
      },
    };
  }, [cameraPreset, metric]);

  const config: Partial<Config> = useMemo(
    () => ({
      displaylogo: false,
      responsive: true,
      displayModeBar: false,
      scrollZoom: false,
    }),
    []
  );

  return (
    <div className="h-full w-full">
      <Plot
        data={traces}
        layout={layout}
        config={config}
        style={{ width: "100%", height: "100%" }}
        useResizeHandler={true}
      />
    </div>
  );
});

