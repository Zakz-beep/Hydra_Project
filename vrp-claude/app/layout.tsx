import type { Metadata, Viewport } from "next";
import "./globals.css";
import Web3Provider from "@/app/providers/Web3Provider";

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
};

export const metadata: Metadata = {
  title: "VRP Signal Engine",
  description: "Volatility Risk Premium Dashboard — IV vs RV, HAR-RV, BSM",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="bg-zinc-950 antialiased">
        <Web3Provider>
          {children}
        </Web3Provider>
      </body>
    </html>
  );
}
