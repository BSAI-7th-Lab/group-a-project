import React from 'react';
import {QRCodeSVG} from 'qrcode.react';
import {ExternalLink, X} from 'lucide-react';
import type {FloorNode} from '../types/swarm.ts';

interface TableQRModalProps {
  tables: FloorNode[];
  selectedTableId: number;
  onSelectTableForCustomer: (tableId: number) => void;
  onClose: () => void;
}

export const TableQRModal: React.FC<TableQRModalProps> = ({
  tables,
  selectedTableId,
  onSelectTableForCustomer,
  onClose,
}) => {
  const [activeId, setActiveId] = React.useState(selectedTableId);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const qrUrl = `${origin}/?role=customer&table=${activeId}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Table QR Codes</h2>
            <p className="mt-0.5 text-sm text-slate-500">
              Scan with any phone camera to launch that table&apos;s live ordering session.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR modal"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex flex-wrap gap-1.5">
          {tables.map((t) => {
            const id = t.tableId ?? 1;
            const active = id === activeId;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveId(id)}
                className={`min-h-[40px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                Table {id}
              </button>
            );
          })}
        </div>

        <div className="mt-6 flex flex-col items-center rounded-xl border border-slate-200 bg-slate-50 p-6">
          <div className="rounded-xl bg-white p-4 shadow-xs border border-slate-100">
            <QRCodeSVG value={qrUrl} size={184} level="M" fgColor="#0F172A" bgColor="#FFFFFF" />
          </div>
          <div className="mt-4 text-center">
            <div className="text-base font-semibold text-slate-900">Table {activeId}</div>
            <div className="mt-1 font-mono text-xs text-slate-500 break-all">{qrUrl}</div>
          </div>

          <button
            type="button"
            onClick={() => {
              onSelectTableForCustomer(activeId);
              onClose();
            }}
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-orange-700 transition-colors min-h-[44px]"
          >
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            Open Table {activeId} Customer Screen
          </button>
        </div>
      </div>
    </div>
  );
};
