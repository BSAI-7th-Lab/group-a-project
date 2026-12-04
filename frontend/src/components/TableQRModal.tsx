import React, {useEffect, useState} from 'react';
import {QRCodeSVG} from 'qrcode.react';
import {Check, Copy, ExternalLink, Grid, Printer, X} from 'lucide-react';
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
  const [activeId, setActiveId] = useState(selectedTableId);
  const [viewAll, setViewAll] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!tables.some((t) => t.tableId === activeId)) {
      setActiveId(tables[0]?.tableId ?? 1);
    }
  }, [tables, activeId]);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const buildTableUrl = (id: number) => `${origin}/?table=${id}`;
  const qrUrl = buildTableUrl(activeId);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(qrUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs overflow-y-auto">
      <div className="my-auto w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Table QR Codes ({tables.length} Tables)
            </h2>
            <p className="mt-0.5 text-sm text-slate-500">
              Guests scan to open their table&apos;s menu directly — no staff or admin tabs shown.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setViewAll((v) => !v)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <Grid className="h-3.5 w-3.5" aria-hidden="true" />
              {viewAll ? 'Single Table' : 'All Tables Grid'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close QR modal"
              className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {viewAll ? (
          <div className="mt-5 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">
                Ready to print or save per table ({tables.length} configured)
              </span>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                Print Sheet
              </button>
            </div>
            <div className="grid max-h-[60vh] grid-cols-2 gap-3 overflow-y-auto pr-1 sm:grid-cols-3">
              {tables.map((t) => {
                const id = t.tableId ?? 1;
                const url = buildTableUrl(id);
                return (
                  <div
                    key={t.id}
                    className="flex flex-col items-center rounded-xl border border-slate-200 bg-slate-50 p-4 text-center"
                  >
                    <div className="rounded-lg border border-slate-100 bg-white p-2.5">
                      <QRCodeSVG value={url} size={112} level="M" fgColor="#0F172A" bgColor="#FFFFFF" />
                    </div>
                    <div className="mt-2.5 text-sm font-bold text-slate-900">Table {id}</div>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectTableForCustomer(id);
                        onClose();
                      }}
                      className="mt-2 text-xs font-semibold text-orange-600 hover:text-orange-700"
                    >
                      Preview Table {id} &rarr;
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <>
            <div className="mt-4 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
              {tables.map((t) => {
                const id = t.tableId ?? 1;
                const active = id === activeId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveId(id)}
                    className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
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

            <div className="mt-5 flex flex-col items-center rounded-xl border border-slate-200 bg-slate-50 p-6">
              <div className="rounded-xl border border-slate-100 bg-white p-4 shadow-xs">
                <QRCodeSVG value={qrUrl} size={184} level="M" fgColor="#0F172A" bgColor="#FFFFFF" />
              </div>
              <div className="mt-4 text-center">
                <div className="text-base font-bold text-slate-900">Table {activeId}</div>
                <div className="mt-1 font-mono text-xs text-slate-500 break-all">{qrUrl}</div>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                      Copied URL
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy QR Link
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSelectTableForCustomer(activeId);
                    onClose();
                  }}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-orange-600 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-700 transition-colors"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  Preview Table {activeId} Menu
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
