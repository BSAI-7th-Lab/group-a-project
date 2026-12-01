/**
 * Week 4 dry-run: scripted rush-hour against a RUNNING backend.
 *   npm run dev            (terminal 1)
 *   npm run sim:rush       (terminal 2)   optional: BASE=http://host:3000 ROUNDS=12
 * Fires orders from many tables, bills, delays and completions the way real
 * users would, then asserts the frontend-facing contract + the <50 ms PSO target.
 */
const BASE = process.env.BASE ?? 'http://localhost:3000';
const ROUNDS = Number(process.env.ROUNDS ?? 10);

let failures = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!ok) failures++;
};

async function call<T = any>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(BASE + url, {
    method,
    headers: {'Content-Type': 'application/json'},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status}`);
  return res.json() as Promise<T>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const health = await call('/api/health');
  check(health.ok === true, 'backend reachable');

  let state = await call('/api/state');
  const menuId = state.tickets[0]?.items[0]?.menuItemId ?? 'starter-burrata';
  const tableIds: number[] = state.tables.map((t: any) => t.tableId);

  // Burst of orders from every table (rush hour)
  for (let r = 0; r < ROUNDS; r++) {
    const tableId = tableIds[r % tableIds.length];
    const res = await call('/api/orders', 'POST', {
      tableId,
      items: [{menuItemId: menuId, quantity: 1 + (r % 3), notes: r % 2 ? 'no onions' : ''}],
    });
    check(!!res.ticket?.id, `order accepted for table ${tableId}`);
  }
  // Bad input must be rejected, not crash
  const bad = await fetch(BASE + '/api/orders', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({tableId: 999, items: []}),
  });
  check(bad.status === 400, 'invalid order rejected with 400');

  await call('/api/demo/rush', 'POST');
  state = await call('/api/swarm/tick', 'POST');
  check(state.tasks.length > 0, `swarm produced tasks (${state.tasks.length})`);
  check(
    state.tasks.every((t: any) => t.assignedWaiterId),
    'every task assigned to a waiter',
  );
  check(state.metrics.psoSolveMs < 50, `PSO solve ${state.metrics.psoSolveMs} ms < 50 ms target`);

  // Waiter taps: delay one, complete everything else
  const first = state.tasks[0];
  state = await call(`/api/waiters/${first.assignedWaiterId}/tasks/${first.id}/delay`, 'POST');
  const reassigned = state.tasks.find((t: any) => t.id === first.id);
  check(!reassigned || reassigned.delayedCount >= 1, 'delayed task flagged / reassigned');

  let guard = 0;
  while (state.tasks.length > 0 && guard++ < 50) {
    const t = state.tasks[0];
    state = await call(`/api/waiters/${t.assignedWaiterId}/tasks/${t.id}/complete`, 'POST');
    await sleep(20);
  }
  check(state.tasks.length === 0, 'queue drains to zero after Done taps');

  // Bill + pay path
  const t0 = tableIds[0];
  await call(`/api/tables/${t0}/request-bill`, 'POST');
  state = await call(`/api/tables/${t0}/pay`, 'POST');
  check(state.tickets.filter((t: any) => t.tableId === t0 && !t.paid).length === 0, 'table paid cleanly');

  console.log(failures === 0 ? '\nRUSH DRY-RUN: ALL PASSED' : `\nRUSH DRY-RUN: ${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('Simulation crashed:', e.message);
  process.exit(1);
});
