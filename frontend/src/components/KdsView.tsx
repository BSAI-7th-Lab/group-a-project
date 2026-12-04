import React, {useEffect, useMemo, useState} from 'react';
import {CheckCircle2, Clock, Flame, Printer} from 'lucide-react';
import type {OrderItem, RestaurantBlackboard} from '../types/swarm.ts';

interface KdsViewProps {
  state: RestaurantBlackboard;
  onMutate: (url: string, method?: 'POST' | 'PUT', body?: unknown) => Promise<unknown>;
  onOpenFallbackTickets: () => void;
}

function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const KdsView: React.FC<KdsViewProps> = ({
  state,
  onMutate,
  onOpenFallbackTickets,
}) => {
  const [now, setNow] = useState(() => Date.now());
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Active tickets with undelivered items, ordered oldest-first
  const activeTickets = useMemo(
    () =>
      state.tickets
        .map((tk) => ({
          ...tk,
          activeItems: tk.items.filter((item) => item.status !== 'delivered'),
        }))
        .filter((tk) => tk.activeItems.length > 0)
        .sort((a, b) => a.createdAt - b.createdAt),
    [state.tickets],
  );

  const pendingItemCount = activeTickets.reduce(
    (sum, tk) => sum + tk.activeItems.filter((it) => it.status !== 'plated').length,
    0,
  );

  const handleMarkItemReady = async (item: OrderItem) => {
    setBusyId(item.id);
    await onMutate(`/api/kds/items/${item.id}/plated`, 'POST');
    setBusyId(null);
  };

  const handleMarkTicketReady = async (ticketId: string) => {
    setBusyId(ticketId);
    await onMutate(`/api/kds/tickets/${ticketId}/ready`, 'POST');
    setBusyId(null);
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      {/* Clean Kitchen Header */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-xs font-medium text-slate-500">
            Kitchen Order Queue · Tap Ready to Dispatch Waiter
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Active Orders ({activeTickets.length})
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {pendingItemCount === 0
              ? 'All current items plated and awaiting pickup.'
              : `${pendingItemCount} item${pendingItemCount === 1 ? '' : 's'} preparing in kitchen.`}
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenFallbackTickets}
          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap self-start sm:self-auto"
        >
          <Printer className="h-3.5 w-3.5" aria-hidden="true" />
          Print Strip
        </button>
      </div>

      {/* Straightforward Ticket List */}
      {activeTickets.length === 0 ? (
        <div className="mt-8 rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <h2 className="text-base font-semibold text-slate-900">No Open Kitchen Orders</h2>
          <p className="mt-1 text-sm text-slate-500">
            Orders placed from table QR codes will appear here immediately.
          </p>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {activeTickets.map((ticket) => {
            const elapsedMs = Math.max(0, now - ticket.createdAt);
            const unplatedItems = ticket.activeItems.filter((it) => it.status !== 'plated');
            const allPlated = unplatedItems.length === 0;

            return (
              <section
                key={ticket.id}
                className={`flex flex-col justify-between rounded-xl border bg-white shadow-2xs ${
                  allPlated ? 'border-emerald-200' : 'border-slate-200'
                }`}
              >
                <div>
                  {/* Ticket Header */}
                  <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
                    <div>
                      <div className="text-lg font-bold text-slate-900">
                        Table {ticket.tableId}
                      </div>
                      <div className="font-mono text-xs text-slate-500 tabular-nums">
                        {ticket.id} · {ticket.activeItems.length} item
                        {ticket.activeItems.length === 1 ? '' : 's'}
                      </div>
                    </div>
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 font-mono text-xs font-semibold text-slate-700 tabular-nums">
                      <Clock className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                      {formatElapsed(elapsedMs)}
                    </div>
                  </div>

                  {/* Ordered Items */}
                  <div className="divide-y divide-slate-100 px-5 py-1">
                    {ticket.activeItems.map((item) => {
                      const isReady = item.status === 'plated';
                      return (
                        <div key={item.id} className="py-3.5">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-semibold text-slate-900">
                                <span className="font-mono font-bold tabular-nums">
                                  {item.quantity}×
                                </span>{' '}
                                {item.name}
                              </div>
                              {item.notes && (
                                <div className="mt-1.5 rounded-md bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900">
                                  Note: {item.notes}
                                </div>
                              )}
                            </div>

                            {isReady ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-semibold text-emerald-800 shrink-0">
                                <Flame className="h-3 w-3 text-orange-600" aria-hidden="true" />
                                Ready
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={busyId === item.id || busyId === ticket.id}
                                onClick={() => handleMarkItemReady(item)}
                                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-700 active:scale-[0.98] disabled:opacity-50 transition-all shrink-0"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                Ready
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Ticket Footer: One-Tap Mark All Ready when multiple items are cooking */}
                {unplatedItems.length > 1 ? (
                  <div className="border-t border-slate-100 bg-slate-50/70 px-5 py-3">
                    <button
                      type="button"
                      disabled={busyId === ticket.id}
                      onClick={() => handleMarkTicketReady(ticket.id)}
                      className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition-colors"
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      Mark Entire Ticket Ready ({unplatedItems.length} items)
                    </button>
                  </div>
                ) : allPlated ? (
                  <div className="border-t border-emerald-100 bg-emerald-50/50 px-5 py-2.5 text-center text-xs font-medium text-emerald-800">
                    Waiter dispatched for pickup
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};
