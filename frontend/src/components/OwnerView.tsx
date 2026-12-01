import React, {useEffect, useState} from 'react';
import {
  Activity,
  Ban,
  Flame,
  Move,
  Printer,
  QrCode,
  RefreshCw,
  Trash2,
  Users,
  Zap,
} from 'lucide-react';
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
  onOpenQRModal: () => void;
  onOpenFallbackTickets: () => void;
}

export const OwnerView: React.FC<OwnerViewProps> = ({
  state,
  onMutate,
  onOpenQRModal,
  onOpenFallbackTickets,
}) => {
  const [editMode, setEditMode] = useState(false);
  const [showParticles, setShowParticles] = useState(true);
  const [partySize, setPartySize] = useState(4);
  const [recommendations, setRecommendations] = useState<SeatingRecommendation[]>([]);
  const [recommendationError, setRecommendationError] = useState<string | null>(null);
  const [secondsUntilTick, setSecondsUntilTick] = useState(30);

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
      label: idx === 1 ? 'Blocked Aisle (Large Party)' : `Blocked Zone #${idx}`,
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
            Floorplan Editor · Live PSO &amp; ACO Swarm Canvas · Performance Reports
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Restaurant Operations &amp; Live Floor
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
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 text-xs font-semibold text-red-900 hover:bg-red-100 whitespace-nowrap"
          >
            <Ban className="h-3.5 w-3.5" aria-hidden="true" />
            Drop Obstacle
          </button>

          {state.obstacles.length > 0 && (
            <button
              type="button"
              onClick={handleClearObstacles}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear ({state.obstacles.length})
            </button>
          )}

          <button
            type="button"
            onClick={() => onMutate('/api/demo/rush', 'POST')}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-orange-600 px-3.5 text-xs font-semibold text-white hover:bg-orange-700 whitespace-nowrap"
          >
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            Simulate Rush Order
          </button>

          <button
            type="button"
            onClick={() => onMutate('/api/swarm/tick', 'POST')}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap tabular-nums"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            PSO Tick ({secondsUntilTick}s)
          </button>

          <button
            type="button"
            onClick={onOpenQRModal}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
            Table QRs
          </button>
        </div>
      </div>

      {/* Primary Focal Anchor: Live Swarm Canvas + ACO Seating Sidebar */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-8 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              {editMode
                ? 'Floorplan Geometry Editor (Drag Tables & Stations)'
                : 'Live Floor & Swarm Dispatch Map'}
            </h2>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-600">
              <input
                type="checkbox"
                checked={showParticles}
                onChange={(e) => setShowParticles(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-slate-900"
              />
              Show ACO pheromone paths
            </label>
          </div>

          <FloorplanCanvas
            state={state}
            editMode={editMode}
            showParticles={showParticles}
            onCommitLayout={handleCommitLayout}
          />
        </div>

        {/* Right Column: Seating ACO + Dwell Predictor */}
        <aside className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-slate-700" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">
                Seating &amp; Turnover ACO
              </h2>
            </div>
            <span className="font-mono text-xs text-slate-500">ML Dwell Model</span>
          </div>

          <div className="mt-4">
            <label htmlFor="aco-party-size" className="block text-xs font-medium text-slate-600">
              Walk-in Party Size
            </label>
            <div className="mt-2 grid grid-cols-4 gap-1.5" id="aco-party-size">
              {[2, 4, 5, 6].map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => setPartySize(size)}
                  className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors tabular-nums ${
                    partySize === size
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {size} Guests
                </button>
              ))}
            </div>
          </div>

          <div className="mt-5 divide-y divide-slate-100">
            {recommendationError && (
              <p role="alert" className="py-3 text-xs text-red-700">
                Seating recommendations unavailable: {recommendationError}
              </p>
            )}
            {recommendations.slice(0, 4).map((rec, idx) => {
              const tableNode = state.tables.find((t) => t.tableId === rec.tableId);
              const isFree = tableNode?.status === 'free';
              return (
                <div key={rec.tableId} className="py-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-slate-900">
                      {idx === 0 ? 'Best Fit · ' : ''}
                      {rec.tableLabel} ({rec.seats} seats)
                    </div>
                    <span className="font-mono text-xs font-semibold text-emerald-700 tabular-nums">
                      ACO {rec.acoScore}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{rec.reason}</p>
                  {isFree && (
                    <button
                      type="button"
                      onClick={() => handleSeatParty(rec.tableId)}
                      className="mt-2.5 min-h-[38px] rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      Seat Party of {partySize} at {rec.tableLabel}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </aside>
      </div>

      {/* 4-Column KPI Metrics Row (Proposal Section 11) */}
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
            <div className="text-xs font-medium text-slate-500">Table Turnover Rate</div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {m.coversPerHour.toFixed(1)}/hr
              </span>
              <span className="font-mono text-xs font-semibold text-emerald-700 tabular-nums">
                +11% covers
              </span>
            </div>
            <div className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
              PSO solve: {m.psoSolveMs} ms · iter {m.psoIterationsUsed}/{m.psoMaxIterations}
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
                Report Agent Shift Summary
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
              <span>PSO Fitness Convergence (30 particles, warm-started)</span>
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
