"use client";

import dynamic from "next/dynamic";
import { useState } from "react";

import BloombergHeader from "./components/bloomberg/BloombergHeader";
import BloombergHelpModal from "./components/bloomberg/BloombergHelpModal";
import WatermarkSettingsModal from "./components/bloomberg/WatermarkSettingsModal";
import {
  WatermarkConfig,
  getStoredWatermarkConfig,
  saveStoredWatermarkConfig,
} from "./lib/chartExportEngine";
import { useTerminalNavigation, COMMAND_REGISTRY } from "./lib/useTerminalNavigation";

const loadingBox = (label: string) => (
  <div role="status" className="rounded-lg border border-slate-800 p-8 text-sm text-slate-400">
    {label}
  </div>
);

const GreeksWorkspace = dynamic(() => import("./components/greeks/GreeksWorkspace"), {
  loading: () => loadingBox("Opening workspace…"),
});
const DCCDashboard = dynamic(() => import("./components/dcc/DCCDashboard"), {
  loading: () => loadingBox("Opening workspace…"),
});
const SuperchartsHome = dynamic(() => import("./components/supercharts/SuperchartsHome"), {
  loading: () => loadingBox("Opening Supercharts…"),
});
const BetaDashboard = dynamic(() => import("./components/beta/BetaDashboard"), {
  loading: () => loadingBox("Opening workspace…"),
});
const InsiderDashboard = dynamic(() => import("./components/insider/InsiderDashboard"), {
  loading: () => <div role="status" className="p-8 text-slate-400">Opening Insider Activity…</div>,
});
const HyperliquidWorkspace = dynamic(() => import("./components/hyperliquid/HyperliquidWorkspace"), {
  loading: () => loadingBox("Opening Hyperliquid Workspace…"),
});
const SureDashboard = dynamic(() => import("./components/sure/SureDashboard"), {
  loading: () => loadingBox("Opening SPX SURE Regime Engine…"),
});

export default function Dashboard() {
  const nav = useTerminalNavigation("gex", "SPY");
  const [watermarkConfig, setWatermarkConfig] = useState<WatermarkConfig>(getStoredWatermarkConfig);
  const [isWatermarkModalOpen, setIsWatermarkModalOpen] = useState(false);

  const handleWatermarkChange = (newConfig: WatermarkConfig) => {
    setWatermarkConfig(newConfig);
    saveStoredWatermarkConfig(newConfig);
  };

  const currentCmdDef = COMMAND_REGISTRY.find((c) => c.page === nav.activePage);

  return (
    <main className="min-h-screen bg-[#070a0e] text-zinc-100 flex flex-col font-mono">
      <BloombergHeader
        activePage={nav.activePage}
        activeTicker={nav.activeTicker}
        inputCommand={nav.inputCommand}
        setInputCommand={nav.setInputCommand}
        onExecute={nav.executeCommand}
        onGoBack={nav.goBack}
        onGoForward={nav.goForward}
        canGoBack={nav.canGoBack}
        canGoForward={nav.canGoForward}
        onOpenHelp={() => nav.setIsHelpOpen(true)}
        onOpenWatermark={() => setIsWatermarkModalOpen(true)}
        historyIndex={nav.historyIndex}
        historyTotal={nav.historyTotal}
        commandError={nav.commandError}
        recentCommands={nav.recentCommands}
        favorites={nav.favorites}
        currentCommand={nav.currentCommand}
        onToggleFavorite={nav.toggleFavorite}
        onClearRecent={nav.clearRecent}
        onRefresh={nav.refresh}
      />

      <div
        className={
          nav.activePage === "gp"
            ? "flex-1 w-full bg-black"
            : "flex-1 max-w-7xl w-full mx-auto p-3 md:p-6 space-y-3"
        }
      >
        {nav.ready && (
          <>
            {nav.activePage === "gex" && (
              <div className="space-y-4">
                <GreeksWorkspace
                  key={`${nav.activeTicker}-${nav.executionTimestamp}`}
                  ticker={nav.activeTicker}
                  onTickerChange={nav.setTicker}
                />
              </div>
            )}

            {nav.activePage === "dcc" && (
              <div className="space-y-4">
                <DCCDashboard key={nav.executionTimestamp} />
              </div>
            )}

            {nav.activePage === "gp" && (
              <div className="space-y-4">
                <SuperchartsHome
                  key={nav.executionTimestamp}
                  ticker={nav.activeTicker}
                  onNavigate={nav.switchPage}
                />
              </div>
            )}

            {nav.activePage === "beta" && (
              <div className="space-y-4">
                <BetaDashboard key={nav.executionTimestamp} />
              </div>
            )}

            {nav.activePage === "insider" && (
              <InsiderDashboard
                key={`insider-${nav.activeTicker}-${nav.executionTimestamp}`}
                ticker={nav.activeTicker}
                onTickerChange={nav.setTicker}
              />
            )}

            {nav.activePage === "hyperliquid" && (
              <div className="space-y-4">
                <HyperliquidWorkspace
                  key={`hl-${nav.executionTimestamp}`}
                />
              </div>
            )}

            {nav.activePage === "sure" && (
              <div className="space-y-4">
                <SureDashboard
                  key={`sure-${nav.executionTimestamp}`}
                  ticker={nav.activeTicker}
                />
              </div>
            )}
          </>
        )}
      </div>

      <footer className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 px-6 py-4 text-[11px] text-slate-500">
        <span>
          Hydra Terminal <span className="mx-2">/</span> {currentCmdDef?.label}{" "}
          <span className="mx-2">/</span>{" "}
          {currentCmdDef?.ticker === "global" ? nav.activeTicker : "Page-managed instruments"}
        </span>
        <a href="/terminal/agents.md" download className="text-slate-400 hover:text-amber-200">
          Build a new command · AI guide ↗
        </a>
      </footer>

      <BloombergHelpModal
        isOpen={nav.isHelpOpen}
        onClose={() => nav.setIsHelpOpen(false)}
        onSelectCommand={(cmd) => nav.executeCommand(cmd)}
      />

      <WatermarkSettingsModal
        isOpen={isWatermarkModalOpen}
        onClose={() => setIsWatermarkModalOpen(false)}
        config={watermarkConfig}
        onChange={handleWatermarkChange}
      />
    </main>
  );
}
