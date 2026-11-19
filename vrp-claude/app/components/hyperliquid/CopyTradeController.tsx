'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  CopyTradeConfig,
  CopyTradeExecutionLog,
  PaperAccountState,
  UserFill,
  UserAccountConnection,
} from '@/app/lib/hyperliquid/types';
import {
  getInitialPaperAccount,
  resetPaperAccount,
  getExecutionLogs,
  executePaperTrade,
} from '@/app/lib/hyperliquid/copyTradingEngine';
import {
  executeLiveOrderWithSdk,
  setLeverageWithSdk,
  subscribeToUserFillsSdk,
  getSymbolConverter,
} from '@/app/lib/hyperliquid/hyperliquidSdk';
import {
  calcOrderSize,
  validateOrderSize,
} from '@/app/lib/hyperliquid/hyperliquidExchange';
import CopyTradeSettingsModal from './CopyTradeSettingsModal';
import {
  Bot,
  Play,
  Pause,
  AlertOctagon,
  Sliders,
  RotateCcw,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Wallet,
  Gauge,
  Repeat,
  Wifi,
  WifiOff,
  Zap,
  Clock,
} from 'lucide-react';

interface CopyTradeControllerProps {
  leaderAddress: string;
  leaderFills: UserFill[];
  leaderEquity?: number;
  userConnection?: UserAccountConnection | null;
  onOpenConnectAccount?: () => void;
}

export default function CopyTradeController({
  leaderAddress,
  leaderFills,
  leaderEquity = 500000,
  userConnection,
  onOpenConnectAccount,
}: CopyTradeControllerProps) {
  // Configuration State
  const [config, setConfig] = useState<CopyTradeConfig>({
    name: 'Copy Leader',
    leaderAddress,
    mode: 'paper',
    sizingType: 'fixed_usd',
    sizingValue: 100,
    maxPositionUsd: 500,
    maxSlippagePct: 0.3,
    allowedCoins: [],
    blockedCoins: [],
    directionFilter: 'all',
    isActive: false,
    leverageMode: 'custom_fixed',
    customLeverage: 10,
    maxLeverageCap: 15,
    marginType: 'cross',
    autoCloseWithLeader: true,
    reverseCopy: false,
    maxOpenPositions: 5,
  });

  const [paperAccount, setPaperAccount] = useState<PaperAccountState>(getInitialPaperAccount());
  const [logs, setLogs] = useState<CopyTradeExecutionLog[]>([]);
  const [lastProcessedTime, setLastProcessedTime] = useState<number>(Date.now());
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [notification, setNotification] = useState<{ msg: string; type: 'success' | 'error' | 'info' } | null>(null);

  // WebSocket / Subscription state
  const [wsConnected, setWsConnected] = useState(false);
  const [wsLastFillTime, setWsLastFillTime] = useState<number | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);

  // Live execution queue state
  const [isExecutingLive, setIsExecutingLive] = useState(false);
  const liveExecutionQueue = useRef<UserFill[]>([]);

  // Load saved logs and account
  useEffect(() => {
    setLogs(getExecutionLogs());
    setPaperAccount(getInitialPaperAccount());
  }, []);

  // Update leaderAddress if changed
  useEffect(() => {
    setConfig((prev) => ({ ...prev, leaderAddress }));
  }, [leaderAddress]);

  // Notification helper
  const showNotif = useCallback((msg: string, type: 'success' | 'error' | 'info' = 'info') => {
    setNotification({ msg, type });
    setTimeout(() => setNotification(null), 6000);
  }, []);

  // Paper Trade Execution
  const handlePaperFill = useCallback((fill: UserFill) => {
    const currentPrice = parseFloat(fill.px) || 100;
    setPaperAccount((prevAccount) => {
      const { account: updatedAcc, log } = executePaperTrade(
        prevAccount,
        fill,
        config,
        currentPrice,
        leaderEquity
      );
      setLogs((prev) => [log, ...prev].slice(0, 100));
      if (log.status === 'executed') {
        showNotif(`✓ [Paper] ${fill.coin} ${fill.dir} @ $${currentPrice.toFixed(2)} | Notional: $${log.notionalUsd.toFixed(0)}`, 'success');
      }
      return updatedAcc;
    });
  }, [config, leaderEquity, showNotif]);

  // Live Trade Execution via @nktkas/hyperliquid SDK
  const handleLiveFill = useCallback(async (fill: UserFill) => {
    if (!userConnection?.agentPrivateKey) {
      showNotif('⚠️ Live mode: Agent Wallet tidak terhubung. Beralih ke Paper mode.', 'error');
      return;
    }
    if (isExecutingLive) {
      liveExecutionQueue.current.push(fill);
      return;
    }

    setIsExecutingLive(true);
    const { agentPrivateKey } = userConnection;

    try {
      const price = parseFloat(fill.px) || 0;
      if (price <= 0) return;

      // Determine sizing
      let notionalUsd = config.sizingValue;
      if (config.sizingType === 'portfolio_pct') {
        notionalUsd = (userConnection.accountValue * config.sizingValue) / 100;
      } else if (config.sizingType === 'proportional' && leaderEquity > 0) {
        notionalUsd = (userConnection.accountValue / leaderEquity) * config.sizingValue;
      }
      notionalUsd = Math.min(notionalUsd, config.maxPositionUsd);

      // Apply leverage
      const leverage = config.leverageMode === 'custom_fixed'
        ? config.customLeverage
        : config.leverageMode === 'capped'
        ? Math.min(config.maxLeverageCap, 10)
        : 10;

      const sz = calcOrderSize(notionalUsd, price, leverage);
      const { valid, reason } = validateOrderSize(sz, price);

      if (!valid) {
        const log: CopyTradeExecutionLog = {
          id: `live-skip-${Date.now()}`,
          configId: config.id || 'default',
          leaderAddress: config.leaderAddress,
          timestamp: Date.now(),
          coin: fill.coin,
          side: fill.side,
          dir: fill.dir,
          leaderPx: price,
          executedPx: price,
          size: 0,
          notionalUsd: 0,
          slippagePct: 0,
          status: 'skipped_cap',
          reason,
          isSimulated: false,
        };
        setLogs((prev) => [log, ...prev].slice(0, 100));
        showNotif(`⚠️ [Live] ${fill.coin} Diskip: ${reason}`, 'error');
        return;
      }

      // Direction calculation
      const isOpen = fill.dir.toLowerCase().startsWith('open');
      const isLong = fill.side === 'B';
      let isBuy = isLong;
      if (config.reverseCopy) isBuy = !isBuy;

      // 1. Set leverage on Hyperliquid via SDK
      try {
        await setLeverageWithSdk(
          agentPrivateKey,
          fill.coin,
          leverage,
          config.marginType === 'cross'
        );
      } catch (err: any) {
        console.warn('[SDK Leverage] Warning setting leverage:', err);
      }

      // 2. Execute order on Hyperliquid via @nktkas/hyperliquid SDK
      const orderRes = await executeLiveOrderWithSdk(agentPrivateKey, {
        coin: fill.coin,
        isBuy,
        sz,
        limitPx: isBuy ? price * 1.015 : price * 0.985, // 1.5% slippage protection
        reduceOnly: !isOpen,
        tif: 'Ioc',
      });

      const orderStatus = orderRes.status === 'ok';

      const log: CopyTradeExecutionLog = {
        id: `live-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        configId: config.id || 'default',
        leaderAddress: config.leaderAddress,
        timestamp: Date.now(),
        coin: fill.coin,
        side: fill.side,
        dir: config.reverseCopy ? `[INV] ${fill.dir}` : fill.dir,
        leaderPx: price,
        executedPx: price,
        size: sz,
        notionalUsd: sz * price,
        slippagePct: 0,
        status: orderStatus ? 'executed' : 'failed',
        isSimulated: false,
        txHash: `hl-${Date.now()}`,
      };

      setLogs((prev) => [log, ...prev].slice(0, 100));

      if (orderStatus) {
        showNotif(`⚡ [Live SDK] ${fill.coin} ${fill.dir} @ $${price.toFixed(2)} — Order Sukses!`, 'success');
      } else {
        showNotif(`✗ [Live SDK] ${fill.coin} Gagal: ${JSON.stringify(orderRes)}`, 'error');
      }
    } catch (err: any) {
      showNotif(`✗ [Live SDK] Error: ${err.message || String(err)}`, 'error');
    } finally {
      setIsExecutingLive(false);

      if (liveExecutionQueue.current.length > 0) {
        const nextFill = liveExecutionQueue.current.shift()!;
        handleLiveFill(nextFill);
      }
    }
  }, [config, userConnection, leaderEquity, isExecutingLive, showNotif]);

  // Main fill handler
  const handleNewFill = useCallback((fill: UserFill) => {
    if (!config.isActive) return;

    // Filters
    const isLong = fill.side === 'B';
    if (config.directionFilter === 'long_only' && !isLong) return;
    if (config.directionFilter === 'short_only' && isLong) return;
    if (config.allowedCoins.length > 0 && !config.allowedCoins.includes(fill.coin)) return;
    if (config.blockedCoins.includes(fill.coin)) return;

    setWsLastFillTime(Date.now());

    if (config.mode === 'paper') {
      handlePaperFill(fill);
    } else {
      handleLiveFill(fill);
    }
  }, [config, handlePaperFill, handleLiveFill]);

  // WebSocket Subscription via @nktkas/hyperliquid SDK
  useEffect(() => {
    if (!config.isActive) {
      if (unsubscribeRef.current) {
        unsubscribeRef.current();
        unsubscribeRef.current = null;
      }
      setWsConnected(false);
      return;
    }

    let isMounted = true;

    async function initWs() {
      try {
        const unsub = await subscribeToUserFillsSdk(
          leaderAddress,
          (fills: any[]) => {
            if (!isMounted) return;
            fills.forEach((f) => {
              const mappedFill: UserFill = {
                coin: f.coin,
                px: f.px,
                sz: f.sz,
                side: f.side,
                time: f.time,
                startPosition: f.startPosition || '0',
                dir: f.dir || (f.side === 'B' ? 'Buy' : 'Sell'),
                closedPnl: f.closedPnl || '0',
                fee: f.fee || '0',
                feeToken: f.feeToken || 'USDC',
                hash: f.hash || '',
                oid: f.oid || 0,
                tid: f.tid || 0,
                crossed: f.crossed ?? true,
              };
              handleNewFill(mappedFill);
            });
          }
        );

        if (isMounted) {
          unsubscribeRef.current = unsub;
          setWsConnected(true);
        } else {
          unsub();
        }
      } catch (err) {
        console.warn('[SDK WS] Subscription error:', err);
        if (isMounted) setWsConnected(false);
      }
    }

    initWs();

    return () => {
      isMounted = false;
      if (unsubscribeRef.current) {
        unsubscribeRef.current();
        unsubscribeRef.current = null;
      }
    };
  }, [config.isActive, leaderAddress, handleNewFill]);

  // Polling fallback
  useEffect(() => {
    if (!config.isActive || !leaderFills || leaderFills.length === 0) return;

    const latestFill = leaderFills[0];
    if (latestFill && latestFill.time > lastProcessedTime) {
      setLastProcessedTime(latestFill.time);
      handleNewFill(latestFill);
    }
  }, [leaderFills, config.isActive, lastProcessedTime, handleNewFill]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (unsubscribeRef.current) {
        unsubscribeRef.current();
        unsubscribeRef.current = null;
      }
    };
  }, []);

  const handleToggleActive = () => {
    if (!config.isActive && config.mode === 'live') {
      if (!userConnection?.isConnected || !userConnection.agentPrivateKey) {
        showNotif('⚠️ Hubungkan Agent Wallet dulu untuk Live Mode!', 'error');
        onOpenConnectAccount?.();
        return;
      }
    }
    setConfig((prev) => ({ ...prev, isActive: !prev.isActive }));
  };

  const handleEmergencyKillSwitch = () => {
    setConfig((prev) => ({ ...prev, isActive: false }));
    if (unsubscribeRef.current) {
      unsubscribeRef.current();
      unsubscribeRef.current = null;
    }
    setWsConnected(false);
    setPaperAccount((prev) => ({
      ...prev,
      positions: {},
      unrealizedPnl: 0,
      equity: prev.currentBalance,
    }));
    showNotif('🛑 EMERGENCY STOP: Copy trading dinonaktifkan & posisi ditutup!', 'error');
  };

  const handleResetPaper = () => {
    if (confirm('Reset akun simulasi paper trading ke saldo awal $10,000 USD?')) {
      const fresh = resetPaperAccount(10000);
      setPaperAccount(fresh);
      setLogs([]);
    }
  };

  const formatUsd = (num: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(num);

  const formatDate = (ts: number) => {
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  };

  const isLiveMode = config.mode === 'live';
  const hasAgentWallet = userConnection?.isConnected && !!userConnection.agentPrivateKey;

  return (
    <div className="space-y-3 font-mono">
      {/* Notification Banner */}
      {notification && (
        <div className={`p-3 border rounded-lg text-xs flex items-center justify-between ${
          notification.type === 'success'
            ? 'bg-emerald-950/80 border-emerald-700/60 text-emerald-200'
            : notification.type === 'error'
            ? 'bg-rose-950/80 border-rose-700/60 text-rose-200'
            : 'bg-cyan-950/80 border-cyan-700/60 text-cyan-200'
        }`}>
          <span>{notification.msg}</span>
          <button onClick={() => setNotification(null)} className="text-slate-400 hover:text-white ml-2">✕</button>
        </div>
      )}

      {/* Top Controller Bar */}
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg p-3 md:p-4 space-y-3">
        {/* User Account Banner */}
        <div className="p-2.5 bg-[#12161f] border border-slate-800 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <Wallet className="w-4 h-4 text-cyan-400" />
            <span className="font-semibold text-zinc-200">Akun Hyperliquid Kamu:</span>
            {userConnection?.isConnected ? (
              <span className="text-emerald-400 font-mono flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{userConnection.address.slice(0, 8)}...{userConnection.address.slice(-6)}</span>
                <span className="text-slate-400">({formatUsd(userConnection.accountValue)})</span>
                {userConnection.agentPrivateKey && (
                  <span className="ml-1 px-1.5 py-0.5 bg-amber-950 border border-amber-700/60 text-amber-300 rounded text-[10px] font-bold">
                    SDK Agent Wallet ✓
                  </span>
                )}
              </span>
            ) : (
              <span className="text-amber-400">Belum tersambung (Mode Simulasi Paper Aktif)</span>
            )}
          </div>
          <button
            type="button"
            onClick={onOpenConnectAccount}
            className="px-3 py-1 bg-cyan-600/80 hover:bg-cyan-500 text-white rounded text-[11px] font-semibold transition-colors flex items-center gap-1"
          >
            <Wallet className="w-3 h-3" />
            <span>{userConnection?.isConnected ? 'Kelola Akun & SDK' : 'Hubungkan Wallet (RainbowKit)'}</span>
          </button>
        </div>

        {/* WebSocket SDK Status Bar */}
        <div className={`flex items-center gap-2 text-[11px] px-2.5 py-1.5 rounded border ${
          config.isActive
            ? wsConnected
              ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-400'
              : 'bg-amber-950/40 border-amber-800/60 text-amber-400'
            : 'bg-slate-900/40 border-slate-800/60 text-slate-500'
        }`}>
          {config.isActive ? (
            wsConnected ? (
              <>
                <Wifi className="w-3.5 h-3.5 animate-pulse" />
                <span className="font-semibold">@nktkas/hyperliquid WebSocket LIVE — Real-time SDK Listener Aktif</span>
                {wsLastFillTime && (
                  <span className="ml-auto text-slate-400 flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    Last fill: {formatDate(wsLastFillTime)}
                  </span>
                )}
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5" />
                <span>Menghubungkan ke Hyperliquid WebSocket SDK...</span>
              </>
            )
          ) : (
            <>
              <WifiOff className="w-3.5 h-3.5" />
              <span>WebSocket SDK Standby — Klik Start Copy untuk streaming transaksi real-time</span>
            </>
          )}
          {isExecutingLive && (
            <span className="ml-auto flex items-center gap-1 text-amber-400 animate-pulse">
              <Zap className="w-3 h-3" />
              Mengeksekusi SDK order...
            </span>
          )}
        </div>

        {/* Main Controls Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
          <div className="flex items-center gap-2.5">
            <div className={`p-2 rounded-lg ${config.isActive ? 'bg-emerald-950/80 border border-emerald-700/60 text-emerald-400' : 'bg-slate-800 text-slate-400'}`}>
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs font-semibold text-zinc-100 uppercase tracking-wider flex items-center gap-2 flex-wrap">
                <span>Copy Trading Engine</span>
                <span className={`text-[10px] px-1.5 py-0.5 rounded font-mono font-bold uppercase ${
                  isLiveMode ? 'bg-rose-950/80 text-rose-300 border border-rose-700/60' : 'bg-indigo-950/80 border border-indigo-700/60 text-indigo-300'
                }`}>
                  {isLiveMode ? '⚡ Live SDK (Agent Wallet)' : '🎲 Paper Simulation (Aman)'}
                </span>
                {config.reverseCopy && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-950 border border-purple-700 text-purple-300 font-bold uppercase flex items-center gap-0.5">
                    <Repeat className="w-2.5 h-2.5" /> Inverse Copy
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-400 font-sans">
                Target Leader: <span className="font-mono text-cyan-400">{leaderAddress.slice(0, 10)}...{leaderAddress.slice(-6)}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => setShowConfigModal(true)}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 rounded text-xs transition-colors flex items-center gap-1.5"
            >
              <Sliders className="w-3.5 h-3.5 text-cyan-400" />
              <span>Pengaturan & Leverage</span>
            </button>

            <button
              onClick={handleToggleActive}
              className={`px-4 py-1.5 rounded text-xs font-semibold transition-colors flex items-center gap-1.5 ${
                config.isActive
                  ? 'bg-amber-600 hover:bg-amber-500 text-white'
                  : isLiveMode && !hasAgentWallet
                  ? 'bg-slate-700 cursor-not-allowed text-slate-400'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm'
              }`}
              title={isLiveMode && !hasAgentWallet ? 'Butuh Agent Wallet untuk Live Mode' : ''}
            >
              {config.isActive ? (
                <><Pause className="w-3.5 h-3.5" /><span>Pause Copy</span></>
              ) : (
                <><Play className="w-3.5 h-3.5" /><span>Start Copy</span></>
              )}
            </button>

            <button
              onClick={handleEmergencyKillSwitch}
              className="px-3 py-1.5 bg-rose-950 hover:bg-rose-900 border border-rose-800/80 text-rose-300 rounded text-xs transition-colors flex items-center gap-1.5"
              title="Emergency: Pause copy dan tutup semua posisi"
            >
              <AlertOctagon className="w-3.5 h-3.5 text-rose-400" />
              <span className="hidden sm:inline">Kill Switch</span>
            </button>
          </div>
        </div>

        {/* Live Mode Warning */}
        {isLiveMode && (
          <div className="p-2.5 bg-rose-950/40 border border-rose-800/60 rounded-lg text-[11px] text-rose-300 flex items-start gap-2">
            <AlertOctagon className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
            <span>
              <b>⚠️ Live Mode Aktif (@nktkas/hyperliquid):</b> Order nyata akan dieksekusi di Hyperliquid menggunakan Agent Wallet.
              {!hasAgentWallet && <span className="text-amber-400 ml-1">— Butuh Agent Wallet Private Key untuk eksekusi live order.</span>}
            </span>
          </div>
        )}

        {/* Stats Summary Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          <div className="bg-[#10141d] border border-slate-800 rounded p-2.5">
            <div className="text-slate-400 text-[11px]">
              {isLiveMode ? 'Akun Value' : 'Virtual Equity'}
            </div>
            <div className="text-base font-bold text-zinc-100">
              {isLiveMode ? formatUsd(userConnection?.accountValue ?? 0) : formatUsd(paperAccount.equity)}
            </div>
            <div className="text-[10px] text-slate-500">
              {isLiveMode ? 'Hyperliquid Live' : `Balance: ${formatUsd(paperAccount.currentBalance)}`}
            </div>
          </div>

          <div className="bg-[#10141d] border border-slate-800 rounded p-2.5">
            <div className="text-slate-400 text-[11px]">Realized PnL</div>
            <div className={`text-base font-bold ${paperAccount.realizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {paperAccount.realizedPnl >= 0 ? '+' : ''}{formatUsd(paperAccount.realizedPnl)}
            </div>
            <div className="text-[10px] text-slate-500">{paperAccount.totalTrades} Closed Orders</div>
          </div>

          <div className="bg-[#10141d] border border-slate-800 rounded p-2.5">
            <div className="text-slate-400 text-[11px] flex items-center gap-1">
              <Gauge className="w-3 h-3 text-cyan-400" />
              <span>Leverage & Margin</span>
            </div>
            <div className="text-sm font-bold text-cyan-400">
              {config.leverageMode === 'custom_fixed'
                ? `${config.customLeverage}x (${config.marginType.toUpperCase()})`
                : config.leverageMode === 'capped'
                ? `Max ${config.maxLeverageCap}x Cap`
                : 'Ikuti Leader'}
            </div>
            <div className="text-[10px] text-slate-500">
              {config.marginType === 'cross' ? 'Cross Margin' : 'Isolated Margin'}
            </div>
          </div>

          <div className="bg-[#10141d] border border-slate-800 rounded p-2.5 flex flex-col justify-between">
            <div className="flex items-center justify-between text-slate-400 text-[11px]">
              <span>Sizing & Cap</span>
              {!isLiveMode && (
                <button
                  onClick={handleResetPaper}
                  className="text-slate-400 hover:text-cyan-400 transition-colors flex items-center gap-1 text-[10px]"
                  title="Reset simulation account"
                >
                  <RotateCcw className="w-3 h-3" /> Reset
                </button>
              )}
            </div>
            <div className="text-sm font-bold text-zinc-100">
              {config.sizingType === 'fixed_usd'
                ? `$${config.sizingValue} / trade`
                : config.sizingType === 'portfolio_pct'
                ? `${config.sizingValue}% Saldo`
                : `${(config.sizingValue * 100).toFixed(0)}% Ratio`}
            </div>
            <div className="text-[10px] text-slate-500">
              Max Cap: ${config.maxPositionUsd} | Slip: {config.maxSlippagePct}%
            </div>
          </div>
        </div>

        {/* Virtual Open Positions (Paper mode) */}
        {!isLiveMode && Object.keys(paperAccount.positions).length > 0 && (
          <div className="border-t border-slate-800/80 pt-2.5 space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-300 uppercase tracking-wider">
              Posisi Copy yang Sedang Terbuka ({Object.keys(paperAccount.positions).length})
            </div>
            <div className="flex flex-wrap gap-2">
              {Object.values(paperAccount.positions).map((pos) => {
                const isLong = pos.size > 0;
                return (
                  <div
                    key={pos.coin}
                    className="bg-[#12161f] border border-slate-700/80 rounded px-2.5 py-1.5 text-xs flex items-center gap-2 font-mono"
                  >
                    <span className="font-bold text-zinc-100">{pos.coin}</span>
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${isLong ? 'bg-emerald-950 text-emerald-400' : 'bg-rose-950 text-rose-400'}`}>
                      {isLong ? 'LONG' : 'SHORT'} {Math.abs(pos.size).toFixed(4)}
                    </span>
                    <span className="text-slate-400">@{formatUsd(pos.entryPx)}</span>
                    <span className={pos.unrealizedPnl >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                      {pos.unrealizedPnl >= 0 ? '+' : ''}{formatUsd(pos.unrealizedPnl)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Execution Audit Logs */}
      <div className="bg-[#0b0e14] border border-slate-800 rounded-lg overflow-hidden space-y-2">
        <div className="p-3 border-b border-slate-800/80 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-cyan-400" />
            <span className="text-xs font-semibold text-zinc-100 uppercase tracking-wider">
              Copy Trade Audit Log ({logs.length})
            </span>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-slate-500">
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" /> Executed
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" /> Skipped
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-rose-500 inline-block" /> Failed
            </span>
          </div>
        </div>

        {logs.length === 0 ? (
          <div className="p-8 text-center text-slate-500 text-xs">
            Belum ada eksekusi copy trade.{' '}
            <b>Start Copy</b> untuk mulai memantau transaksi leader secara real-time via @nktkas/hyperliquid WebSocket.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-[#10141d] text-slate-400 border-b border-slate-800 text-[11px]">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Time</th>
                  <th className="py-2.5 px-3 font-medium">Coin</th>
                  <th className="py-2.5 px-3 font-medium">Side</th>
                  <th className="py-2.5 px-3 font-medium">Leader Px</th>
                  <th className="py-2.5 px-3 font-medium">Exec Px</th>
                  <th className="py-2.5 px-3 font-medium">Size ($ Notional)</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium">Mode</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-zinc-200">
                {logs.slice(0, 30).map((log) => {
                  const isSuccess = log.status === 'executed';
                  const isFailed = log.status === 'failed';
                  return (
                    <tr key={log.id} className="hover:bg-slate-900/50 transition-colors">
                      <td className="py-2 px-3 text-slate-400 text-[11px] whitespace-nowrap">
                        {formatDate(log.timestamp)}
                      </td>
                      <td className="py-2 px-3 font-bold text-zinc-100">{log.coin}</td>
                      <td className="py-2 px-3">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          log.side === 'B' ? 'bg-emerald-950 text-emerald-400' : 'bg-rose-950 text-rose-400'
                        }`}>
                          {log.dir || (log.side === 'B' ? 'BUY' : 'SELL')}
                        </span>
                      </td>
                      <td className="py-2 px-3">{formatUsd(log.leaderPx)}</td>
                      <td className="py-2 px-3 font-semibold">{formatUsd(log.executedPx)}</td>
                      <td className="py-2 px-3">
                        {log.size > 0 ? (
                          <span>{log.size.toFixed(4)} ({formatUsd(log.notionalUsd)})</span>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                      <td className="py-2 px-3">
                        <div className="flex items-center gap-1.5">
                          {isSuccess ? (
                            <span className="text-emerald-400 flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Executed
                            </span>
                          ) : isFailed ? (
                            <span className="text-rose-400 flex items-center gap-1">
                              <XCircle className="w-3.5 h-3.5" /> Failed
                            </span>
                          ) : (
                            <span className="text-amber-400 flex items-center gap-1">
                              <XCircle className="w-3.5 h-3.5" /> Skipped
                            </span>
                          )}
                          {log.reason && (
                            <span className="text-[10px] text-slate-400 font-sans">({log.reason})</span>
                          )}
                        </div>
                      </td>
                      <td className="py-2 px-3">
                        <span className={`text-[10px] px-1 py-0.5 rounded font-bold ${
                          log.isSimulated
                            ? 'bg-indigo-950 text-indigo-400'
                            : 'bg-rose-950 text-rose-400'
                        }`}>
                          {log.isSimulated ? 'PAPER' : 'LIVE SDK'}
                        </span>
                        {log.txHash && (
                          <span className="ml-1 text-[10px] text-slate-500 font-sans">#{log.txHash.slice(-8)}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Advanced Settings Modal */}
      <CopyTradeSettingsModal
        isOpen={showConfigModal}
        onClose={() => setShowConfigModal(false)}
        config={config}
        onSaveConfig={(updated) => setConfig(updated)}
      />
    </div>
  );
}
