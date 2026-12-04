import sample from './blackboard.sample.json';
import type {RestaurantBlackboard, SeatingRecommendation} from '../types/swarm.ts';

/**
 * Week 1 "mock state stubs": lets the frontend run with NO backend.
 * Enable with ?mock=1 in the URL.
 * Mirrors the REST contract in README.md, so swapping to the real FastAPI
 * backend needs zero UI changes.
 */
export const MOCK_FLAG = 'mock';

export function isMockRequested(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get(MOCK_FLAG) === '1';
}

export function getMockSeatingRecommendations(
  state: RestaurantBlackboard,
  partySize: number,
): SeatingRecommendation[] {
  return state.tables
    .flatMap((table) => {
      if (
        table.kind !== 'table' ||
        table.status !== 'free' ||
        table.tableId === undefined ||
        table.seats === undefined ||
        table.seats < partySize
      ) {
        return [];
      }

      const pheromone = table.pheromoneScore ?? 0;
      return [
        {
          tableId: table.tableId,
          tableLabel: table.label,
          seats: table.seats,
          acoScore: Math.round(pheromone * 100),
          pheromone,
          predictedDwellMin: 45,
          reason:
            table.seats === partySize
              ? 'Best capacity fit for this party (mock recommendation).'
              : 'Available table with enough seats (mock recommendation).',
        },
      ];
    })
    .sort((a, b) => a.seats - b.seats || b.acoScore - a.acoScore);
}

const fresh = () => structuredClone(sample) as unknown as RestaurantBlackboard;

export function createMockStore() {
  let state: RestaurantBlackboard = fresh();

  const log = (message: string) => {
    state.recentEvents = [
      {id: `mock-${Date.now()}`, timestamp: Date.now(), actor: 'mock', message},
      ...state.recentEvents,
    ].slice(0, 30);
  };

  const dropTask = (taskId: string) => {
    state.tasks = state.tasks.filter((t) => t.id !== taskId);
    state.routes = state.routes.map((r) => ({
      ...r,
      taskIds: r.taskIds.filter((id) => id !== taskId),
    }));
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function handle(url: string, body?: any): unknown {
    let m: RegExpMatchArray | null;

    if (url === '/api/orders') {
      const now = Date.now();
      const ticketId = `TK-M${Math.floor(Math.random() * 900 + 100)}`;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const items = (body?.items ?? []).map((it: any, i: number) => ({
        id: `mock-item-${now}-${i}`,
        ticketId,
        tableId: body.tableId,
        menuItemId: it.menuItemId,
        name: it.menuItemId,
        station: 'grill',
        quantity: it.quantity,
        notes: it.notes ?? '',
        prepMinutes: 8,
        status: 'queued',
        createdAt: now,
        delayMinutes: 0,
        scheduledStartOffsetMin: 0,
        batchedWithTicketIds: [],
        unitPrice: 10,
      }));
      const ticket = {
        id: ticketId,
        tableId: body.tableId,
        items,
        createdAt: now,
        paid: Boolean(body.payNow),
        billRequested: false,
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      state.tickets = [...state.tickets, ticket as any];
      log(`Mock order ${ticketId} for Table ${body.tableId}`);
      return {ticket, state};
    }

    if ((m = url.match(/^\/api\/tables\/(\d+)\/request-bill$/))) {
      const id = Number(m[1]);
      state.tickets = state.tickets.map((t) => (t.tableId === id ? {...t, billRequested: true} : t));
      state.tables = state.tables.map((t) =>
        t.tableId === id ? {...t, status: 'bill_requested'} : t,
      );
      return state;
    }

    if ((m = url.match(/^\/api\/tables\/(\d+)\/pay$/))) {
      const id = Number(m[1]);
      state.tickets = state.tickets.map((t) => (t.tableId === id ? {...t, paid: true} : t));
      state.tables = state.tables.map((t) => (t.tableId === id ? {...t, status: 'clearing'} : t));
      return state;
    }

    if ((m = url.match(/^\/api\/waiters\/[^/]+\/tasks\/([^/]+)\/complete$/))) {
      dropTask(m[1]);
      return state;
    }

    if ((m = url.match(/^\/api\/waiters\/([^/]+)\/tasks\/([^/]+)\/delay$/))) {
      const [, waiterId, taskId] = m;
      const other = state.waiters.find((w) => w.id !== waiterId);
      state.tasks = state.tasks.map((t) =>
        t.id === taskId
          ? {...t, delayedCount: t.delayedCount + 1, assignedWaiterId: other?.id ?? t.assignedWaiterId}
          : t,
      );
      return state;
    }

    if (url === '/api/swarm/tick') {
      state.metrics = {
        ...state.metrics,
        tickNumber: state.metrics.tickNumber + 1,
        lastTickAt: Date.now(),
      };
      return state;
    }

    if (url === '/api/demo/rush') {
      state = fresh();
      return state;
    }

    if ((m = url.match(/^\/api\/kds\/items\/([^/]+)\/plated$/))) {
      const itemId = m[1];
      const now = Date.now();
      for (const tk of state.tickets) {
        for (const it of tk.items) {
          if (it.id === itemId && it.status !== 'plated' && it.status !== 'delivered') {
            it.status = 'plated';
            it.platedAt = now;
            const isDrink = it.station === 'bar';
            const wId = state.waiters[state.tasks.length % Math.max(1, state.waiters.length)]?.id ?? 'w1';
            state.tasks = [
              ...state.tasks,
              {
                id: `task-${isDrink ? 'drink' : 'hot'}-${itemId}`,
                kind: isDrink ? 'drink_delivery' : 'hot_delivery',
                tableId: it.tableId,
                targetNodeId: `table-${it.tableId}`,
                pickupNodeId: isDrink ? 'station-bar' : 'station-kitchen',
                title: `T${it.tableId} ${it.name}${isDrink ? '' : ' (HOT)'}`,
                urgency: isDrink ? 'normal' : 'hot',
                createdAt: now,
                readyAt: now,
                assignedWaiterId: wId,
                sequenceIndex: 0,
                estimatedWalkSeconds: 20,
                delayedCount: 0,
                orderItemId: itemId,
              },
            ];
            log(`Marked ${it.name} ready for Table ${it.tableId}`);
          }
        }
      }
      return state;
    }

    if ((m = url.match(/^\/api\/kds\/tickets\/([^/]+)\/ready$/))) {
      const ticketId = m[1];
      const now = Date.now();
      const tk = state.tickets.find((t) => t.id === ticketId);
      if (tk) {
        for (const it of tk.items) {
          if (it.status !== 'plated' && it.status !== 'delivered') {
            it.status = 'plated';
            it.platedAt = now;
            const isDrink = it.station === 'bar';
            const wId = state.waiters[state.tasks.length % Math.max(1, state.waiters.length)]?.id ?? 'w1';
            state.tasks = [
              ...state.tasks,
              {
                id: `task-${isDrink ? 'drink' : 'hot'}-${it.id}`,
                kind: isDrink ? 'drink_delivery' : 'hot_delivery',
                tableId: it.tableId,
                targetNodeId: `table-${it.tableId}`,
                pickupNodeId: isDrink ? 'station-bar' : 'station-kitchen',
                title: `T${it.tableId} ${it.name}${isDrink ? '' : ' (HOT)'}`,
                urgency: isDrink ? 'normal' : 'hot',
                createdAt: now,
                readyAt: now,
                assignedWaiterId: wId,
                sequenceIndex: 0,
                estimatedWalkSeconds: 20,
                delayedCount: 0,
                orderItemId: it.id,
              },
            ];
          }
        }
        log(`Marked ticket ${ticketId} ready for Table ${tk.tableId}`);
      }
      return state;
    }

    if (url === '/api/tables/configure' && body && typeof body.count === 'number') {
      const count = Math.max(1, Math.min(40, Math.floor(body.count)));
      const existingById = new Map(state.tables.map((t) => [t.tableId ?? 0, t]));
      const cols = Math.max(4, Math.min(8, Math.ceil(Math.sqrt(count * 1.6))));
      const rows = Math.max(1, Math.ceil(count / cols));
      const nextTables = [];
      for (let k = 1; k <= count; k++) {
        const prev = existingById.get(k);
        if (prev) {
          nextTables.push(prev);
        } else {
          const idx = k - 1;
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          nextTables.push({
            id: `table-${k}`,
            kind: 'table' as const,
            tableId: k,
            label: `T${k}`,
            x: cols > 1 ? Math.round(140 + col * (720 / (cols - 1))) : 500,
            y: rows > 1 ? Math.round(215 + row * (225 / (rows - 1))) : 320,
            seats: 4,
            status: 'free' as const,
            pheromoneScore: 0.85,
          });
        }
      }
      state.tables = nextTables;
      state.tasks = state.tasks.filter((t) => t.tableId <= count);
      log(`Configured ${count} table(s)`);
      return state;
    }

    if (url === '/api/floorplan' && body) {
      if (Array.isArray(body.tables)) state.tables = body.tables;
      if (Array.isArray(body.stations)) state.stations = body.stations;
      if (Array.isArray(body.obstacles)) state.obstacles = body.obstacles;
      return state;
    }

    return state; // seating: unchanged in mock mode
  }

  return {
    get: () => state,
    request: async <T,>(url: string, body?: unknown): Promise<T> => handle(url, body) as T,
  };
}
