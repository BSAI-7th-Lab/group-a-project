import React, {useEffect, useMemo, useState} from 'react';
import {CheckCircle2, Clock, Flame, Layers, Printer, TimerReset} from 'lucide-react';
import type {OrderItem, RestaurantBlackboard, StationType} from '../types/swarm.ts';
import {
  KdsStationFilter,
  type KdsStationFilterValue,
  matchesKdsStationFilter,
} from './KdsStationFilter.tsx';

interface KdsViewProps {
  state: RestaurantBlackboard;
  onMutate: (url: string, method?: 'POST' | 'PUT', body?: unknown) => Promise<unknown>;
  onOpenFallbackTickets: () => void;
}

const ORDER_THRESHOLD_MINUTES = 15;
const ORDER_THRESHOLD_MS = ORDER_THRESHOLD_MINUTES * 60_000;

const STATION_LABELS: Record<StationType, string> = {
  grill: 'Grill (1)',
  fryer: 'Fryers (2)',
  oven: 'Wood Oven (1)',
  burners: 'Burners (4)',
  bar: 'Bar (2)',
};

function formatMinutesSeconds(ms: number): string {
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
  const [selectedStation, setSelectedStation] = useState<KdsStationFilterValue>('all');
  const [now, setNow] = useState(() => Date.now());
  const [busyItemId, setBusyItemId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const allActiveItems = useMemo(
    () =>
      state.tickets.flatMap((tk) => tk.items.filter((item) => item.status !== 'delivered')),
    [state.tickets],
  );

  const activeTickets = state.tickets
    .map((tk) => ({
      ...tk,
      visibleItems: tk.items.filter(
        (item) =>
          item.status !== 'delivered' && matchesKdsStationFilter(item, selectedStation),
      ),
    }))
    .filter((tk) => tk.visibleItems.length > 0);

  const handlePlated = async (item: OrderItem) => {
    setBusyItemId(item.id);
    await onMutate(`/api/kds/items/${item.id}/plated`, 'POST');
    setBusyItemId(null);
  };

  const handleDelay = async (item: OrderItem) => {
    setBusyItemId(item.id);
    await onMutate(`/api/kds/items/${item.id}/delay`, 'POST', {minutes: 10});
    setBusyItemId(null);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      {/* KDS Header */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="text-xs font-medium text-slate-500">
            Kitchen Display System · PSO Station Sequencer &amp; Cross-Table Batching
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Active Kitchen Tickets ({activeTickets.length})
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <KdsStationFilter
            value={selectedStation}
            onChange={setSelectedStation}
            activeItems={allActiveItems}
          />

          <button
            type="button"
            onClick={onOpenFallbackTickets}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            Print Fallback
          </button>
        </div>
      </div>

      {/* Station Capacity Strip */}
      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {state.stationSlots.map((slot) => {
          const isBottleneck = slot.queuedCount > 0 && slot.activeCount >= slot.capacity;
          return (
            <button
              key={slot.station}
              type="button"
              onClick={() =>
                setSelectedStation(selectedStation === slot.station ? 'all' : slot.station)
              }
              className={`rounded-xl border p-3.5 text-left transition-colors ${
                selectedStation === slot.station
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : isBottleneck
                    ? 'border-amber-300 bg-amber-50/70 text-slate-900'
                    : 'border-slate-200 bg-white text-slate-900 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>{STATION_LABELS[slot.station]}</span>
                <span className="font-mono tabular-nums">
                  {slot.activeCount}/{slot.capacity}
                </span>
              </div>
              <div
                className={`mt-1.5 font-mono text-xs tabular-nums ${
                  selectedStation === slot.station ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                {slot.queuedCount} queued · free +{slot.nextFreeMinutes}m
              </div>
            </button>
          );
        })}
      </div>

      {/* Ticket Grid */}
      {activeTickets.length === 0 ? (
        <div className="mt-8 rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <h2 className="text-base font-semibold text-slate-900">
            {selectedStation === 'all'
              ? 'No Active Kitchen Items'
              : 'No Active Items for Selected Station'}
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            {selectedStation === 'all'
              ? 'New QR table orders will appear here automatically grouped by cooking station.'
              : 'Switch back to All Stations or wait for incoming table orders.'}
          </p>
          {selectedStation !== 'all' && (
            <button
              type="button"
              onClick={() => setSelectedStation('all')}
              className="mt-4 inline-flex min-h-[40px] items-center rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Show All Stations
            </button>
          )}
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
          {activeTickets.map((ticket) => {
            const ticketAgeMs = Math.max(0, now - ticket.createdAt);
            const ratio = ticketAgeMs / ORDER_THRESHOLD_MS;
            const rawPct = Math.round(ratio * 100);
            const barWidthPct = Math.min(100, Math.max(4, rawPct));
            const isOverdue = ratio >= 1;
            const isCritical = ratio >= 0.8 && ratio < 1;
            const isWarning = ratio >= 0.55 && ratio < 0.8;

            const barFillClass =
              ratio >= 1
                ? 'bg-red-600'
                : ratio >= 0.88
                  ? 'bg-orange-600'
                  : ratio >= 0.75
                    ? 'bg-orange-500'
                    : ratio >= 0.6
                      ? 'bg-amber-500'
                      : ratio >= 0.45
                        ? 'bg-yellow-500'
                        : ratio >= 0.3
                          ? 'bg-lime-600'
                          : ratio >= 0.15
                            ? 'bg-green-600'
                            : 'bg-emerald-600';

            const statusTextClass = isOverdue
              ? 'font-semibold text-red-700'
              : isCritical
                ? 'font-semibold text-orange-700'
                : isWarning
                  ? 'font-semibold text-amber-700'
                  : 'text-emerald-700';

            const paceLabel = isOverdue
              ? `Over ${ORDER_THRESHOLD_MINUTES}m limit (+${formatMinutesSeconds(ticketAgeMs - ORDER_THRESHOLD_MS)})`
              : isCritical
                ? `${rawPct}% · Approaching limit`
                : isWarning
                  ? `${rawPct}% · Mid-prep`
                  : `${rawPct}% · On pace`;

            return (
              <section
                key={ticket.id}
                className={`flex flex-col rounded-xl border bg-white ${
                  isOverdue
                    ? 'border-red-300'
                    : isCritical
                      ? 'border-orange-300'
                      : isWarning
                        ? 'border-amber-300'
                        : 'border-slate-200'
                }`}
              >
                {/* Ticket Header & Threshold Progress */}
                <div className="border-b border-slate-200 px-5 py-3.5">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-base font-bold text-slate-900">
                        Table {ticket.tableId}
                      </div>
                      <div className="font-mono text-xs text-slate-500 tabular-nums">
                        {ticket.id} · {ticket.visibleItems.length} dish
                        {ticket.visibleItems.length === 1 ? '' : 'es'}
                      </div>
                    </div>
                    <div
                      className={`inline-flex items-center gap-1.5 font-mono text-sm font-bold tabular-nums ${
                        isOverdue
                          ? 'text-red-700'
                          : isCritical
                            ? 'text-orange-700'
                            : isWarning
                              ? 'text-amber-700'
                              : 'text-slate-700'
                      }`}
                    >
                      <Clock className="h-4 w-4" aria-hidden="true" />
                      {formatMinutesSeconds(ticketAgeMs)}
                    </div>
                  </div>

                  <div className="mt-3">
                    <div className="flex items-center justify-between text-[11px] font-medium">
                      <span className={statusTextClass}>{paceLabel}</span>
                      <span className="font-mono text-slate-500 tabular-nums">
                        Limit {ORDER_THRESHOLD_MINUTES}:00
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={`Table ${ticket.tableId} elapsed time vs ${ORDER_THRESHOLD_MINUTES} minute threshold`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.min(100, rawPct)}
                      className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100"
                    >
                      <div
                        style={{width: `${barWidthPct}%`}}
                        className={`h-full rounded-full transition-all duration-500 ${barFillClass}`}
                      />
                    </div>
                  </div>
                </div>

                {/* Dish Items */}
                <div className="divide-y divide-slate-100 px-5 py-2">
                  {ticket.visibleItems.map((item) => {
                    const isPlated = item.status === 'plated';
                    const isDelayed = item.status === 'delayed';

                    return (
                      <div key={item.id} className="py-4">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="text-base font-semibold text-slate-900">
                              <span className="font-mono tabular-nums">{item.quantity}×</span>{' '}
                              {item.name}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                              <span className="font-medium capitalize">{item.station}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {item.scheduledStartOffsetMin === 0
                                  ? 'Fire now'
                                  : `PSO start +${item.scheduledStartOffsetMin}m`}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">{item.prepMinutes}m cook</span>
                            </div>
                          </div>

                          {isPlated ? (
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-orange-700 shrink-0">
                              <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                              PLATED (HOT)
                            </span>
                          ) : isDelayed ? (
                            <span className="text-xs font-bold text-red-700 shrink-0">
                              +{item.delayMinutes}m DELAY
                            </span>
                          ) : (
                            <span className="text-xs font-semibold uppercase text-slate-500 shrink-0">
                              {item.status}
                            </span>
                          )}
                        </div>

                        {item.notes && (
                          <div className="mt-2 rounded-lg bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-950">
                            Note: {item.notes}
                          </div>
                        )}

                        {item.batchedWithTicketIds.length > 0 && !isPlated && (
                          <div className="mt-2 flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                            <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              PSO Batch cue: Cook together with {item.batchedWithTicketIds.join(', ')}
                            </span>
                          </div>
                        )}

                        {/* Mandatory Plated / Ready & Delay Controls */}
                        {!isPlated ? (
                          <div className="mt-3.5 grid grid-cols-3 gap-2">
                            <button
                              type="button"
                              disabled={busyItemId === item.id}
                              onClick={() => handleDelay(item)}
                              className="col-span-1 inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                            >
                              <TimerReset className="h-3.5 w-3.5" aria-hidden="true" />
                              +10m
                            </button>
                            <button
                              type="button"
                              disabled={busyItemId === item.id}
                              onClick={() => handlePlated(item)}
                              className="col-span-2 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-lg bg-orange-600 px-4 text-sm font-bold text-white hover:bg-orange-700 active:scale-[0.98] disabled:opacity-50 transition-all"
                            >
                              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                              Plated / Ready
                            </button>
                          </div>
                        ) : (
                          <div className="mt-3 text-xs font-medium text-slate-500">
                            Waiting at {item.station === 'bar' ? 'Bar' : 'Kitchen Pass'} for waiter pickup
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};
