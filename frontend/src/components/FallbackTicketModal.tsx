import React from 'react';
import {Printer, X} from 'lucide-react';
import type {RestaurantBlackboard} from '../types/swarm.ts';

interface FallbackTicketModalProps {
  state: RestaurantBlackboard;
  onClose: () => void;
}

export const FallbackTicketModal: React.FC<FallbackTicketModalProps> = ({state, onClose}) => {
  const activeTickets = state.tickets.filter(
    (tk) => tk.items.some((i) => i.status !== 'delivered') || tk.billRequested,
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-2xl">
        <div className="no-print flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Offline Dispatch &amp; Ticket Strip Fallback
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Plain-text operational snapshot for pass &amp; kitchen printers during Wi-Fi drops.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              Print Strips
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close fallback view"
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="max-h-[70vh] overflow-y-auto p-6 font-mono text-xs leading-relaxed text-slate-800">
          <div className="mb-4 border-b border-dashed border-slate-300 pb-3">
            <div>SWARMDINING PASS STRIP · TICK #{state.metrics.tickNumber}</div>
            <div>GENERATED: {new Date(state.metrics.lastTickAt).toLocaleTimeString()}</div>
          </div>

          <div className="mb-5">
            <div className="mb-2 font-semibold text-slate-950">WAITER SEQUENCE QUEUE</div>
            {state.tasks.length === 0 ? (
              <div className="text-slate-500">No pending floor tasks.</div>
            ) : (
              <div className="space-y-1.5">
                {state.tasks.map((task) => {
                  const w = state.waiters.find((wt) => wt.id === task.assignedWaiterId);
                  return (
                    <div key={task.id} className="flex items-center justify-between border-b border-slate-100 py-1">
                      <span>
                        [{task.urgency.toUpperCase()}] {task.title}
                      </span>
                      <span className="tabular-nums text-slate-600">
                        {w ? `${w.code} ${w.name}` : 'UNASSIGNED'} · #{task.sequenceIndex + 1}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <div className="mb-2 font-semibold text-slate-950">ACTIVE KITCHEN TICKETS</div>
            {activeTickets.length === 0 ? (
              <div className="text-slate-500">All kitchen items delivered.</div>
            ) : (
              <div className="space-y-3">
                {activeTickets.map((tk) => (
                  <div key={tk.id} className="rounded border border-dashed border-slate-300 p-3">
                    <div className="flex justify-between font-semibold">
                      <span>
                        TABLE {tk.tableId} · {tk.id}
                      </span>
                      <span>{tk.billRequested ? 'BILL REQUESTED' : 'ACTIVE'}</span>
                    </div>
                    <div className="mt-1.5 space-y-1">
                      {tk.items.map((item) => (
                        <div key={item.id} className="flex justify-between">
                          <span>
                            {item.quantity}x {item.name} ({item.station})
                            {item.notes ? ` [${item.notes}]` : ''}
                          </span>
                          <span className="uppercase">{item.status}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
