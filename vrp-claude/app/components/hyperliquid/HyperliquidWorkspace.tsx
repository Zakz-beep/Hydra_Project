'use client';

import React, { useState, useEffect, useCallback } from 'react';
import WalletHeaderInput from './WalletHeaderInput';
import WalletOverviewCards from './WalletOverviewCards';
import PositionsTable from './PositionsTable';
import PortfolioEquityChart from './PortfolioEquityChart';
import TradeStatisticsGrid from './TradeStatisticsGrid';
import CoinPerformanceTable from './CoinPerformanceTable';
import TradeFillsTable from './TradeFillsTable';
import CopyTradeController from './CopyTradeController';
import WatchlistTab from './WatchlistTab';
import AccountConnectModal from './AccountConnectModal';
import {
  ClearinghouseState,
  UserPortfolio,
  UserFill,
  TradeStatistics,
  TrackedWallet,
  UserAccountConnection,
} from '@/app/lib/hyperliquid/types';
import { calculateTradeStatistics } from '@/app/lib/hyperliquid/tradeAnalytics';
import {
  fetchClearinghouseState,
  fetchUserPortfolio,
  fetchUserFills,
} from '@/app/lib/hyperliquid/hyperliquidClient';
import { Shield, BarChart3, Bot, Bookmark, Wallet, CheckCircle2, UserCheck, Zap } from 'lucide-react';
import { ConnectButton } from '@rainbow-me/rainbowkit';
import { useAccount } from 'wagmi';

const LOCAL_WATCHLIST_KEY = 'hl_tracked_wallets_cache_v1';
const LOCAL_USER_CONN_KEY = 'hl_user_connection_v1';
const DEFAULT_WALLET = '0xd09dfae7d956e672f669f83163d89c334aa50044';

interface HyperliquidWorkspaceProps {
  initialAddress?: string;
}

export default function HyperliquidWorkspace({ initialAddress }: HyperliquidWorkspaceProps) {
  const [currentAddress, setCurrentAddress] = useState<string>(
    initialAddress || DEFAULT_WALLET
  );
  const [activeTab, setActiveTab] = useState<'tracker' | 'stats' | 'copy' | 'watchlist'>(
    'tracker'
  );

  const [state, setState] = useState<ClearinghouseState | null>(null);
  const [portfolio, setPortfolio] = useState<UserPortfolio | null>(null);
  const [fills, setFills] = useState<UserFill[]>([]);
  const [stats, setStats] = useState<TradeStatistics | null>(null);
  const [watchlist, setWatchlist] = useState<TrackedWallet[]>([]);
  const [userConnection, setUserConnection] = useState<UserAccountConnection | null>(null);
  const [isConnectModalOpen, setIsConnectModalOpen] = useState<boolean>(false);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Load user connection from local storage on mount
  useEffect(() => {
    try {
      const savedConn = localStorage.getItem(LOCAL_USER_CONN_KEY);
      if (savedConn) {
        setUserConnection(JSON.parse(savedConn));
      }
    } catch {
      // ignore
    }
  }, []);

  // Load watchlist from Neon DB
  const refreshWatchlist = useCallback(async () => {
    try {
      const res = await fetch('/api/hyperliquid/watchlist');
      const data = await res.json();
      if (data.wallets && Array.isArray(data.wallets)) {
        setWatchlist(data.wallets);
        localStorage.setItem(LOCAL_WATCHLIST_KEY, JSON.stringify(data.wallets));
        return;
      }
    } catch {
      // fallback
    }

    // Fallback to local storage
    try {
      const cached = localStorage.getItem(LOCAL_WATCHLIST_KEY);
      if (cached) setWatchlist(JSON.parse(cached));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    refreshWatchlist();
  }, [refreshWatchlist]);

  // Fetch active wallet data
  const loadWalletData = useCallback(async (address: string, silent = false) => {
    if (!silent) setIsLoading(true);
    setErrorMsg(null);

    try {
      const [chs, port, userFills] = await Promise.all([
        fetchClearinghouseState(address),
        fetchUserPortfolio(address).catch(() => []),
        fetchUserFills(address).catch(() => []),
      ]);

      setState(chs);
      setPortfolio(port);
      setFills(userFills);

      // Compute statistics
      const computedStats = calculateTradeStatistics(userFills, port);
      setStats(computedStats);
    } catch (err: any) {
      setErrorMsg(err.message || 'Gagal memuat data wallet dari Hyperliquid');
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Initial load and on address change
  useEffect(() => {
    loadWalletData(currentAddress);
  }, [currentAddress, loadWalletData]);

  // Auto-refresh timer
  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(() => {
      loadWalletData(currentAddress, true);
    }, 10000);
    return () => clearInterval(interval);
  }, [autoRefresh, currentAddress, loadWalletData]);

  // Save new wallet to Neon DB
  const handleAddWalletToNeon = async (newEntry: {
    address: string;
    label: string;
    notes?: string;
    isFavorite?: boolean;
  }) => {
    const res = await fetch('/api/hyperliquid/watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newEntry),
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || 'Gagal menyimpan ke Neon DB');
    }

    await refreshWatchlist();
  };

  // Delete wallet from Neon DB
  const handleDeleteFromWatchlist = async (address: string) => {
    const updated = watchlist.filter((w) => w.address.toLowerCase() !== address.toLowerCase());
    setWatchlist(updated);
    try {
      localStorage.setItem(LOCAL_WATCHLIST_KEY, JSON.stringify(updated));
      await fetch(`/api/hyperliquid/watchlist?address=${address}`, { method: 'DELETE' });
    } catch {
      // ignore
    }
    await refreshWatchlist();
  };

  const handleSaveUserConnection = (conn: UserAccountConnection) => {
    setUserConnection(conn);
    try {
      localStorage.setItem(LOCAL_USER_CONN_KEY, JSON.stringify(conn));
    } catch {
      // ignore
    }
  };

  const handleDisconnectUserConnection = () => {
    setUserConnection(null);
    try {
      localStorage.removeItem(LOCAL_USER_CONN_KEY);
    } catch {
      // ignore
    }
  };

  const isCurrentSaved = watchlist.some(
    (w) => w.address.toLowerCase() === currentAddress.toLowerCase()
  );

  const formatUsd = (num: number) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 2,
    }).format(num);

  return (
    <div className="space-y-3 font-mono">
      {/* User Connected Account Banner */}
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <div className={`p-1 rounded ${userConnection?.isConnected ? 'bg-emerald-950 text-emerald-400' : 'bg-slate-800 text-slate-400'}`}>
            <Wallet className="w-3.5 h-3.5" />
          </div>
          {userConnection?.isConnected ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-zinc-200">Akun Hyperliquid Kamu:</span>
              <span className="text-cyan-400 font-bold">
                {userConnection.address.slice(0, 6)}...{userConnection.address.slice(-4)}
              </span>
              <span className="text-emerald-400 font-semibold bg-emerald-950/80 px-2 py-0.5 rounded border border-emerald-800/60">
                Equity: {formatUsd(userConnection.accountValue)}
              </span>
              <button
                onClick={() => setCurrentAddress(userConnection.address)}
                className="text-[11px] text-slate-400 hover:text-cyan-300 underline"
              >
                (Pantau Posisi Sendiri)
              </button>
            </div>
          ) : (
            <div className="text-slate-400 text-xs">
              Hubungkan akun Hyperliquid kamu untuk eksekusi Copy Trade & pantau portofolio pribadi.
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="scale-90 origin-right">
            <ConnectButton showBalance={false} chainStatus="none" accountStatus="avatar" />
          </div>
          <button
            onClick={() => setIsConnectModalOpen(true)}
            className={`px-3 py-1 rounded text-xs font-semibold transition-colors flex items-center gap-1.5 ${
              userConnection?.isConnected
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700'
                : 'bg-cyan-600 hover:bg-cyan-500 text-white shadow-sm'
            }`}
          >
            <UserCheck className="w-3.5 h-3.5" />
            <span>{userConnection?.isConnected ? 'Pengaturan Akun & SDK' : 'Connect Akun Hyperliquid'}</span>
          </button>
        </div>
      </div>

      {/* Top Header & Search Bar */}
      <WalletHeaderInput
        currentAddress={currentAddress}
        onAddressSelect={(newAddr) => setCurrentAddress(newAddr)}
        isLoading={isLoading}
        onRefresh={() => loadWalletData(currentAddress)}
        autoRefresh={autoRefresh}
        setAutoRefresh={setAutoRefresh}
        watchlist={watchlist}
        onAddWalletToNeon={handleAddWalletToNeon}
        isSaved={isCurrentSaved}
      />

      {/* Error alert */}
      {errorMsg && (
        <div className="p-3 bg-rose-950/50 border border-rose-800 rounded-lg text-xs text-rose-300">
          ⚠️ {errorMsg}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1 bg-[#0b0e14] border border-slate-800 rounded-lg p-1 text-xs">
        <button
          onClick={() => setActiveTab('tracker')}
          className={`flex-1 py-2 px-3 rounded font-medium flex items-center justify-center gap-1.5 transition-colors ${
            activeTab === 'tracker'
              ? 'bg-cyan-600 text-white font-semibold shadow-sm'
              : 'text-slate-400 hover:text-zinc-200 hover:bg-slate-800/50'
          }`}
        >
          <Shield className="w-3.5 h-3.5" />
          <span>Live Tracker</span>
        </button>

        <button
          onClick={() => setActiveTab('stats')}
          className={`flex-1 py-2 px-3 rounded font-medium flex items-center justify-center gap-1.5 transition-colors ${
            activeTab === 'stats'
              ? 'bg-cyan-600 text-white font-semibold shadow-sm'
              : 'text-slate-400 hover:text-zinc-200 hover:bg-slate-800/50'
          }`}
        >
          <BarChart3 className="w-3.5 h-3.5" />
          <span>Trade Statistics</span>
        </button>

        <button
          onClick={() => setActiveTab('copy')}
          className={`flex-1 py-2 px-3 rounded font-medium flex items-center justify-center gap-1.5 transition-colors ${
            activeTab === 'copy'
              ? 'bg-cyan-600 text-white font-semibold shadow-sm'
              : 'text-slate-400 hover:text-zinc-200 hover:bg-slate-800/50'
          }`}
        >
          <Bot className="w-3.5 h-3.5" />
          <span>Copy Trading</span>
        </button>

        <button
          onClick={() => setActiveTab('watchlist')}
          className={`flex-1 py-2 px-3 rounded font-medium flex items-center justify-center gap-1.5 transition-colors ${
            activeTab === 'watchlist'
              ? 'bg-cyan-600 text-white font-semibold shadow-sm'
              : 'text-slate-400 hover:text-zinc-200 hover:bg-slate-800/50'
          }`}
        >
          <Bookmark className="w-3.5 h-3.5" />
          <span>Watchlist ({watchlist.length})</span>
        </button>
      </div>

      {/* Tab 1: Live Tracker & Positions */}
      {activeTab === 'tracker' && (
        <div className="space-y-3">
          <WalletOverviewCards state={state} isLoading={isLoading} />
          {/* Active Open Positions Table */}
          <PositionsTable positions={state?.assetPositions || []} isLoading={isLoading} />
          <PortfolioEquityChart portfolio={portfolio} isLoading={isLoading} />
        </div>
      )}

      {/* Tab 2: Trade Statistics & Analytics */}
      {activeTab === 'stats' && (
        <div className="space-y-3">
          <TradeStatisticsGrid stats={stats} isLoading={isLoading} />
          <PortfolioEquityChart portfolio={portfolio} isLoading={isLoading} />
          {stats?.coinBreakdown && stats.coinBreakdown.length > 0 && (
            <CoinPerformanceTable coins={stats.coinBreakdown} />
          )}
          <TradeFillsTable fills={fills} isLoading={isLoading} />
        </div>
      )}

      {/* Tab 3: Copy Trading Engine */}
      {activeTab === 'copy' && (
        <div className="space-y-3">
          <CopyTradeController
            leaderAddress={currentAddress}
            leaderFills={fills}
            leaderEquity={parseFloat(state?.marginSummary?.accountValue || '500000')}
            userConnection={userConnection}
            onOpenConnectAccount={() => setIsConnectModalOpen(true)}
          />
        </div>
      )}

      {/* Tab 4: Watchlist & Whales */}
      {activeTab === 'watchlist' && (
        <div className="space-y-3">
          <WatchlistTab
            wallets={watchlist}
            currentAddress={currentAddress}
            onSelectWallet={(addr) => {
              setCurrentAddress(addr);
              setActiveTab('tracker');
            }}
            onDeleteWallet={handleDeleteFromWatchlist}
            onAddWallet={handleAddWalletToNeon}
          />
        </div>
      )}

      {/* Connect Account Modal */}
      <AccountConnectModal
        isOpen={isConnectModalOpen}
        onClose={() => setIsConnectModalOpen(false)}
        connection={userConnection}
        onSaveConnection={handleSaveUserConnection}
        onDisconnect={handleDisconnectUserConnection}
      />
    </div>
  );
}
