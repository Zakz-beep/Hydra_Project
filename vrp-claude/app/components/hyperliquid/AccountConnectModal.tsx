'use client';

import React, { useState, useEffect } from 'react';
import { useAccount, useDisconnect, useSignMessage, useWalletClient, useBalance } from 'wagmi';
import { ConnectButton } from '@rainbow-me/rainbowkit';
import { verifyMessage } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { UserAccountConnection } from '@/app/lib/hyperliquid/types';
import { isValidEvmAddress, fetchClearinghouseState } from '@/app/lib/hyperliquid/hyperliquidClient';
import { approveAgentWithConnectedWallet } from '@/app/lib/hyperliquid/hyperliquidSdk';
import {
  Wallet,
  Key,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  LogOut,
  RefreshCw,
  Zap,
  PenTool,
  Sparkles,
  Copy,
  Check,
} from 'lucide-react';

interface AccountConnectModalProps {
  isOpen: boolean;
  onClose: () => void;
  connection: UserAccountConnection | null;
  onSaveConnection: (conn: UserAccountConnection) => void;
  onDisconnect: () => void;
}

export default function AccountConnectModal({
  isOpen,
  onClose,
  connection,
  onSaveConnection,
  onDisconnect,
}: AccountConnectModalProps) {
  // Wagmi hooks
  const { address: wagmiAddress, isConnected: isWagmiConnected, connector } = useAccount();
  const { disconnect: disconnectWagmi } = useDisconnect();
  const { data: walletClient } = useWalletClient();
  const { signMessageAsync } = useSignMessage();
  const { data: balanceData } = useBalance({ address: wagmiAddress });

  // State
  const [activeTab, setActiveTab] = useState<'rainbowkit' | 'manual'>('rainbowkit');
  const [manualAddress, setManualAddress] = useState(connection?.address || '');
  const [agentPrivateKey, setAgentPrivateKey] = useState(connection?.agentPrivateKey || '');
  const [signatureStatus, setSignatureStatus] = useState<{
    signed: boolean;
    sig?: string;
    error?: string;
  }>({ signed: false });
  const [isSigning, setIsSigning] = useState(false);
  const [isApprovingAgent, setIsApprovingAgent] = useState(false);
  const [approvalSuccessMsg, setApprovalSuccessMsg] = useState<string | null>(null);
  const [isLoadingHl, setIsLoadingHl] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedKey, setCopiedKey] = useState(false);

  // Sync Wagmi address when connected
  useEffect(() => {
    if (isWagmiConnected && wagmiAddress) {
      setManualAddress(wagmiAddress);
    }
  }, [isWagmiConnected, wagmiAddress]);

  if (!isOpen) return null;

  // ─── Request Signature from Connected Wallet (MetaMask / Rabby / WalletConnect) ──
  const handleRequestSignature = async () => {
    if (!wagmiAddress) {
      setErrorMsg('Sambungkan wallet terlebih dahulu.');
      return;
    }

    setIsSigning(true);
    setErrorMsg('');

    try {
      const timestamp = new Date().toISOString();
      const message = `Hydra Hyperliquid Copy Trade Engine\nVerifikasi Kepemilikan Wallet:\nAddress: ${wagmiAddress}\nTimestamp: ${timestamp}\nPlatform: Hydra Terminal`;

      const sig = await signMessageAsync({ message });

      const isValid = await verifyMessage({
        address: wagmiAddress,
        message,
        signature: sig,
      });

      if (isValid) {
        setSignatureStatus({
          signed: true,
          sig: `${sig.slice(0, 10)}...${sig.slice(-8)}`,
        });
      } else {
        setSignatureStatus({
          signed: false,
          error: 'Verifikasi tanda tangan gagal.',
        });
      }
    } catch (err: any) {
      setSignatureStatus({
        signed: false,
        error: err.message || 'Pengguna membatalkan tanda tangan.',
      });
    } finally {
      setIsSigning(false);
    }
  };

  // ─── 1-Click Generate & Approve Agent Wallet on Hyperliquid via Connected Wallet ─
  const handleGenerateAndApproveAgent = async () => {
    if (!walletClient || !wagmiAddress) {
      setErrorMsg('Sambungkan wallet (MetaMask / Rabby) terlebih dahulu.');
      return;
    }

    setIsApprovingAgent(true);
    setErrorMsg('');
    setApprovalSuccessMsg(null);

    try {
      // 1. Generate new Agent keypair
      const newPrivateKey = generatePrivateKey();
      const agentAccount = privateKeyToAccount(newPrivateKey);

      // 2. Request user to sign approveAgent on Hyperliquid via connected wallet
      await approveAgentWithConnectedWallet(
        walletClient,
        agentAccount.address,
        'HydraAgent'
      );

      // 3. Save new agent key
      setAgentPrivateKey(newPrivateKey);
      setApprovalSuccessMsg(
        `Agent Wallet (${agentAccount.address.slice(0, 6)}...${agentAccount.address.slice(-4)}) berhasil disetujui di Hyperliquid!`
      );
    } catch (err: any) {
      setErrorMsg(
        err.message || 'Gagal menyetujui Agent Wallet di Hyperliquid. Pastikan jaringan & saldo mencukupi.'
      );
    } finally {
      setIsApprovingAgent(false);
    }
  };

  // ─── Save Connection to App State ──────────────────────────────────────────
  const handleConfirmConnection = async () => {
    const targetAddr = (activeTab === 'rainbowkit' && wagmiAddress)
      ? wagmiAddress.toLowerCase()
      : manualAddress.trim().toLowerCase();

    if (!isValidEvmAddress(targetAddr)) {
      setErrorMsg('Alamat wallet harus berupa alamat EVM valid (0x... 40 hex char)');
      return;
    }

    setIsLoadingHl(true);
    setErrorMsg('');

    try {
      // Query clearinghouse state from Hyperliquid
      const chs = await fetchClearinghouseState(targetAddr);
      const margin = chs.marginSummary || { accountValue: '0', totalMarginUsed: '0', totalNtlPos: '0' };
      const accountVal = parseFloat(margin.accountValue) || 0;
      const marginUsed = parseFloat(margin.totalMarginUsed) || 0;
      const notional = parseFloat(margin.totalNtlPos) || 0;

      const hasAgent = !!agentPrivateKey.trim();

      const newConn: UserAccountConnection = {
        address: targetAddr,
        agentAddress: hasAgent ? privateKeyToAccount(agentPrivateKey.trim() as `0x${string}`).address : undefined,
        agentPrivateKey: hasAgent ? agentPrivateKey.trim() : undefined,
        connectionType: hasAgent ? 'agent_wallet' : 'view_only',
        isConnected: true,
        accountValue: accountVal,
        availableMargin: Math.max(0, accountVal - marginUsed),
        totalNotionalPos: notional,
        connectedAt: new Date().toISOString(),
      };

      onSaveConnection(newConn);
      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || 'Gagal mengambil data dari Hyperliquid. Pastikan alamat benar.');
    } finally {
      setIsLoadingHl(false);
    }
  };

  const handleDisconnectAll = () => {
    disconnectWagmi();
    onDisconnect();
    setSignatureStatus({ signed: false });
    setAgentPrivateKey('');
    onClose();
  };

  const formatUsd = (num: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(num);

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 font-mono">
      <div className="bg-[#10141d] border border-slate-700 rounded-lg p-5 max-w-xl w-full space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <div className="p-1.5 bg-cyan-950 border border-cyan-700/60 rounded text-cyan-400">
              <Wallet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-zinc-100">
                Koneksi Wallet Hyperliquid
              </h3>
              <p className="text-[11px] text-slate-400 font-sans">
                RainbowKit + Wagmi + Viem & @nktkas/hyperliquid SDK
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white text-xs">✕</button>
        </div>

        {errorMsg && (
          <div className="p-3 bg-rose-950/60 border border-rose-800 rounded text-xs text-rose-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {approvalSuccessMsg && (
          <div className="p-3 bg-emerald-950/60 border border-emerald-700 rounded text-xs text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            <span>{approvalSuccessMsg}</span>
          </div>
        )}

        {/* Existing Active Connection Card */}
        {connection?.isConnected && (
          <div className="p-3 bg-emerald-950/30 border border-emerald-700/60 rounded-lg space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" /> Akun Terhubung
              </span>
              <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-emerald-900/60 text-emerald-300">
                {connection.connectionType === 'agent_wallet' ? '⚡ Agent Wallet (Live Ready)' : '🎲 View Only (Paper Ready)'}
              </span>
            </div>

            <div className="text-zinc-200">
              <span className="text-slate-400 text-[11px] block">Master Address:</span>
              <span className="font-mono text-cyan-300 break-all">{connection.address}</span>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-emerald-900/40">
              <div>
                <span className="text-slate-400 text-[11px] block">Hyperliquid Equity:</span>
                <span className="font-bold text-zinc-100">{formatUsd(connection.accountValue)}</span>
              </div>
              <div>
                <span className="text-slate-400 text-[11px] block">Free Margin:</span>
                <span className="font-bold text-emerald-400">{formatUsd(connection.availableMargin)}</span>
              </div>
            </div>
          </div>
        )}

        {/* Tab Selection */}
        <div className="grid grid-cols-2 gap-2 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab('rainbowkit')}
            className={`py-2 px-3 rounded border text-left transition-colors ${
              activeTab === 'rainbowkit'
                ? 'bg-cyan-950/80 border-cyan-500 text-cyan-200'
                : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-zinc-200'
            }`}
          >
            <div className="font-bold flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-cyan-400" />
              <span>RainbowKit Connect</span>
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              MetaMask, Rabby, WalletConnect
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('manual')}
            className={`py-2 px-3 rounded border text-left transition-colors ${
              activeTab === 'manual'
                ? 'bg-cyan-950/80 border-cyan-500 text-cyan-200'
                : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-zinc-200'
            }`}
          >
            <div className="font-bold flex items-center gap-1.5">
              <Key className="w-3.5 h-3.5 text-cyan-400" />
              <span>Input Manual / Watch-Only</span>
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              Masukkan alamat tanpa ekstensi wallet
            </div>
          </button>
        </div>

        {/* Tab 1: RainbowKit + Wagmi + Viem */}
        {activeTab === 'rainbowkit' && (
          <div className="space-y-4 text-xs">
            {/* RainbowKit Connect Button Row */}
            <div className="p-3 bg-[#131822] border border-slate-800 rounded-lg flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="text-slate-300 font-semibold block">Status Browser Wallet:</span>
                <span className="text-[11px] text-slate-500">
                  {isWagmiConnected
                    ? `Terhubung ke ${connector?.name || 'Wallet'} (${balanceData ? `${parseFloat(balanceData.formatted).toFixed(4)} ${balanceData.symbol}` : ''})`
                    : 'Pilih MetaMask, Rabby, atau scan QR WalletConnect'}
                </span>
              </div>
              <div className="scale-95 origin-right">
                <ConnectButton
                  showBalance={false}
                  chainStatus="icon"
                  accountStatus="avatar"
                />
              </div>
            </div>

            {/* When Wallet Connected */}
            {isWagmiConnected && wagmiAddress && (
              <div className="space-y-3 p-3 bg-[#131822] border border-slate-800 rounded-lg">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400 text-[11px]">Terdeteksi Alamat:</span>
                  <span className="font-mono text-cyan-400 font-bold">{wagmiAddress}</span>
                </div>

                {/* Request Signature Feature */}
                <div className="pt-2 border-t border-slate-800/80 space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-semibold text-zinc-200 block">1. Verifikasi Tanda Tangan Wallet</span>
                      <span className="text-[11px] text-slate-400">
                        Meminta signature dari MetaMask/Rabby untuk memverifikasi kepemilikan address.
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={handleRequestSignature}
                      disabled={isSigning}
                      className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                    >
                      {isSigning ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>Menunggu Wallet...</span>
                        </>
                      ) : (
                        <>
                          <PenTool className="w-3.5 h-3.5" />
                          <span>Minta Signature</span>
                        </>
                      )}
                    </button>
                  </div>

                  {signatureStatus.signed && (
                    <div className="p-2 bg-emerald-950/40 border border-emerald-800/60 rounded text-[11px] text-emerald-300 flex items-center justify-between">
                      <span className="flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Signature Valid & Terverifikasi
                      </span>
                      <span className="font-mono text-slate-400">{signatureStatus.sig}</span>
                    </div>
                  )}

                  {signatureStatus.error && (
                    <div className="p-2 bg-rose-950/40 border border-rose-800/60 rounded text-[11px] text-rose-300">
                      {signatureStatus.error}
                    </div>
                  )}
                </div>

                {/* 1-Click Approve Agent Wallet Feature */}
                <div className="pt-2 border-t border-slate-800/80 space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-semibold text-zinc-200 block">2. Setup Agent Wallet (Live Copy Trade)</span>
                      <span className="text-[11px] text-slate-400">
                        Generate sub-key dan minta approval langsung via MetaMask/Rabby ke Hyperliquid.
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={handleGenerateAndApproveAgent}
                      disabled={isApprovingAgent}
                      className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                    >
                      {isApprovingAgent ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>Menyetujui di HL...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>1-Click Approve Agent</span>
                        </>
                      )}
                    </button>
                  </div>

                  {agentPrivateKey && (
                    <div className="p-2.5 bg-[#181d28] border border-cyan-800/60 rounded space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-cyan-400 font-semibold flex items-center gap-1">
                          <ShieldCheck className="w-3.5 h-3.5" /> Agent Private Key Tersimpan (Lokal):
                        </span>
                        <button
                          type="button"
                          onClick={() => copyToClipboard(agentPrivateKey)}
                          className="text-slate-400 hover:text-white flex items-center gap-1 text-[10px]"
                        >
                          {copiedKey ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedKey ? 'Disalin' : 'Salin Key'}</span>
                        </button>
                      </div>
                      <div className="font-mono text-[10px] text-slate-300 break-all bg-black/40 p-1.5 rounded">
                        {agentPrivateKey.slice(0, 10)}...{agentPrivateKey.slice(-8)}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        Private key ini hanya disimpan di browser localStorage kamu untuk menandatangani live order copy trading.
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Manual EVM Address Input */}
        {activeTab === 'manual' && (
          <div className="space-y-3 text-xs">
            <div>
              <label className="text-slate-300 block mb-1 font-semibold">
                Alamat Wallet Utama Hyperliquid (0x...):
              </label>
              <input
                type="text"
                value={manualAddress}
                onChange={(e) => setManualAddress(e.target.value)}
                placeholder="0x..."
                className="w-full bg-[#181d28] border border-slate-700 rounded px-3 py-2 text-zinc-100 focus:outline-none focus:border-cyan-500"
              />
            </div>

            <div>
              <label className="text-slate-300 block mb-1 font-semibold flex items-center justify-between">
                <span>Private Key Agent Wallet (Opsional untuk Live Mode):</span>
                <a
                  href="https://app.hyperliquid.xyz/API"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[10px] text-cyan-400 hover:underline flex items-center gap-0.5"
                >
                  <span>Menu API Hyperliquid</span>
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              </label>
              <input
                type="password"
                value={agentPrivateKey}
                onChange={(e) => setAgentPrivateKey(e.target.value)}
                placeholder="0x... (Kosongkan jika hanya ingin mode Paper Copy Trading)"
                className="w-full bg-[#181d28] border border-slate-700 rounded px-3 py-2 text-zinc-100 focus:outline-none focus:border-cyan-500"
              />
            </div>
          </div>
        )}

        {/* Security Assurance Banner */}
        <div className="p-2.5 bg-emerald-950/20 border border-emerald-800/40 rounded text-[11px] text-emerald-300 space-y-1">
          <div className="font-semibold flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>Keamanan Non-Custodial Terjamin:</span>
          </div>
          <p className="text-slate-400 text-[10px]">
            Hyperliquid Agent Wallet secara arsitektur hanya dapat memasang dan membatalkan order. <b>Tidak ada izin penarikan (withdraw)</b> sehingga asetmu tetap aman 100% di dompetmu.
          </p>
        </div>

        {/* Modal Actions */}
        <div className="flex items-center justify-between pt-3 border-t border-slate-800">
          {connection?.isConnected ? (
            <button
              type="button"
              onClick={handleDisconnectAll}
              className="px-3 py-1.5 bg-rose-950/80 hover:bg-rose-900 border border-rose-800 text-rose-300 rounded text-xs font-semibold flex items-center gap-1.5 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Putuskan Koneksi</span>
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-slate-400 hover:text-zinc-200 text-xs"
            >
              Tutup
            </button>

            <button
              type="button"
              onClick={handleConfirmConnection}
              disabled={isLoadingHl || (activeTab === 'rainbowkit' && !isWagmiConnected && !manualAddress)}
              className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded text-xs font-semibold flex items-center gap-1.5 shadow-sm disabled:opacity-50 transition-colors"
            >
              {isLoadingHl ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Memverifikasi Akun...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Gunakan Akun Ini</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
