import React, {useEffect, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Clock,
  Flame,
  MapPin,
  Printer,
  Receipt,
  RefreshCw,
} from 'lucide-react';
import {Badge, Button} from './ui/index.ts';
import type {RestaurantBlackboard, SwarmTask} from '../types/swarm.ts';

const WAITER_KEY = 'swarmdining_selected_waiter';

interface WaiterViewProps {
  state: RestaurantBlackboard;
  onMutate: (url: string, method?: 'POST' | 'PUT', body?: unknown) => Promise<unknown>;
  onOpenFallbackTickets: () => void;
}

function formatAge(timestamp: number, now: number): string {
  const secs = Math.max(0, Math.floor((now - timestamp) / 1000));
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const WaiterView: React.FC<WaiterViewProps> = ({
  state,
  onMutate,
  onOpenFallbackTickets,
}) => {
  const [selectedWaiterId, setSelectedWaiterId] = useState<string>(() => {
    try {
      return localStorage.getItem(WAITER_KEY) ?? 'w2';
    } catch {
      return 'w2';
    }
  });
  const [now, setNow] = useState(() => Date.now());
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(WAITER_KEY, selectedWaiterId);
    } catch {
      /* ignore */
    }
  }, [selectedWaiterId]);

  // Haptic alert when a NEW task lands in this waiter's queue (hot food gets a stronger pulse)
  const seenTaskIds = useRef<Set<string> | null>(null);
  useEffect(() => {
    const mine = state.tasks.filter(
      (t) => selectedWaiterId === 'all' || t.assignedWaiterId === selectedWaiterId,
    );
    if (seenTaskIds.current) {
      const fresh = mine.filter((t) => !seenTaskIds.current!.has(t.id));
      if (fresh.length > 0 && 'vibrate' in navigator) {
        navigator.vibrate(fresh.some((t) => t.urgency === 'hot') ? [200, 80, 200] : 120);
      }
    }
    seenTaskIds.current = new Set(mine.map((t) => t.id));
  }, [state.tasks, selectedWaiterId]);

  const activeWaiter = state.waiters.find((w) => w.id === selectedWaiterId) ?? state.waiters[0];
  const allNodes = [...state.tables, ...state.stations];
  const currentLocationLabel =
    allNodes.find((n) => n.id === activeWaiter?.currentNodeId)?.label ?? 'Kitchen Pass';

  const waiterTasks = state.tasks
    .filter((t) => selectedWaiterId === 'all' || t.assignedWaiterId === selectedWaiterId)
    .sort((a, b) => a.sequenceIndex - b.sequenceIndex);

  const activeRoute = state.routes.find((r) => r.waiterId === selectedWaiterId);

  const handleDone = async (task: SwarmTask) => {
    const wId = task.assignedWaiterId ?? activeWaiter.id;
    setBusyTaskId(task.id);
    await onMutate(`/api/waiters/${wId}/tasks/${task.id}/complete`, 'POST');
    setBusyTaskId(null);
  };

  const handleDelayed = async (task: SwarmTask) => {
    const wId = task.assignedWaiterId ?? activeWaiter.id;
    setBusyTaskId(task.id);
    await onMutate(`/api/waiters/${wId}/tasks/${task.id}/delay`, 'POST');
    setBusyTaskId(null);
  };

  const renderUrgencyCue = (task: SwarmTask) => {
    if (task.urgency === 'hot') {
      return (
        <Badge tone="hot">
          <Flame className="h-3.5 w-3.5" aria-hidden="true" />
          HOT
        </Badge>
      );
    }
    if (task.urgency === 'bill') {
      return (
        <Badge tone="bill">
          <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
          BILL
        </Badge>
      );
    }
    return <Badge>TASK</Badge>;
  };

  const routeChainText =
    waiterTasks.length > 0
      ? waiterTasks
          .slice(0, 3)
          .map((t) => `T${t.tableId} ${t.kind === 'bill_collection' ? 'bill' : t.kind === 'hot_delivery' ? 'hot plate' : 'service'}`)
          .join(' → ')
      : 'Stand by near Kitchen Pass';

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      {/* Header & Staff Switcher */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="text-xs font-medium text-slate-500">
            Waiter Dispatch Queue · PSO Tick #{state.metrics.tickNumber}
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            {selectedWaiterId === 'all'
              ? 'Pass Master Dispatch Queue'
              : `${activeWaiter.code} · ${activeWaiter.name}`}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-600">
            {selectedWaiterId !== 'all' && (
              <>
                <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                  <MapPin className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                  Inferred position: {currentLocationLabel}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {activeWaiter.completedCount} completed · {activeWaiter.totalWalkMeters} m walked
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1">
            {state.waiters.map((w) => {
              const count = state.tasks.filter((t) => t.assignedWaiterId === w.id).length;
              const active = selectedWaiterId === w.id;
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => setSelectedWaiterId(w.id)}
                  className={`min-h-[40px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                    active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  {w.code} {w.name.split(' ')[0]} ({count})
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setSelectedWaiterId('all')}
              className={`min-h-[40px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                selectedWaiterId === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              All ({state.tasks.length})
            </button>
          </div>

          <button
            type="button"
            onClick={() => onMutate('/api/swarm/tick', 'POST')}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Re-run PSO
          </button>

          <button
            type="button"
            onClick={onOpenFallbackTickets}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            Fallback Strip
          </button>
        </div>
      </div>

      {/* Concise Next-Route Sequence Callout (Proposal Section 5: "T4 steak -> T7 bill") */}
      {selectedWaiterId !== 'all' && (
        <div className="mt-5 flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 font-mono text-sm font-bold text-white shrink-0">
              {activeWaiter.code}
            </div>
            <div>
              <div className="text-xs font-medium text-slate-500">Swarm Planned Sequence</div>
              <div className="mt-0.5 text-base font-semibold text-slate-900">{routeChainText}</div>
            </div>
          </div>
          {activeRoute && activeRoute.taskIds.length > 0 && (
            <div className="flex items-center gap-4 font-mono text-xs text-slate-600 tabular-nums">
              <span>Est. {activeRoute.totalSeconds}s total</span>
              <span aria-hidden="true">·</span>
              <span>{activeRoute.walkMeters} m route</span>
            </div>
          )}
        </div>
      )}

      {/* Prioritized Task Cards */}
      <div className="mt-6 space-y-4">
        {waiterTasks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <h2 className="text-base font-semibold text-slate-900">Queue Clear</h2>
            <p className="mt-1 text-sm text-slate-500">
              No pending tasks assigned right now. Wait near Kitchen Pass or Bar for the next plated item.
            </p>
          </div>
        ) : (
          waiterTasks.map((task, idx) => {
            const assignedWaiter = state.waiters.find((w) => w.id === task.assignedWaiterId);
            const pickupLabel =
              allNodes.find((n) => n.id === task.pickupNodeId)?.label ?? task.pickupNodeId;
            const targetLabel =
              allNodes.find((n) => n.id === task.targetNodeId)?.label ?? `Table ${task.tableId}`;
            const ageText = formatAge(task.readyAt, now);
            const isAgingHot =
              task.urgency === 'hot' && now - task.readyAt > 90_000;

            return (
              <article
                key={task.id}
                className={`rounded-xl border bg-white p-5 transition-colors ${
                  task.urgency === 'hot'
                    ? 'border-orange-300 shadow-xs'
                    : task.urgency === 'bill'
                      ? 'border-amber-300'
                      : 'border-slate-200'
                }`}
              >
                <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-mono text-xs font-bold text-slate-500 tabular-nums">
                        #{idx + 1}
                      </span>
                      {renderUrgencyCue(task)}
                      <span
                        className={`inline-flex items-center gap-1 font-mono text-xs font-semibold tabular-nums ${
                          isAgingHot ? 'text-red-700' : 'text-slate-600'
                        }`}
                      >
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        {ageText}
                      </span>
                      {selectedWaiterId === 'all' && assignedWaiter && (
                        <span className="text-xs font-medium text-slate-600">
                          · Assigned to {assignedWaiter.code} {assignedWaiter.name.split(' ')[0]}
                        </span>
                      )}
                      {task.delayedCount > 0 && (
                        <span className="text-xs font-semibold text-amber-700">
                          · Reassigned ({task.delayedCount}× delayed)
                        </span>
                      )}
                    </div>

                    <h2 className="text-lg font-bold text-slate-900 sm:text-xl">{task.title}</h2>

                    <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                      <span className="font-medium text-slate-800">{pickupLabel}</span>
                      {pickupLabel !== targetLabel && (
                        <>
                          <ArrowRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
                          <span className="font-medium text-slate-800">{targetLabel}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-xs tabular-nums">
                        ~{task.estimatedWalkSeconds}s walk
                      </span>
                    </div>
                  </div>

                  {/* Large One-/Two-Tap Controls */}
                  <div className="grid grid-cols-2 gap-3 md:flex md:items-center shrink-0">
                    <Button
                      variant="warning"
                      size="lg"
                      className="min-w-[120px]"
                      disabled={busyTaskId === task.id}
                      onClick={() => handleDelayed(task)}
                    >
                      <AlertTriangle className="h-4 w-4 text-amber-700" aria-hidden="true" />
                      Delayed
                    </Button>
                    <Button
                      variant="success"
                      size="lg"
                      className="min-w-[136px]"
                      disabled={busyTaskId === task.id}
                      onClick={() => handleDone(task)}
                    >
                      <Check className="h-5 w-5" aria-hidden="true" />
                      Done
                    </Button>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>
    </div>
  );
};
