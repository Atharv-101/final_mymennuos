import { io, type Socket } from 'socket.io-client';
import { isStaticOfflineMode } from './api.ts';
import { subscribeLocalEvent, unsubscribeLocalEvent } from './localPosEngine.ts';

type EventHandler = (...args: unknown[]) => void;

export interface LiveChannel {
  readonly connected: boolean;
  on: (event: string, listener: EventHandler) => void;
  off: (event: string, listener: EventHandler) => void;
  emit: (event: string, ...args: unknown[]) => void;
}

let socketInstance: Socket | null = null;
let liveWrapper: LiveChannel | null = null;

function isStaticHostedOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host.endsWith('.netlify.app') || host.endsWith('.netlify.com') || host.endsWith('.vercel.app');
}

export function getSocket(): LiveChannel {
  if (liveWrapper) return liveWrapper;

  const useServerSocket = !isStaticHostedOrigin() && !isStaticOfflineMode();
  if (useServerSocket && !socketInstance) {
    const apiBase = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
    socketInstance = io(apiBase || undefined, {
      path: '/socket.io',
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 1500,
    });
  }

  liveWrapper = {
    get connected() {
      if (isStaticOfflineMode() || !socketInstance) {
        return true;
      }
      return socketInstance.connected;
    },
    on(event: string, listener: EventHandler) {
      subscribeLocalEvent(event, listener);
      socketInstance?.on(event, listener);
    },
    off(event: string, listener: EventHandler) {
      unsubscribeLocalEvent(event, listener);
      socketInstance?.off(event, listener);
    },
    emit(event: string, ...args: unknown[]) {
      if (socketInstance && socketInstance.connected) {
        socketInstance.emit(event, ...args);
      }
    },
  };

  return liveWrapper;
}
