import { create } from 'zustand';

export type ConnectionStatus =
  'idle' | 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'unauthorized';

interface ConnectionState {
  status: ConnectionStatus;
  lastConnectedAt: number | null;
  setStatus: (status: ConnectionStatus) => void;
}

export const useConnectionStore = create<ConnectionState>()((set) => ({
  status: 'idle',
  lastConnectedAt: null,
  setStatus: (status) =>
    set((s) => ({ status, lastConnectedAt: status === 'connected' ? Date.now() : s.lastConnectedAt })),
}));
