import React, {useEffect, useRef, useState} from 'react';
import {FEATURES} from '../config.ts';
import type {FloorNode, FloorObstacle, RestaurantBlackboard} from '../types/swarm.ts';
import {computeWalkCost} from '../utils/walkMath.ts';

interface FloorplanCanvasProps {
  state: RestaurantBlackboard;
  editMode: boolean;
  showParticles: boolean;
  onCommitLayout: (payload: {
    tables: FloorNode[];
    stations: FloorNode[];
    obstacles: FloorObstacle[];
  }) => void;
}

type DragTarget =
  | {kind: 'table'; id: string; offsetX: number; offsetY: number}
  | {kind: 'station'; id: string; offsetX: number; offsetY: number}
  | {kind: 'obstacle'; id: string; offsetX: number; offsetY: number};

const LOGICAL_W = 1000;
const LOGICAL_H = 600;

const WAITER_COLORS: Record<string, string> = {
  w1: '#0F766E', // Teal
  w2: '#EA580C', // Orange
  w3: '#2563EB', // Cobalt
  w4: '#7C3AED', // Indigo/Violet
};

export const FloorplanCanvas: React.FC<FloorplanCanvasProps> = ({
  state,
  editMode,
  showParticles,
  onCommitLayout,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [localTables, setLocalTables] = useState<FloorNode[]>(state.tables);
  const [localStations, setLocalStations] = useState<FloorNode[]>(state.stations);
  const [localObstacles, setLocalObstacles] = useState<FloorObstacle[]>(state.obstacles);
  const dragRef = useRef<DragTarget | null>(null);
  const [hoveredInfo, setHoveredInfo] = useState<string | null>(null);

  // Sync remote WebSocket updates only when user is NOT actively dragging
  useEffect(() => {
    if (!dragRef.current) {
      setLocalTables(state.tables);
      setLocalStations(state.stations);
      setLocalObstacles(state.obstacles);
    }
  }, [state.tables, state.stations, state.obstacles]);

  // Coordinate helper from pointer event to 1000x600 logical space
  const toLogicalPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return {x: 0, y: 0};
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * LOGICAL_W,
      y: ((e.clientY - rect.top) / rect.height) * LOGICAL_H,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = toLogicalPoint(e);

    // Obstacles are always draggable so owners can test dynamic rerouting in live mode too
    for (let i = localObstacles.length - 1; i >= 0; i--) {
      const obs = localObstacles[i];
      if (
        pt.x >= obs.x &&
        pt.x <= obs.x + obs.width &&
        pt.y >= obs.y &&
        pt.y <= obs.y + obs.height
      ) {
        dragRef.current = {
          kind: 'obstacle',
          id: obs.id,
          offsetX: pt.x - obs.x,
          offsetY: pt.y - obs.y,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }

    if (!editMode) return;

    for (const t of localTables) {
      if (Math.hypot(pt.x - t.x, pt.y - t.y) <= 34) {
        dragRef.current = {
          kind: 'table',
          id: t.id,
          offsetX: pt.x - t.x,
          offsetY: pt.y - t.y,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }

    for (const s of localStations) {
      if (Math.abs(pt.x - s.x) <= 58 && Math.abs(pt.y - s.y) <= 24) {
        dragRef.current = {
          kind: 'station',
          id: s.id,
          offsetX: pt.x - s.x,
          offsetY: pt.y - s.y,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = toLogicalPoint(e);
    const drag = dragRef.current;

    if (!drag) {
      // Hover tooltip inspection
      const hoveredTable = localTables.find((t) => Math.hypot(pt.x - t.x, pt.y - t.y) <= 34);
      if (hoveredTable) {
        const statusLabel = (hoveredTable.status ?? 'free').replace('_', ' ');
        setHoveredInfo(
          FEATURES.enableAcoSeating
            ? `${hoveredTable.label} · ${hoveredTable.seats} seats · ${statusLabel} · ACO pheromone ${(hoveredTable.pheromoneScore ?? 0.8).toFixed(2)}`
            : `${hoveredTable.label} · Status: ${statusLabel}`,
        );
        return;
      }
      const hoveredObs = localObstacles.find(
        (o) => pt.x >= o.x && pt.x <= o.x + o.width && pt.y >= o.y && pt.y <= o.y + o.height,
      );
      if (hoveredObs) {
        setHoveredInfo(`${hoveredObs.label} — drag to reposition blocked aisle (edge weight ×10)`);
        return;
      }
      setHoveredInfo(null);
      return;
    }

    const nx = Math.max(40, Math.min(LOGICAL_W - 40, pt.x - drag.offsetX));
    const ny = Math.max(40, Math.min(LOGICAL_H - 40, pt.y - drag.offsetY));

    if (drag.kind === 'table') {
      setLocalTables((prev) =>
        prev.map((t) => (t.id === drag.id ? {...t, x: Math.round(nx), y: Math.round(ny)} : t)),
      );
    } else if (drag.kind === 'station') {
      setLocalStations((prev) =>
        prev.map((s) => (s.id === drag.id ? {...s, x: Math.round(nx), y: Math.round(ny)} : s)),
      );
    } else if (drag.kind === 'obstacle') {
      setLocalObstacles((prev) =>
        prev.map((o) =>
          o.id === drag.id
            ? {
                ...o,
                x: Math.max(20, Math.min(LOGICAL_W - o.width - 20, Math.round(pt.x - drag.offsetX))),
                y: Math.max(20, Math.min(LOGICAL_H - o.height - 20, Math.round(pt.y - drag.offsetY))),
              }
            : o,
        ),
      );
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture already released
    }
    onCommitLayout({
      tables: localTables,
      stations: localStations,
      obstacles: localObstacles,
    });
  };

  // Animation loop for live swarm canvas rendering
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let frameId = 0;

    const render = (timeMs: number) => {
      const dpr = window.devicePixelRatio || 1;
      const targetW = LOGICAL_W * dpr;
      const targetH = LOGICAL_H * dpr;
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // 1. Floor background & 1m (50px) architectural grid
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

      ctx.strokeStyle = '#F1F5F9';
      ctx.lineWidth = 1;
      for (let gx = 0; gx <= LOGICAL_W; gx += 50) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, LOGICAL_H);
        ctx.stroke();
      }
      for (let gy = 0; gy <= LOGICAL_H; gy += 50) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(LOGICAL_W, gy);
        ctx.stroke();
      }

      // 2. Subtle ACO Pheromone / Particle Field if toggled
      const allNodes = [...localTables, ...localStations];
      const findLocalNode = (id: string) =>
        allNodes.find((n) => n.id === id) ?? localStations[0];

      if (showParticles) {
        const kitchen = findLocalNode('station-kitchen');
        for (const t of localTables) {
          const ph = t.pheromoneScore ?? 0.75;
          ctx.strokeStyle = `rgba(15, 118, 110, ${(ph * 0.22).toFixed(2)})`;
          ctx.lineWidth = ph * 3;
          ctx.beginPath();
          ctx.moveTo(kitchen.x, kitchen.y);
          ctx.lineTo(t.x, t.y);
          ctx.stroke();
        }
      }

      // 3. Dynamic Obstacles / Blocked Aisles (edge weight x10)
      for (const obs of localObstacles) {
        ctx.save();
        ctx.fillStyle = 'rgba(220, 38, 38, 0.10)';
        ctx.strokeStyle = '#DC2626';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.fillRect(obs.x, obs.y, obs.width, obs.height);
        ctx.strokeRect(obs.x, obs.y, obs.width, obs.height);
        ctx.setLineDash([]);

        ctx.fillStyle = '#991B1B';
        ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(obs.label, obs.x + obs.width / 2, obs.y + obs.height / 2 - 4);
        ctx.font = '500 10px "JetBrains Mono", monospace';
        ctx.fillText('BLOCKED · ×10 WALK COST', obs.x + obs.width / 2, obs.y + obs.height / 2 + 12);
        ctx.restore();
      }

      // 4. Waiter PSO Planned Route Vectors
      for (const route of state.routes) {
        if (route.nodeSequence.length < 2) continue;
        const color = WAITER_COLORS[route.waiterId] ?? '#0F172A';
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        ctx.setLineDash([7, 5]);
        if (!prefersReducedMotion) {
          ctx.lineDashOffset = -(timeMs * 0.025);
        }

        for (let i = 0; i < route.nodeSequence.length - 1; i++) {
          const a = findLocalNode(route.nodeSequence[i]);
          const b = findLocalNode(route.nodeSequence[i + 1]);
          const walk = computeWalkCost(a, b, localObstacles);

          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          if (walk.blocked) {
            // Draw visual detour arc around obstacle
            const midX = (a.x + b.x) / 2;
            const midY = Math.min(a.y, b.y) - 65;
            ctx.quadraticCurveTo(midX, midY, b.x, b.y);
          } else {
            ctx.lineTo(b.x, b.y);
          }
          ctx.stroke();

          // Arrowhead at destination
          const angle = Math.atan2(b.y - a.y, b.x - a.x);
          ctx.save();
          ctx.setLineDash([]);
          ctx.fillStyle = color;
          ctx.translate(b.x - Math.cos(angle) * 26, b.y - Math.sin(angle) * 26);
          ctx.rotate(angle);
          ctx.beginPath();
          ctx.moveTo(6, 0);
          ctx.lineTo(-5, -4);
          ctx.lineTo(-5, 4);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();
      }

      // 5. Stations (Kitchen Pass, Bar, Host Entrance)
      for (const st of localStations) {
        ctx.save();
        ctx.fillStyle = st.kind === 'kitchen' ? '#0F172A' : st.kind === 'bar' ? '#1E293B' : '#334155';
        ctx.beginPath();
        ctx.roundRect(st.x - 58, st.y - 22, 116, 44, 8);
        ctx.fill();

        if (editMode) {
          ctx.strokeStyle = '#EA580C';
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        ctx.fillStyle = '#FFFFFF';
        ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(st.label, st.x, st.y);
        ctx.restore();
      }

      // 6. Tables with Live Status & Active Glowing Task Rings
      const pulse = prefersReducedMotion ? 0.5 : (Math.sin(timeMs * 0.005) + 1) / 2;

      for (const tbl of localTables) {
        const activeTableTasks = state.tasks.filter((t) => t.tableId === tbl.tableId);
        const hasHot = activeTableTasks.some((t) => t.urgency === 'hot');
        const hasBill = activeTableTasks.some((t) => t.urgency === 'bill');

        // Glowing task ring
        if (hasHot || hasBill || activeTableTasks.length > 0) {
          ctx.save();
          const radius = 34 + pulse * 8;
          ctx.strokeStyle = hasHot
            ? `rgba(234, 88, 12, ${(0.3 + pulse * 0.45).toFixed(2)})`
            : hasBill
              ? `rgba(217, 119, 6, ${(0.3 + pulse * 0.4).toFixed(2)})`
              : 'rgba(37, 99, 235, 0.32)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(tbl.x, tbl.y, radius, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        let fill = '#F8FAFC';
        let stroke = '#CBD5E1';
        let textCol = '#0F172A';

        if (tbl.status === 'waiting_food') {
          fill = '#FFF7ED';
          stroke = '#EA580C';
        } else if (tbl.status === 'bill_requested') {
          fill = '#FEF3C7';
          stroke = '#D97706';
        } else if (tbl.status === 'dining' || tbl.status === 'ordering') {
          fill = '#ECFDF5';
          stroke = '#16A34A';
        }

        ctx.save();
        ctx.fillStyle = fill;
        ctx.strokeStyle = editMode ? '#0F172A' : stroke;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(tbl.x, tbl.y, 28, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = textCol;
        ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(tbl.label, tbl.x, tbl.y - 2);

        ctx.fillStyle = '#475569';
        ctx.font = '500 10px "JetBrains Mono", monospace';
        const subLabel = hasHot
          ? 'HOT'
          : hasBill
            ? 'BILL'
            : FEATURES.enableAcoSeating
              ? `${tbl.seats}p`
              : tbl.status && tbl.status !== 'free'
                ? 'BUSY'
                : 'FREE';
        ctx.fillText(subLabel, tbl.x, tbl.y + 13);
        ctx.restore();
      }

      // 7. Inferred Waiter Positions (dots offset slightly from node center)
      state.waiters.forEach((w, idx) => {
        const node = findLocalNode(w.currentNodeId);
        const angle = (idx * Math.PI) / 2 + 0.6;
        const wx = node.x + Math.cos(angle) * 26;
        const wy = node.y + Math.sin(angle) * 26;
        const color = WAITER_COLORS[w.id] ?? '#0F172A';

        ctx.save();
        ctx.fillStyle = color;
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(wx, wy, 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#FFFFFF';
        ctx.font = '700 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(w.code, wx, wy);
        ctx.restore();
      });

      // 8. Scale Reference Bar (bottom-left)
      ctx.save();
      ctx.fillStyle = '#64748B';
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(24, LOGICAL_H - 22);
      ctx.lineTo(124, LOGICAL_H - 22);
      ctx.stroke();
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.fillText('2 meters (100 px)', 24, LOGICAL_H - 28);
      ctx.restore();

      ctx.restore();

      if (!prefersReducedMotion) {
        frameId = window.requestAnimationFrame(render);
      }
    };

    frameId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(frameId);
  }, [localTables, localStations, localObstacles, state.routes, state.tasks, state.waiters, editMode, showParticles]);

  return (
    <div className="relative w-full overflow-hidden rounded-xl border border-slate-200 bg-white">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        className={`block w-full aspect-[5/3] touch-none ${
          editMode ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
        }`}
      />
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="font-medium text-slate-800">
            {hoveredInfo ??
              (editMode
                ? 'Drag tables, stations, or obstacles to edit floor coordinates'
                : 'Live Swarm Canvas · Drag any obstacle to test instant PSO rerouting')}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]">
          <span className="text-orange-700 font-semibold">● W2 Liam</span>
          <span className="text-teal-700 font-semibold">● W1 Maya</span>
          <span className="text-blue-700 font-semibold">● W3 Priya</span>
          <span className="text-violet-700 font-semibold">● W4 Mateo</span>
        </div>
      </div>
    </div>
  );
};
