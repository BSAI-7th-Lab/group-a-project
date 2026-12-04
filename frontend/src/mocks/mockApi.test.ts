import {describe, expect, it} from 'vitest';
import {createMockStore, getMockSeatingRecommendations} from './mockApi.ts';

describe('mock backend contract', () => {
  it('order adds a ticket', async () => {
    const s = createMockStore();
    const before = s.get().tickets.length;
    await s.request('/api/orders', {tableId: 4, items: [{menuItemId: 'x', quantity: 2}]});
    expect(s.get().tickets.length).toBe(before + 1);
  });
  it('Done removes the task', async () => {
    const s = createMockStore();
    const t = s.get().tasks[0];
    await s.request(`/api/waiters/${t.assignedWaiterId}/tasks/${t.id}/complete`);
    expect(s.get().tasks.find((x) => x.id === t.id)).toBeUndefined();
  });
  it('Delayed bumps delayedCount and reassigns', async () => {
    const s = createMockStore();
    const t = s.get().tasks[0];
    await s.request(`/api/waiters/${t.assignedWaiterId}/tasks/${t.id}/delay`);
    const after = s.get().tasks.find((x) => x.id === t.id)!;
    expect(after.delayedCount).toBe(t.delayedCount + 1);
    expect(after.assignedWaiterId).not.toBe(t.assignedWaiterId);
  });

  it('recommends free tables with enough seats, preferring the closest fit', () => {
    const state = createMockStore().get();
    const recommendations = getMockSeatingRecommendations(state, 4);

    expect(recommendations.map((recommendation) => recommendation.tableId)).toEqual([8, 5]);
    expect(recommendations.every((recommendation) => recommendation.seats >= 4)).toBe(true);
  });

  it('configures total table count up and down cleanly', async () => {
    const s = createMockStore();
    await s.request('/api/tables/configure', {count: 12});
    expect(s.get().tables.length).toBe(12);
    expect(s.get().tables[11].tableId).toBe(12);

    await s.request('/api/tables/configure', {count: 5});
    expect(s.get().tables.length).toBe(5);
    expect(s.get().tasks.every((t) => t.tableId <= 5)).toBe(true);
  });

  it('marks an entire kitchen ticket ready and creates waiter tasks', async () => {
    const s = createMockStore();
    const res = (await s.request('/api/orders', {
      tableId: 2,
      items: [
        {menuItemId: 'main-ribeye', quantity: 1},
        {menuItemId: 'side-fries', quantity: 1},
      ],
    })) as {ticket: {id: string}};
    const tasksBefore = s.get().tasks.length;
    await s.request(`/api/kds/tickets/${res.ticket.id}/ready`);
    const updatedTicket = s.get().tickets.find((tk) => tk.id === res.ticket.id)!;
    expect(updatedTicket.items.every((it) => it.status === 'plated')).toBe(true);
    expect(s.get().tasks.length).toBe(tasksBefore + 2);
  });
});
