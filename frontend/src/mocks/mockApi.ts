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

    return state; // KDS / floorplan / seating: unchanged in mock mode
  }

  return {
    get: () => state,
    request: async <T,>(url: string, body?: unknown): Promise<T> => handle(url, body) as T,
  };
}
