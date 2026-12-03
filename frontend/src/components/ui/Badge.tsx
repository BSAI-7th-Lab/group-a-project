import React from 'react';

type Tone = 'hot' | 'bill' | 'neutral' | 'ok' | 'warn';

const TONES: Record<Tone, string> = {
  hot: 'bg-orange-600 text-white',
  bill: 'bg-amber-600 text-white',
  neutral: 'bg-slate-200 text-slate-800',
  ok: 'bg-emerald-100 text-emerald-900',
  warn: 'bg-red-100 text-red-800',
};

export const Badge: React.FC<{tone?: Tone; children: React.ReactNode}> = ({
  tone = 'neutral',
  children,
}) => (
  <span
    className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-xs font-bold tracking-wide ${TONES[tone]}`}
  >
    {children}
  </span>
);
