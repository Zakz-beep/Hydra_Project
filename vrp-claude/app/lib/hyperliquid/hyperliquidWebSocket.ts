'use client';

import { UserFill } from './types';

type FillCallback = (fills: UserFill[]) => void;
type ConnectionCallback = (connected: boolean) => void;

const HL_WS_URL = 'wss://api.hyperliquid.xyz/ws';
const RECONNECT_DELAY_MS = 3000;
const MAX_RECONNECT_ATTEMPTS = 10;
const HEARTBEAT_INTERVAL_MS = 20000; // HL requires ping every 30s

export class HyperliquidWebSocket {
  private ws: WebSocket | null = null;
  private subscriptions: Map<string, FillCallback> = new Map();
  private onConnectionChange?: ConnectionCallback;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private isIntentionallyClosed = false;
  private subscribedAddresses: Set<string> = new Set();

  constructor(onConnectionChange?: ConnectionCallback) {
    this.onConnectionChange = onConnectionChange;
  }

  /** Subscribe to real-time fills for a Hyperliquid address */
  subscribeFills(address: string, callback: FillCallback): () => void {
    const normalizedAddr = address.toLowerCase();
    this.subscriptions.set(normalizedAddr, callback);
    this.subscribedAddresses.add(normalizedAddr);

    // Connect or re-subscribe if already connected
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
      this.connect();
    } else if (this.ws.readyState === WebSocket.OPEN) {
      this.sendSubscription(normalizedAddr);
    }

    // Return unsubscribe function
    return () => {
      this.subscriptions.delete(normalizedAddr);
      this.subscribedAddresses.delete(normalizedAddr);
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({
          method: 'unsubscribe',
          subscription: { type: 'userFills', user: normalizedAddr },
        }));
      }
      if (this.subscriptions.size === 0) {
        this.close();
      }
    };
  }

  private connect() {
    if (typeof window === 'undefined') return; // SSR guard
    if (this.ws && this.ws.readyState === WebSocket.CONNECTING) return;

    this.isIntentionallyClosed = false;

    try {
      this.ws = new WebSocket(HL_WS_URL);

      this.ws.onopen = () => {
        console.log('[HL WS] Connected to Hyperliquid WebSocket');
        this.reconnectAttempts = 0;
        this.onConnectionChange?.(true);

        // Re-subscribe all addresses
        this.subscribedAddresses.forEach((addr) => {
          this.sendSubscription(addr);
        });

        // Start heartbeat (ping every 20s)
        this.startHeartbeat();
      };

      this.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data as string);
          this.handleMessage(data);
        } catch {
          // ignore malformed messages
        }
      };

      this.ws.onerror = (err) => {
        console.warn('[HL WS] WebSocket error:', err);
      };

      this.ws.onclose = () => {
        console.log('[HL WS] Disconnected');
        this.stopHeartbeat();
        this.onConnectionChange?.(false);

        if (!this.isIntentionallyClosed) {
          this.scheduleReconnect();
        }
      };
    } catch (err) {
      console.error('[HL WS] Failed to create WebSocket:', err);
      this.scheduleReconnect();
    }
  }

  private handleMessage(data: unknown) {
    if (typeof data !== 'object' || data === null) return;
    const msg = data as Record<string, unknown>;

    // Handle userFills subscription data
    if (msg.channel === 'userFills' && msg.data) {
      const payload = msg.data as { user?: string; fills?: UserFill[] };
      const user = payload.user?.toLowerCase();
      const fills = payload.fills;

      if (user && fills && Array.isArray(fills)) {
        const callback = this.subscriptions.get(user);
        if (callback && fills.length > 0) {
          callback(fills);
        }
      }
    }

    // Handle pong responses
    if (msg.channel === 'pong') {
      // heartbeat acknowledged
    }
  }

  private sendSubscription(address: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({
        method: 'subscribe',
        subscription: { type: 'userFills', user: address },
      }));
      console.log(`[HL WS] Subscribed to userFills for ${address.slice(0, 10)}...`);
    }
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ method: 'ping' }));
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect() {
    if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      console.error('[HL WS] Max reconnect attempts reached. Giving up.');
      return;
    }

    const delay = RECONNECT_DELAY_MS * Math.min(2 ** this.reconnectAttempts, 10);
    this.reconnectAttempts++;
    console.log(`[HL WS] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})`);

    this.reconnectTimer = setTimeout(() => {
      if (!this.isIntentionallyClosed) {
        this.connect();
      }
    }, delay);
  }

  close() {
    this.isIntentionallyClosed = true;
    this.stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.subscriptions.clear();
    this.subscribedAddresses.clear();
  }

  get isConnected() {
    return this.ws?.readyState === WebSocket.OPEN;
  }
}

/** Singleton instance for use across components */
let _wsInstance: HyperliquidWebSocket | null = null;

export function getHlWebSocket(onConnectionChange?: ConnectionCallback): HyperliquidWebSocket {
  if (!_wsInstance) {
    _wsInstance = new HyperliquidWebSocket(onConnectionChange);
  }
  return _wsInstance;
}

export function destroyHlWebSocket() {
  if (_wsInstance) {
    _wsInstance.close();
    _wsInstance = null;
  }
}
