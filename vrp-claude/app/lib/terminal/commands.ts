export type TerminalPage = 'gp' | 'gex' | 'dcc' | 'beta' | 'insider' | 'hyperliquid' | 'sure';
export interface CommandDefinition {
  code: string; page: TerminalPage; label: string; description: string;
  group: 'Markets' | 'Options & volatility' | 'Portfolio & risk' | 'Research';
  aliases: string[];
  /** global: consumes controller ticker; local: selects instruments inside the page. */
  ticker: 'global' | 'local';
}
export const COMMAND_REGISTRY: CommandDefinition[] = [
  { code: 'HL', page: 'hyperliquid', label: 'Hyperliquid Tracker & Copy', description: 'Wallet tracking, trade history statistics and copy trade engine', group: 'Portfolio & risk', aliases: ['copy', 'copytrade', 'hyperliquid', 'tracker', 'whale'], ticker: 'local' },
  { code: 'INS', page: 'insider', label: 'Insider Activity', description: 'SEC ownership filings, purchases, sales and source documents', group: 'Research', aliases: ['insider-activity'], ticker: 'global' },
  { code: 'GP', page: 'gp', label: 'Supercharts', description: 'Chart Studio layouts, Python indicators, drawings and order flow', group: 'Markets', aliases: ['lwc', 'chart', 'terminal', 'supercharts', 'superchart'], ticker: 'global' },
  { code: 'GEX', page: 'gex', label: 'The Greeks', description: 'Gamma, vanna, charm, strike walls and options inventory', group: 'Options & volatility', aliases: ['greeks'], ticker: 'global' },
  { code: 'SURE', page: 'sure', label: 'SPX Regime (SURE)', description: 'SPX Unified Regime Engine — R0..R4 causal labels, HAR-RV+VIX / BOCPD gauge & Core-Satellite allocation', group: 'Options & volatility', aliases: ['regime', 'spx-regime', 'spx-sure'], ticker: 'global' },
  { code: 'DCC', page: 'dcc', label: 'Correlation', description: 'Dynamic correlation and copula analysis', group: 'Portfolio & risk', aliases: ['correlation'], ticker: 'local' },
  { code: 'BETA', page: 'beta', label: 'Beta Market', description: 'Market sensitivity; choose the universe on the page', group: 'Portfolio & risk', aliases: [], ticker: 'local' },
];
export interface NavigationState { page: TerminalPage; ticker: string }
export function findCommand(value: string) {
  const q = value.toLowerCase();
  return COMMAND_REGISTRY.find(c => [c.code, c.page, ...c.aliases].some(a => a.toLowerCase() === q));
}
export function normalizeTicker(raw: string): string | null {
  if (!/^[a-z0-9^][a-z0-9.^=:_-]{0,39}$/i.test(raw)) return null;
  if (raw.includes(':')) {
    const parts = raw.split(':');
    if (parts.length !== 2 || !/^[a-z0-9_-]+$/i.test(parts[0]) || !/^[a-z0-9][a-z0-9._-]*$/i.test(parts[1])) return null;
    return `${parts[0].toLowerCase()}:${parts[1].toUpperCase()}`;
  }
  const upper = raw.toUpperCase();
  if (upper === '^GSPC' || upper === 'GSPC') return 'SPX';
  if (upper === '^NDX' || upper === 'NDQ') return 'NDX';
  if (upper === '^VIX') return 'VIX';
  return upper;
}
export function formatCommand(state: NavigationState) {
  const c = findCommand(state.page)!;
  return c.ticker === 'global' ? `${state.ticker} ${c.code}` : c.code;
}
export type ParseResult = { state: NavigationState; error?: never } | { error: string; state?: never };
export function parseCommand(raw: string, current: NavigationState): ParseResult {
  const parts = raw.trim().replace(/\s*<GO>\s*$/i, '').trim().split(/\s+/);
  if (!parts[0]) return { error: 'Enter a function or a ticker, for example SPY GEX.' };
  if (parts.length > 2) return { error: 'Use TICKER FUNCTION or FUNCTION TICKER. Only two terms are supported.' };
  let c: CommandDefinition | undefined, symbol: string | undefined;
  if (parts.length === 1) { c = findCommand(parts[0]); if (!c) { c = findCommand(current.page); symbol = parts[0]; } }
  else {
    const first = findCommand(parts[0]), second = findCommand(parts[1]);
    if (Boolean(first) === Boolean(second)) return { error: first ? 'Choose one function and one ticker.' : 'Unknown function. Try SPY GEX, NVDA GP, or open the directory.' };
    c = first || second; symbol = first ? parts[1] : parts[0];
  }
  if (!c) return { error: 'Function is unavailable.' };
  if (symbol && c.ticker === 'local') return { error: `${c.code} selects instruments inside its page. Run ${c.code} without a ticker.` };
  const ticker = symbol ? normalizeTicker(symbol) : current.ticker;
  if (!ticker) return { error: 'Invalid ticker format. Examples: SPY, BBRI.JK, BTC-USD, xyz:TSLA.' };
  if (c.page !== 'gp' && c.ticker === 'global' && (ticker.includes(':') || ticker.endsWith('.P'))) return { error: 'Perpetual symbols belong in Chart Studio (GP). Use an underlying ticker such as TSLA for options and equity models.' };
  return { state: { page: c.page, ticker } };
}
export function stateFromUrl(url: URL, fallback: NavigationState): ParseResult {
  const view = url.searchParams.get('view');
  const c = view ? findCommand(view) : findCommand(fallback.page);
  if (!c) return { error: `Unknown page “${view}”. Open the function directory to choose a page.` };
  const ticker = normalizeTicker(url.searchParams.get('ticker') || fallback.ticker);
  if (!ticker) return { error: 'Invalid ticker in URL.' };
  return c.ticker === 'local' ? { state: { page: c.page, ticker } } : parseCommand(`${ticker} ${c.code}`, fallback);
}
export function commandUrl(state: NavigationState, href: string) {
  const url = new URL(href); url.searchParams.set('view', state.page); url.searchParams.set('ticker', state.ticker); return url;
}
export function searchCommands(query: string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const q = query.trim().toLowerCase();
  const score = (c: CommandDefinition) => c.code.toLowerCase() === q ? 100 : c.code.toLowerCase().startsWith(q) ? 90 : c.aliases.some(a => a.startsWith(q)) ? 80 : c.label.toLowerCase().startsWith(q) ? 70 : 0;
  return COMMAND_REGISTRY.filter(c => words.every(w => `${c.code} ${c.label} ${c.description} ${c.group} ${c.aliases.join(' ')}`.toLowerCase().includes(w))).sort((a, b) => score(b) - score(a));
}
