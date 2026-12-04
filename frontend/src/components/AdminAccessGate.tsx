import React, {useState} from 'react';
import {ChefHat, Lock, ShieldCheck, UserCheck, UtensilsCrossed, X} from 'lucide-react';
import {ADMIN_PIN} from '../config.ts';
import type {RoleView} from '../types/swarm.ts';

interface AdminGateProps {
  mode: 'modal' | 'page';
  isAdminUnlocked: boolean;
  onUnlockAdmin: () => void;
  onSelectRole: (role: RoleView) => void;
  onClose?: () => void;
}

export const AdminAccessGate: React.FC<AdminGateProps> = ({
  mode,
  isAdminUnlocked,
  onUnlockAdmin,
  onSelectRole,
  onClose,
}) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pin.trim() === ADMIN_PIN) {
      setError(null);
      setPin('');
      onUnlockAdmin();
      onSelectRole('owner');
      onClose?.();
    } else {
      setError('Incorrect Admin PIN. Try again.');
    }
  };

  const card = (
    <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
      <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white">
            <Lock className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">Owner &amp; Staff Access</h2>
            <p className="text-xs text-slate-500">
              Admin PIN required for Owner Floor &amp; Table Setup
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close access dialog"
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {isAdminUnlocked ? (
        <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-medium text-emerald-900 flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            Admin mode unlocked
          </span>
          <button
            type="button"
            onClick={() => {
              onSelectRole('owner');
              onClose?.();
            }}
            className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            Open Owner Floor
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label htmlFor="admin-pin-input" className="block text-xs font-semibold text-slate-700">
              Owner / Admin PIN
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="admin-pin-input"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                value={pin}
                onChange={(e) => {
                  setPin(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Enter PIN (default: 1234)"
                className="min-h-[42px] flex-1 rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
              <button
                type="submit"
                className="min-h-[42px] rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
              >
                Unlock Admin
              </button>
            </div>
            {error && (
              <p role="alert" className="mt-1.5 text-xs font-medium text-red-600">
                {error}
              </p>
            )}
          </div>
        </form>
      )}

      <div className="mt-5 border-t border-slate-100 pt-4">
        <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
          Staff &amp; Guest Screens
        </div>
        <div className="mt-2.5 grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => {
              onSelectRole('waiter');
              onClose?.();
            }}
            className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            <UserCheck className="h-4 w-4 text-slate-700" aria-hidden="true" />
            Waiter
          </button>
          <button
            type="button"
            onClick={() => {
              onSelectRole('kds');
              onClose?.();
            }}
            className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            <ChefHat className="h-4 w-4 text-slate-700" aria-hidden="true" />
            Kitchen
          </button>
          <button
            type="button"
            onClick={() => {
              onSelectRole('customer');
              onClose?.();
            }}
            className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            <UtensilsCrossed className="h-4 w-4 text-slate-700" aria-hidden="true" />
            Table Menu
          </button>
        </div>
      </div>
    </div>
  );

  if (mode === 'modal') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
        {card}
      </div>
    );
  }

  return (
    <div className="mx-auto flex min-h-[calc(100vh-80px)] max-w-7xl items-center justify-center px-4 py-12">
      {card}
    </div>
  );
};
