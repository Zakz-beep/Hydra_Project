import {
  UserFill,
  CopyTradeConfig,
  CopyTradeExecutionLog,
  PaperAccountState,
} from './types';

const PAPER_STORAGE_KEY = 'hl_copy_paper_account_v1';
const LOGS_STORAGE_KEY = 'hl_copy_execution_logs_v1';

export function calculateCopySize(
  config: CopyTradeConfig,
  leaderFill: UserFill,
  userEquity: number,
  leaderEquity: number,
  currentPrice: number
): { size: number; notional: number; reason?: string } {
  const leaderSz = parseFloat(leaderFill.sz) || 0;
  const leaderPx = parseFloat(leaderFill.px) || currentPrice;
  const leaderNotional = leaderSz * leaderPx;

  if (currentPrice <= 0 || leaderNotional <= 0) {
    return { size: 0, notional: 0, reason: 'Invalid price or size' };
  }

  let copyNotional = 0;

  switch (config.sizingType) {
    case 'fixed_usd':
      copyNotional = config.sizingValue;
      break;

    case 'portfolio_pct':
      copyNotional = userEquity * (config.sizingValue / 100);
      break;

    case 'multiplier':
      copyNotional = leaderNotional * config.sizingValue;
      break;

    case 'proportional':
      if (leaderEquity > 0 && userEquity > 0) {
        const ratio = userEquity / leaderEquity;
        copyNotional = leaderNotional * ratio;
      } else {
        copyNotional = config.sizingValue; // fallback to configured value
      }
      break;

    default:
      copyNotional = config.sizingValue;
  }

  // Apply maximum position cap
  if (config.maxPositionUsd > 0 && copyNotional > config.maxPositionUsd) {
    copyNotional = config.maxPositionUsd;
  }

  const copySize = copyNotional / currentPrice;
  return {
    size: Number(copySize.toFixed(5)),
    notional: Number(copyNotional.toFixed(2)),
  };
}

export function checkSlippage(
  leaderPx: number,
  currentPx: number,
  maxSlippagePct: number
): { isAcceptable: boolean; slippagePct: number } {
  if (leaderPx <= 0 || currentPx <= 0) {
    return { isAcceptable: false, slippagePct: 999 };
  }

  const diff = Math.abs(currentPx - leaderPx);
  const slippagePct = (diff / leaderPx) * 100;
  const isAcceptable = slippagePct <= maxSlippagePct;

  return {
    isAcceptable,
    slippagePct: Number(slippagePct.toFixed(3)),
  };
}

export function isTradeAllowed(
  config: CopyTradeConfig,
  coin: string,
  side: 'B' | 'A'
): { allowed: boolean; reason?: string } {
  if (!config.isActive) {
    return { allowed: false, reason: 'Copy trade config is paused' };
  }

  // Direction filter
  if (config.directionFilter === 'long_only' && side !== 'B') {
    return { allowed: false, reason: 'Config set to Long Only' };
  }
  if (config.directionFilter === 'short_only' && side !== 'A') {
    return { allowed: false, reason: 'Config set to Short Only' };
  }

  // Coin filter
  if (config.blockedCoins && config.blockedCoins.includes(coin.toUpperCase())) {
    return { allowed: false, reason: `Coin ${coin} is blacklisted` };
  }
  if (
    config.allowedCoins &&
    config.allowedCoins.length > 0 &&
    !config.allowedCoins.includes(coin.toUpperCase())
  ) {
    return { allowed: false, reason: `Coin ${coin} is not in whitelist` };
  }

  return { allowed: true };
}

export function getInitialPaperAccount(initialBalance = 10000): PaperAccountState {
  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem(PAPER_STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
  }

  return {
    initialBalance,
    currentBalance: initialBalance,
    equity: initialBalance,
    unrealizedPnl: 0,
    realizedPnl: 0,
    totalTrades: 0,
    positions: {},
  };
}

export function savePaperAccount(account: PaperAccountState): void {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(PAPER_STORAGE_KEY, JSON.stringify(account));
    } catch {
      // ignore
    }
  }
}

export function resetPaperAccount(initialBalance = 10000): PaperAccountState {
  const fresh = {
    initialBalance,
    currentBalance: initialBalance,
    equity: initialBalance,
    unrealizedPnl: 0,
    realizedPnl: 0,
    totalTrades: 0,
    positions: {},
  };
  savePaperAccount(fresh);
  return fresh;
}

export function executePaperTrade(
  currentAccount: PaperAccountState,
  leaderFill: UserFill,
  config: CopyTradeConfig,
  currentPrice: number,
  leaderEquity = 500000
): { account: PaperAccountState; log: CopyTradeExecutionLog } {
  const leaderPx = parseFloat(leaderFill.px) || currentPrice;
  const checkAllow = isTradeAllowed(config, leaderFill.coin, leaderFill.side);

  if (!checkAllow.allowed) {
    return {
      account: currentAccount,
      log: {
        id: `sim-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        configId: config.id || 'default',
        leaderAddress: config.leaderAddress,
        timestamp: Date.now(),
        coin: leaderFill.coin,
        side: leaderFill.side,
        dir: leaderFill.dir,
        leaderPx,
        executedPx: currentPrice,
        size: 0,
        notionalUsd: 0,
        slippagePct: 0,
        status: 'skipped_filter',
        reason: checkAllow.reason,
        isSimulated: true,
      },
    };
  }

  const { isAcceptable, slippagePct } = checkSlippage(
    leaderPx,
    currentPrice,
    config.maxSlippagePct
  );

  if (!isAcceptable) {
    return {
      account: currentAccount,
      log: {
        id: `sim-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        configId: config.id || 'default',
        leaderAddress: config.leaderAddress,
        timestamp: Date.now(),
        coin: leaderFill.coin,
        side: leaderFill.side,
        dir: leaderFill.dir,
        leaderPx,
        executedPx: currentPrice,
        size: 0,
        notionalUsd: 0,
        slippagePct,
        status: 'skipped_slippage',
        reason: `Slippage (${slippagePct}%) exceeded tolerance (${config.maxSlippagePct}%)`,
        isSimulated: true,
      },
    };
  }

  // Handle Reverse Copy if enabled
  let effectiveSide: 'B' | 'A' = leaderFill.side;
  let effectiveDir = leaderFill.dir;
  if (config.reverseCopy) {
    effectiveSide = leaderFill.side === 'B' ? 'A' : 'B';
    effectiveDir = leaderFill.side === 'B' ? 'Sell (Inverted)' : 'Buy (Inverted)';
  }

  // Max concurrent open positions check
  const coin = leaderFill.coin;
  const existingPos = currentAccount.positions[coin];
  if (!existingPos && config.maxOpenPositions > 0 && Object.keys(currentAccount.positions).length >= config.maxOpenPositions) {
    return {
      account: currentAccount,
      log: {
        id: `sim-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        configId: config.id || 'default',
        leaderAddress: config.leaderAddress,
        timestamp: Date.now(),
        coin,
        side: effectiveSide,
        dir: effectiveDir,
        leaderPx,
        executedPx: currentPrice,
        size: 0,
        notionalUsd: 0,
        slippagePct,
        status: 'skipped_cap',
        reason: `Max concurrent positions limit (${config.maxOpenPositions}) reached`,
        isSimulated: true,
      },
    };
  }

  const { size, notional } = calculateCopySize(
    config,
    leaderFill,
    currentAccount.equity,
    leaderEquity,
    currentPrice
  );

  if (size <= 0 || notional <= 0) {
    return {
      account: currentAccount,
      log: {
        id: `sim-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        configId: config.id || 'default',
        leaderAddress: config.leaderAddress,
        timestamp: Date.now(),
        coin: leaderFill.coin,
        side: effectiveSide,
        dir: effectiveDir,
        leaderPx,
        executedPx: currentPrice,
        size: 0,
        notionalUsd: 0,
        slippagePct,
        status: 'skipped_cap',
        reason: 'Calculated size is zero or cap reached',
        isSimulated: true,
      },
    };
  }

  // Update paper account positions
  const isBuy = effectiveSide === 'B';
  const newPositions = { ...currentAccount.positions };
  let realizedChange = 0;

  const existing = newPositions[coin];
  if (!existing) {
    // Open new position
    newPositions[coin] = {
      coin,
      size: isBuy ? size : -size,
      entryPx: currentPrice,
      currentPx: currentPrice,
      notional,
      unrealizedPnl: 0,
    };
  } else {
    // Modify existing position
    const oldSz = existing.size;
    const sameSide = (oldSz > 0 && isBuy) || (oldSz < 0 && !isBuy);

    if (sameSide) {
      // Adding to position
      const totalSz = isBuy ? oldSz + size : oldSz - size;
      const totalNotional = Math.abs(oldSz) * existing.entryPx + size * currentPrice;
      const newEntryPx = totalNotional / Math.abs(totalSz);

      newPositions[coin] = {
        ...existing,
        size: totalSz,
        entryPx: newEntryPx,
        currentPx: currentPrice,
        notional: Math.abs(totalSz) * currentPrice,
        unrealizedPnl: totalSz > 0 ? (currentPrice - newEntryPx) * totalSz : (newEntryPx - currentPrice) * Math.abs(totalSz),
      };
    } else {
      // Reducing or flipping position
      const closeSz = Math.min(Math.abs(oldSz), size);
      const pnlPerUnit = oldSz > 0 ? currentPrice - existing.entryPx : existing.entryPx - currentPrice;
      realizedChange = closeSz * pnlPerUnit;

      const remainingSz = oldSz > 0 ? oldSz - size : oldSz + size;
      if (Math.abs(remainingSz) < 0.0001) {
        delete newPositions[coin];
      } else {
        newPositions[coin] = {
          ...existing,
          size: remainingSz,
          currentPx: currentPrice,
          notional: Math.abs(remainingSz) * currentPrice,
          unrealizedPnl: remainingSz > 0 ? (currentPrice - existing.entryPx) * remainingSz : (existing.entryPx - currentPrice) * Math.abs(remainingSz),
        };
      }
    }
  }

  // Compute updated account equity
  let totalUpnl = 0;
  for (const pos of Object.values(newPositions)) {
    totalUpnl += pos.unrealizedPnl;
  }

  const updatedBalance = currentAccount.currentBalance + realizedChange;
  const updatedAccount: PaperAccountState = {
    ...currentAccount,
    currentBalance: updatedBalance,
    equity: updatedBalance + totalUpnl,
    realizedPnl: currentAccount.realizedPnl + realizedChange,
    unrealizedPnl: totalUpnl,
    totalTrades: currentAccount.totalTrades + 1,
    positions: newPositions,
  };

  savePaperAccount(updatedAccount);

  const log: CopyTradeExecutionLog = {
    id: `sim-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    configId: config.id || 'default',
    leaderAddress: config.leaderAddress,
    timestamp: Date.now(),
    coin,
    side: leaderFill.side,
    dir: leaderFill.dir,
    leaderPx,
    executedPx: currentPrice,
    size,
    notionalUsd: notional,
    slippagePct,
    status: 'executed',
    isSimulated: true,
    pnlUsd: realizedChange !== 0 ? Number(realizedChange.toFixed(2)) : undefined,
  };

  saveExecutionLog(log);
  return { account: updatedAccount, log };
}

export function getExecutionLogs(): CopyTradeExecutionLog[] {
  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem(LOGS_STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
  }
  return [];
}

export function saveExecutionLog(log: CopyTradeExecutionLog): void {
  if (typeof window !== 'undefined') {
    try {
      const current = getExecutionLogs();
      const updated = [log, ...current].slice(0, 200); // keep last 200 logs
      localStorage.setItem(LOGS_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // ignore
    }
  }
}
