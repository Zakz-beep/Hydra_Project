import type { Metadata, Viewport } from "next";

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
};

export const metadata: Metadata = {
  title: "Supercharts — Professional Trading Terminal",
  description: "TradingView-grade interactive chart analysis with built-in EMA, RSI, Keltner Channel and market data",
};

export default function TerminalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        margin: 0,
        padding: 0,
        width: '100%',
        minHeight: '100dvh',
        overflow: 'auto',
        background: '#0d0d0d',
      }}
    >
      {children}
    </div>
  );
}
