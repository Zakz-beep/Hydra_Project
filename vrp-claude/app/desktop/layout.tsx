import type { Metadata, Viewport } from 'next';
export const metadata: Metadata = { title: 'VRP Desktop', description: 'Chart layouts and quantitative research on Windows.' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 5 };
export default function DesktopLayout({ children }: { children: React.ReactNode }) { return children; }
