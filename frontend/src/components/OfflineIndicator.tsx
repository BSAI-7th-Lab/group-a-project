import React from 'react';
import {WifiOff, Printer} from 'lucide-react';
import {useOnlineStatus} from '../hooks/useOnlineStatus.ts';
import type {SocketStatus} from '../hooks/useBlackboardSocket.ts';

interface OfflineIndicatorProps {
  socketStatus: SocketStatus;
  onOpenFallbackTickets: () => void;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({
  socketStatus,
  onOpenFallbackTickets,
}) => {
  const isOnline = useOnlineStatus();

  if (socketStatus === 'mock') {
    return (
      <div
        role="status"
        className="no-print fixed bottom-4 left-4 z-50 rounded-lg border border-violet-300 bg-violet-50 px-3.5 py-2 text-xs font-semibold text-violet-900 shadow-md"
      >
        MOCK MODE — no backend connected
      </div>
    );
  }

  if (isOnline && socketStatus === 'connected') {
    return null;
  }

  if (!isOnline || socketStatus === 'offline') {
    return (
      <div
        role="status"
        className="no-print fixed bottom-4 left-4 z-50 flex items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-950 shadow-md"
      >
        <WifiOff className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
        <span>Offline mode — showing cached board</span>
        <button
          type="button"
          onClick={onOpenFallbackTickets}
          className="inline-flex items-center gap-1 rounded bg-amber-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-amber-800 whitespace-nowrap"
        >
          <Printer className="h-3 w-3" aria-hidden="true" />
          Ticket Strip
        </button>
      </div>
    );
  }

  return null;
};
