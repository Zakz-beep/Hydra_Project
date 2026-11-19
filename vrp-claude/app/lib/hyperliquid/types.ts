export interface MarginSummary {
  accountValue: string;
  totalNtlPos: string;
  totalRawUsd: string;
  totalMarginUsed: string;
}

export interface LeverageInfo {
  type: 'cross' | 'isolated';
  value: number;
  rawUsd?: string;
}

export interface PositionDetail {
  coin: string;
  szi: string; // positive = long, negative = short
  entryPx: string | null;
  positionValue: string;
  unrealizedPnl: string;
  returnOnEquity: string;
  liquidationPx: string | null;
  marginUsed: string;
  maxLeverage: number;
  cumFunding: {
    allTime: string;
    sinceOpen: string;
    sinceChange: string;
  };
  leverage: LeverageInfo;
}

export interface AssetPosition {
  type: string;
  position: PositionDetail;
}

export interface ClearinghouseState {
  marginSummary: MarginSummary;
  crossMarginSummary: MarginSummary;
  crossMaintenanceMarginUsed: string;
  withdrawable: string;
  assetPositions: AssetPosition[];
  time: number;
}

export interface UserFill {
  coin: string;
  px: string;
  sz: string;
  side: 'B' | 'A'; // 'B' = Buy, 'A' = Ask/Sell
  time: number;
  startPosition: string;
  dir: string; // e.g. "Open Long", "Close Short", "Buy", "Sell"
  closedPnl: string;
  fee: string;
  feeToken: string;
  hash: string;
  oid: number;
  tid: number;
  crossed: boolean; // true = taker, false = maker
  twapId?: number | null;
}

export interface PortfolioHistoryItem {
  accountValueHistory: [number, string][]; // [timestamp_ms, value_usd]
  pnlHistory: [number, string][]; // [timestamp_ms, pnl_usd]
  vlm: string;
}

export type PortfolioPeriod =
  | 'day'
  | 'week'
  | 'month'
  | 'allTime'
  | 'perpDay'
  | 'perpWeek'
  | 'perpMonth'
  | 'perpAllTime';

export type UserPortfolio = [PortfolioPeriod, PortfolioHistoryItem][];

export interface OpenOrder {
  coin: string;
  side: 'B' | 'A';
  limitPx: string;
  sz: string;
  oid: number;
  timestamp: number;
  origSz: string;
  orderType: string;
  reduceOnly: boolean;
}

export interface CoinPerformance {
  coin: string;
  tradeCount: number;
  totalVolume: number;
  realizedPnl: number;
  winCount: number;
  lossCount: number;
  winRate: number;
  buyVolume: number;
  sellVolume: number;
}

export interface TradeStatistics {
  totalFills: number;
  closedTradesCount: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number; // in percentage e.g. 65.4%
  totalRealizedPnl: number;
  totalFeesPaid: number;
  netRealizedPnl: number;
  grossProfit: number;
  grossLoss: number;
  profitFactor: number;
  averageWin: number;
  averageLoss: number;
  riskRewardRatio: number;
  totalVolume: number;
  takerCount: number;
  makerCount: number;
  takerRatio: number; // percentage of taker orders
  maxDrawdownPct: number;
  maxDrawdownUsd: number;
  coinBreakdown: CoinPerformance[];
  longTrades: number;
  shortTrades: number;
}

export interface TrackedWallet {
  id?: number | string;
  address: string;
  label: string;
  notes?: string;
  tags?: string[];
  isFavorite?: boolean;
  createdAt?: string;
  accountValue?: number;
  allTimePnl?: number;
  todayPnl?: number;
  activePositionsCount?: number;
}

export type CopySizingType = 'proportional' | 'fixed_usd' | 'multiplier' | 'portfolio_pct';
export type CopyDirectionFilter = 'all' | 'long_only' | 'short_only';
export type LeverageMode = 'mirror_leader' | 'custom_fixed' | 'capped';

export interface CopyTradeConfig {
  id?: string | number;
  name: string;
  leaderAddress: string;
  userWalletAddress?: string;
  mode: 'paper' | 'live';
  sizingType: CopySizingType;
  sizingValue: number; // e.g. 100 for fixed USD, 0.1 for 10% proportional/multiplier, 5 for 5% of portfolio
  maxPositionUsd: number; // cap per position
  maxSlippagePct: number; // e.g. 0.3 for 0.3% max slippage
  allowedCoins: string[]; // empty array = all coins
  blockedCoins: string[];
  directionFilter: CopyDirectionFilter;
  isActive: boolean;
  // Advanced Leverage & Margin Settings
  leverageMode: LeverageMode;
  customLeverage: number; // e.g. 5x, 10x, 20x
  maxLeverageCap: number; // e.g. 10x max cap
  marginType: 'cross' | 'isolated';
  // Advanced Risk & Automation Controls
  autoCloseWithLeader: boolean; // close position when leader closes
  reverseCopy: boolean; // flip trade: Long -> Short, Short -> Long
  stopLossPct?: number; // auto emergency stop loss % e.g. 10
  takeProfitPct?: number; // auto take profit % e.g. 25
  maxOpenPositions: number; // max concurrent open trades e.g. 5
  createdAt?: string;
}

export interface UserAccountConnection {
  address: string;
  agentAddress?: string;
  agentPrivateKey?: string;
  connectionType: 'view_only' | 'agent_wallet';
  isConnected: boolean;
  accountValue: number;
  availableMargin: number;
  totalNotionalPos: number;
  connectedAt: string;
}

export interface CopyTradeExecutionLog {
  id: string;
  configId: string | number;
  leaderAddress: string;
  timestamp: number;
  coin: string;
  side: 'B' | 'A';
  dir: string;
  leaderPx: number;
  executedPx: number;
  size: number;
  notionalUsd: number;
  slippagePct: number;
  status: 'executed' | 'skipped_slippage' | 'skipped_filter' | 'skipped_cap' | 'failed';
  reason?: string;
  isSimulated: boolean;
  pnlUsd?: number;
  txHash?: string;
}

export interface PaperAccountState {
  initialBalance: number;
  currentBalance: number;
  equity: number;
  unrealizedPnl: number;
  realizedPnl: number;
  totalTrades: number;
  positions: {
    [coin: string]: {
      coin: string;
      size: number;
      entryPx: number;
      currentPx: number;
      notional: number;
      unrealizedPnl: number;
    };
  };
}
