import {useEffect, useState} from 'react';
import {Lock, LogOut, QrCode, ShieldCheck} from 'lucide-react';
import {AdminAccessGate} from './components/AdminAccessGate.tsx';
import {CustomerView} from './components/CustomerView.tsx';
import {FallbackTicketModal} from './components/FallbackTicketModal.tsx';
import {KdsView} from './components/KdsView.tsx';
import {OfflineIndicator} from './components/OfflineIndicator.tsx';
import {OwnerView} from './components/OwnerView.tsx';
import {PWAInstallButton} from './components/PWAInstallButton.tsx';
import {TableQRModal} from './components/TableQRModal.tsx';
import {WaiterView} from './components/WaiterView.tsx';
import {useBlackboardSocket} from './hooks/useBlackboardSocket.ts';
import {usePWAInstall} from './hooks/usePWAInstall.ts';
import type {RoleView} from './types/swarm.ts';

const ADMIN_SESSION_KEY = 'swarmdining_admin_unlocked';

function parseInitialParams(): {role: RoleView; tableId: number} {
  if (typeof window === 'undefined') return {role: 'customer', tableId: 1};
  const params = new URLSearchParams(window.location.search);
  const tableParam = Number(params.get('table'));
  const hasValidTable = Number.isFinite(tableParam) && tableParam >= 1 && tableParam <= 100;
  const roleParam = params.get('role') as RoleView | null;

  let role: RoleView = 'customer';
  if (hasValidTable && !roleParam) {
    role = 'customer';
  } else if (roleParam && ['customer', 'waiter', 'kds', 'owner'].includes(roleParam)) {
    role = roleParam;
  }

  return {
    role,
    tableId: hasValidTable ? tableParam : 1,
  };
}

export default function App() {
  const initial = parseInitialParams();
  const [role, setRole] = useState<RoleView>(initial.role);
  const [tableId, setTableId] = useState<number>(initial.tableId);
  const [isAdminUnlocked, setIsAdminUnlocked] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(ADMIN_SESSION_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [showAccessModal, setShowAccessModal] = useState(false);
  const [showQRModal, setShowQRModal] = useState(false);
  const [showFallbackModal, setShowFallbackModal] = useState(false);

  const {state, socketStatus, error, mutate} = useBlackboardSocket();
  const {isInstallable, isInstalled, isIOS} = usePWAInstall();
  const showInstallInHeader = !isInstalled && (isInstallable || isIOS);

  // Keep selected tableId valid if owner lowers total table count
  useEffect(() => {
    if (!state || state.tables.length === 0) return;
    const exists = state.tables.some((t) => t.tableId === tableId);
    if (!exists) {
      const firstId = state.tables[0]?.tableId ?? 1;
      setTableId(firstId);
    }
  }, [state, tableId]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (role === 'customer') {
      params.delete('role');
      params.set('table', String(tableId));
    } else {
      params.set('role', role);
      params.delete('table');
    }
    const qs = params.toString();
    const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.replaceState({}, '', nextUrl);
  }, [role, tableId]);

  const unlockAdmin = () => {
    setIsAdminUnlocked(true);
    try {
      sessionStorage.setItem(ADMIN_SESSION_KEY, '1');
    } catch {
      /* ignore */
    }
  };

  const lockAdmin = () => {
    setIsAdminUnlocked(false);
    try {
      sessionStorage.removeItem(ADMIN_SESSION_KEY);
    } catch {
      /* ignore */
    }
    if (role === 'owner') {
      setRole('customer');
    }
  };

  const handleSelectTableForCustomer = (nextTableId: number) => {
    setTableId(nextTableId);
    setRole('customer');
  };

  const isCustomerMode = role === 'customer' && !isAdminUnlocked;

  const staffNavItems: {id: RoleView; label: string}[] = isAdminUnlocked
    ? [
        {id: 'owner', label: 'Owner Admin'},
        {id: 'kds', label: 'Kitchen'},
        {id: 'waiter', label: 'Waiter'},
        {id: 'customer', label: `Table ${tableId} Preview`},
      ]
    : [
        {id: 'waiter', label: 'Waiter'},
        {id: 'kds', label: 'Kitchen'},
      ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="no-print sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          {/* Brand + Context */}
          <div className="flex items-center gap-3">
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
              SwarmDining
            </span>
            {isCustomerMode && (
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                Table {tableId}
              </span>
            )}
            {isAdminUnlocked && (
              <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Admin
              </span>
            )}
          </div>

          {/* Center Navigation: Hidden in pure Customer QR mode so guests never see staff/owner tabs */}
          {!isCustomerMode && (
            <nav
              aria-label="Staff & Admin Views"
              className="flex items-center gap-4 overflow-x-auto sm:gap-6"
            >
              {staffNavItems.map((item) => {
                const active = role === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setRole(item.id)}
                    className={`min-h-[40px] border-b-2 py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'border-orange-600 text-slate-900'
                        : 'border-transparent text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>
          )}

          {/* Right Actions */}
          <div className="flex items-center gap-2 shrink-0">
            {showInstallInHeader && <PWAInstallButton />}

            {isAdminUnlocked ? (
              <>
                <button
                  type="button"
                  onClick={() => setShowQRModal(true)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                  Table QRs
                </button>
                <button
                  type="button"
                  onClick={lockAdmin}
                  title="Lock Admin Mode"
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  Lock Admin
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setShowAccessModal(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-slate-300 hover:text-slate-900 transition-colors whitespace-nowrap"
              >
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                {isCustomerMode ? 'Staff / Admin' : 'Owner Admin'}
              </button>
            )}
          </div>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="no-print border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-xs font-medium text-amber-950"
        >
          {error}
        </div>
      )}

      <main>
        {!state ? (
          <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6">
            <div className="space-y-4">
              <div className="h-8 w-64 animate-pulse rounded-lg bg-slate-200" />
              <div className="h-96 w-full animate-pulse rounded-xl bg-slate-200" />
            </div>
          </div>
        ) : (
          <>
            {role === 'customer' && (
              <CustomerView
                state={state}
                tableId={tableId}
                isAdminPreview={isAdminUnlocked}
                onChangeTable={setTableId}
                onOpenQRModal={() => setShowQRModal(true)}
                onMutate={mutate}
              />
            )}
            {role === 'waiter' && (
              <WaiterView
                state={state}
                onMutate={mutate}
                onOpenFallbackTickets={() => setShowFallbackModal(true)}
              />
            )}
            {role === 'kds' && (
              <KdsView
                state={state}
                onMutate={mutate}
                onOpenFallbackTickets={() => setShowFallbackModal(true)}
              />
            )}
            {role === 'owner' &&
              (isAdminUnlocked ? (
                <OwnerView
                  state={state}
                  onMutate={mutate}
                  onOpenQRModal={(tId) => {
                    if (typeof tId === 'number') setTableId(tId);
                    setShowQRModal(true);
                  }}
                  onOpenFallbackTickets={() => setShowFallbackModal(true)}
                />
              ) : (
                <AdminAccessGate
                  mode="page"
                  isAdminUnlocked={isAdminUnlocked}
                  onUnlockAdmin={unlockAdmin}
                  onSelectRole={setRole}
                />
              ))}
          </>
        )}
      </main>

      {showAccessModal && (
        <AdminAccessGate
          mode="modal"
          isAdminUnlocked={isAdminUnlocked}
          onUnlockAdmin={unlockAdmin}
          onSelectRole={setRole}
          onClose={() => setShowAccessModal(false)}
        />
      )}

      {state && showQRModal && isAdminUnlocked && (
        <TableQRModal
          tables={state.tables}
          selectedTableId={tableId}
          onSelectTableForCustomer={handleSelectTableForCustomer}
          onClose={() => setShowQRModal(false)}
        />
      )}

      {state && showFallbackModal && (
        <FallbackTicketModal
          state={state}
          onClose={() => setShowFallbackModal(false)}
        />
      )}

      <OfflineIndicator
        socketStatus={socketStatus}
        onOpenFallbackTickets={() => setShowFallbackModal(true)}
      />
    </div>
  );
}
