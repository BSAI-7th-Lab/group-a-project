import React, {useEffect, useState} from 'react';
import {
  Activity,
  Ban,
  Flame,
  Minus,
  Move,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Settings2,
  Trash2,
  Users,
  Zap,
} from 'lucide-react';
import {FEATURES} from '../config.ts';
import type {FloorNode, FloorObstacle, RestaurantBlackboard, SeatingRecommendation} from '../types/swarm.ts';
import {getMockSeatingRecommendations, isMockRequested} from '../mocks/mockApi.ts';
import {FloorplanCanvas} from './FloorplanCanvas.tsx';

interface OwnerViewProps {
  state: RestaurantBlackboard;
  onMutate: <T = RestaurantBlackboard>(
    url: string,
    method?: 'POST' | 'PUT',
    body?: unknown,
  ) => Promise<T | null>;
  onOpenQRModal: (tableId?: number) => void;
  onOpenFallbackTickets: () => void;
}

export const OwnerView: React.FC<OwnerViewProps> = ({
  state,
  onMutate,
  onOpenQRModal,
  onOpenFallbackTickets,
}) => {
  const [editMode, setEditMode] = useState(false);
  const [showParticles, setShowParticles] = useState<boolean>(FEATURES.enableAcoSeating);
  const [tableCountInput, setTableCountInput] = useState<number>(state.tables.length);
  const [savingTables, setSavingTables] = useState(false);

  // Future Phase 8 state (gated behind FEATURES.enableAcoSeating)
  const [partySize, setPartySize] = useState(4);
  const [recommendations, setRecommendations] = useState<SeatingRecommendation[]>([]);
  const [recommendationError, setRecommendationError] = useState<string | null>(null);
  const [secondsUntilTick, setSecondsUntilTick] = useState(30);

  useEffect(() => {
    setTableCountInput(state.tables.length);
  }, [state.tables.length]);

  useEffect(() => {
    const updateCountdown = () => {
      const left = Math.max(0, Math.ceil((state.metrics.nextTickAt - Date.now()) / 1000));
      setSecondsUntilTick(left);
    };
    updateCountdown();
    const timer = window.setInterval(updateCountdown, 1000);
    return () => window.clearInterval(timer);
  }, [state.metrics.nextTickAt]);

  useEffect(() => {
    if (!FEATURES.enableAcoSeating) return;
    let active = true;
    if (isMockRequested()) {
      setRecommendations(getMockSeatingRecommendations(state, partySize));
      setRecommendationError(null);
      return () => {
        active = false;
      };
    }

    fetch('/api/seating/recommend', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({partySize}),
    })
      .then((r) => {
        if (!r.ok) {
          throw new Error(`Request failed (${r.status})`);
        }
        return r.json();
      })
      .then((data: {recommendations?: SeatingRecommendation[]}) => {
        if (active && data.recommendations) {
          setRecommendations(data.recommendations);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setRecommendationError(
            error instanceof Error ? error.message : 'Unable to load seating recommendations.',
          );
        }
      });
    return () => {
      active = false;
    };
  }, [partySize, state.tables]);

  const applyTableCount = async (nextCount: number) => {
    const clamped = Math.max(1, Math.min(40, Math.floor(nextCount)));
    setTableCountInput(clamped);
    setSavingTables(true);
    await onMutate('/api/tables/configure', 'POST', {count: clamped});
    setSavingTables(false);
  };

  const handleCommitLayout = async (payload: {
    tables: FloorNode[];
    stations: FloorNode[];
    obstacles: FloorObstacle[];
  }) => {
    await onMutate('/api/floorplan', 'POST', payload);
  };

  const handleDropObstacle = async () => {
    const idx = state.obstacles.length + 1;
    const newObs: FloorObstacle = {
      id: `obs-${Date.now()}`,
      label: idx === 1 ? 'Blocked Aisle' : `Blocked Zone #${idx}`,
      x: 420 + ((idx * 35) % 120),
      y: 165 + ((idx * 25) % 90),
      width: 145,
      height: 85,
      reason: 'Aisle obstruction',
    };
    await onMutate('/api/floorplan', 'POST', {
      obstacles: [...state.obstacles, newObs],
    });
  };

  const handleClearObstacles = async () => {
    await onMutate('/api/floorplan', 'POST', {obstacles: []});
  };

  const handleSeatParty = async (tableId: number) => {
    await onMutate('/api/seating/seat', 'POST', {tableId, partySize});
  };

  const m = state.metrics;
  const hotDeltaPct = Math.round(
    ((m.hotFoodWaitBaselineMin - m.hotFoodWaitAvgMin) / m.hotFoodWaitBaselineMin) * 100,
  );
  const ticketDeltaPct = Math.round(
    ((m.ticketCompletionBaselineMin - m.ticketCompletionAvgMin) / m.ticketCompletionBaselineMin) * 100,
  );
  const walkDeltaPct = Math.round(
    ((m.waiterWalkBaselineMeters - m.waiterWalkAvgMeters) / m.waiterWalkBaselineMeters) * 100,
  );

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 space-y-8">
      {/* Workspace Header & Toolbar */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <div className="text-xs font-medium text-slate-500">
            Owner Admin · Table &amp; QR Setup · Live PSO Swarm Floor
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Restaurant Operations &amp; Floor Setup
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg bg-slate-200/70 p-1">
            <button
              type="button"
              onClick={() => setEditMode(false)}
              className={`min-h-[40px] rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                !editMode ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-700'
              }`}
            >
              Live Swarm View
            </button>
            <button
              type="button"
              onClick={() => setEditMode(true)}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                editMode ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-700'
              }`}
            >
              <Move className="h-3.5 w-3.5" aria-hidden="true" />
              Edit Floorplan
            </button>
          </div>

          <button
            type="button"
            onClick={handleDropObstacle}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-900 hover:bg-red-100 whitespace-nowrap"
          >
            <Ban className="h-3.5 w-3.5" aria-hidden="true" />
            Drop Obstacle
          </button>

          {state.obstacles.length > 0 && (
            <button
              type="button"
              onClick={handleClearObstacles}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear ({state.obstacles.length})
            </button>
          )}

          <button
            type="button"
            onClick={() => onMutate('/api/demo/rush', 'POST')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-orange-600 px-3.5 text-xs font-semibold text-white hover:bg-orange-700 whitespace-nowrap"
          >
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            Simulate Rush
          </button>

          <button
            type="button"
            onClick={() => onMutate('/api/swarm/tick', 'POST')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap tabular-nums"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            PSO Tick ({secondsUntilTick}s)
          </button>
        </div>
      </div>

      {/* Primary Focal Anchor: Live Swarm Canvas + Table & QR Setup Panel */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-8 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              {editMode
                ? 'Floorplan Geometry Editor (Drag Tables & Stations)'
                : `Live Floor & Swarm Dispatch Map (${state.tables.length} Tables)`}
            </h2>
            {FEATURES.enableAcoSeating && (
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-600">
                <input
                  type="checkbox"
                  checked={showParticles}
                  onChange={(e) => setShowParticles(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                Show ACO pheromone paths
              </label>
            )}
          </div>

          <FloorplanCanvas
            state={state}
            editMode={editMode}
            showParticles={FEATURES.enableAcoSeating && showParticles}
            onCommitLayout={handleCommitLayout}
          />
        </div>

        {/* Right Column: Table Count & QR Setup (Core MVP) */}
        <aside className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Settings2 className="h-4 w-4 text-slate-700" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">
                Table &amp; QR Setup
              </h2>
            </div>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-xs font-semibold text-slate-700 tabular-nums">
              {state.tables.length} Active
            </span>
          </div>

          {/* Total Table Count Stepper & Direct Input */}
          <div className="space-y-2.5">
            <label htmlFor="owner-table-count" className="block text-xs font-semibold text-slate-700">
              Total Restaurant Tables
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={savingTables || state.tables.length <= 1}
                onClick={() => applyTableCount(state.tables.length - 1)}
                aria-label="Remove one table"
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <Minus className="h-4 w-4" />
              </button>
              <input
                id="owner-table-count"
                type="number"
                min={1}
                max={40}
                value={tableCountInput}
                onChange={(e) => setTableCountInput(Number(e.target.value))}
                className="min-h-[40px] w-20 rounded-lg border border-slate-300 bg-white px-3 text-center font-mono text-sm font-bold text-slate-900 focus:border-slate-900 focus:outline-none tabular-nums"
              />
              <button
                type="button"
                disabled={savingTables || state.tables.length >= 40}
                onClick={() => applyTableCount(state.tables.length + 1)}
                aria-label="Add one table"
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <Plus className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={savingTables || tableCountInput === state.tables.length}
                onClick={() => applyTableCount(tableCountInput)}
                className="min-h-[40px] flex-1 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
              >
                Apply Count
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Add or remove tables anytime. Switch to <strong>Edit Floorplan</strong> to drag tables into your layout.
            </p>
          </div>

          {/* Per-Table Status & QR Quick List */}
          <div className="space-y-2 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">Table QR Codes</span>
              <button
                type="button"
                onClick={() => onOpenQRModal()}
                className="inline-flex items-center gap-1 text-xs font-semibold text-orange-600 hover:text-orange-700"
              >
                <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                View / Print All
              </button>
            </div>

            <div className="max-h-[250px] divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/50 px-3">
              {state.tables.map((tbl) => {
                const tId = tbl.tableId ?? 1;
                const status = tbl.status ?? 'free';
                const statusBadge =
                  status === 'waiting_food'
                    ? 'bg-orange-100 text-orange-800'
                    : status === 'bill_requested'
                      ? 'bg-amber-100 text-amber-800'
                      : status === 'dining' || status === 'ordering'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-200/80 text-slate-700';

                return (
                  <div key={tbl.id} className="flex items-center justify-between py-2.5 text-xs">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono font-bold text-slate-900">Table {tId}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ${statusBadge}`}>
                        {status.replace('_', ' ')}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenQRModal(tId)}
                      className="inline-flex min-h-[30px] items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                    >
                      <QrCode className="h-3 w-3" aria-hidden="true" />
                      QR
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Gated Future Phase 8: ACO Seating */}
          {FEATURES.enableAcoSeating && (
            <div className="border-t border-slate-100 pt-4">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900">Seating &amp; Turnover ACO</h3>
              </div>
              <div className="mt-3 grid grid-cols-4 gap-1.5">
                {[2, 4, 5, 6].map((size) => (
                  <button
                    key={size}
                    type="button"
                    onClick={() => setPartySize(size)}
                    className={`min-h-[36px] rounded-lg text-xs font-semibold ${
                      partySize === size ? 'bg-slate-900 text-white' : 'border border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    {size} Guests
                  </button>
                ))}
              </div>
              {recommendationError && (
                <p role="alert" className="mt-2 text-xs text-red-700">
                  {recommendationError}
                </p>
              )}
              {recommendations.slice(0, 3).map((rec) => (
                <div key={rec.tableId} className="mt-2 flex items-center justify-between text-xs">
                  <span>{rec.tableLabel}</span>
                  <button
                    type="button"
                    onClick={() => handleSeatParty(rec.tableId)}
                    className="rounded bg-slate-900 px-2 py-1 text-white"
                  >
                    Seat
                  </button>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>

      {/* 4-Column KPI Metrics Row */}
      <section aria-labelledby="kpi-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="kpi-heading" className="text-lg font-semibold text-slate-900">
            Performance &amp; Swarm Efficiency
          </h2>
          <button
            type="button"
            onClick={onOpenFallbackTickets}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            View Fallback Ticket Strip
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="text-xs font-medium text-slate-500">Hot-Food Delivery Wait</div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {m.hotFoodWaitAvgMin.toFixed(1)} min
              </span>
              <span className="font-mono text-xs font-semibold text-emerald-700 tabular-nums">
                -{hotDeltaPct}% vs FIFO
              </span>
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Baseline: {m.hotFoodWaitBaselineMin.toFixed(1)} min
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="text-xs font-medium text-slate-500">Avg Ticket Completion</div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {m.ticketCompletionAvgMin.toFixed(1)} min
              </span>
              <span className="font-mono text-xs font-semibold text-emerald-700 tabular-nums">
                -{ticketDeltaPct}%
              </span>
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Baseline: {m.ticketCompletionBaselineMin.toFixed(1)} min
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="text-xs font-medium text-slate-500">Waiter Walking Distance</div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {m.waiterWalkAvgMeters} m
              </span>
              <span className="font-mono text-xs font-semibold text-emerald-700 tabular-nums">
                -{walkDeltaPct}%
              </span>
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Unoptimized avg: {m.waiterWalkBaselineMeters} m
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="text-xs font-medium text-slate-500">PSO Engine Speed</div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {m.psoSolveMs} ms
              </span>
              <span className="font-mono text-xs font-semibold text-emerald-700 tabular-nums">
                {m.hysteresisRetainedPct}% stable
              </span>
            </div>
            <div className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
              Iter {m.psoIterationsUsed}/{m.psoMaxIterations} · Tick #{m.tickNumber}
            </div>
          </div>
        </div>
      </section>

      {/* Report Agent Summary & Live Blackboard Events */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-orange-600" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">
                Shift Optimization Summary
              </h2>
            </div>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              ω={m.inertiaOmega} · {m.hysteresisRetainedPct}% route stability
            </span>
          </div>

          <p className="mt-4 text-sm leading-relaxed text-slate-800">{m.reportSummary}</p>

          <ul className="mt-4 space-y-2.5 border-t border-slate-100 pt-4 text-sm text-slate-600">
            {m.agentInsights.map((insight, idx) => (
              <li key={idx} className="flex items-start gap-2.5">
                <span className="font-mono text-xs font-bold text-slate-400 mt-0.5">
                  0{idx + 1}.
                </span>
                <span>{insight}</span>
              </li>
            ))}
          </ul>

          {/* PSO Convergence Bar Chart */}
          <div className="mt-5 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>PSO Fitness Convergence (warm-started)</span>
              <span className="font-mono tabular-nums">Final score: {m.fitnessScore}</span>
            </div>
            <div className="mt-2.5 flex h-14 items-end gap-1.5">
              {m.particleConvergenceHistory.map((val, i) => {
                const maxV = Math.max(...m.particleConvergenceHistory, 1);
                const minV = Math.min(...m.particleConvergenceHistory);
                const norm = maxV === minV ? 0.5 : (val - minV) / (maxV - minV);
                const heightPct = Math.round(25 + norm * 75);
                return (
                  <div
                    key={i}
                    title={`Iter ${i}: fitness ${val}`}
                    style={{height: `${heightPct}%`}}
                    className={`flex-1 rounded-t ${
                      i === m.particleConvergenceHistory.length - 1
                        ? 'bg-orange-600'
                        : 'bg-slate-300'
                    }`}
                  />
                );
              })}
            </div>
          </div>
        </section>

        <section className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-slate-700" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">
                Stigmergy Blackboard Log
              </h2>
            </div>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {state.tasks.length} open tasks
            </span>
          </div>

          <div className="mt-3 max-h-[300px] divide-y divide-slate-100 overflow-y-auto">
            {state.recentEvents.map((evt) => (
              <div key={evt.id} className="py-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900">{evt.actor}</span>
                  <span className="font-mono text-slate-400 tabular-nums">
                    {new Date(evt.timestamp).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-600">{evt.message}</p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
