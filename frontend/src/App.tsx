import {useEffect, useState} from 'react';
import {QrCode} from 'lucide-react';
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

function parseInitialParams(): {role: RoleView; tableId: number} {
  if (typeof window === 'undefined') return {role: 'owner', tableId: 4};
  const params = new URLSearchParams(window.location.search);
  const tableParam = Number(params.get('table'));
  const hasValidTable = Number.isFinite(tableParam) && tableParam >= 1 && tableParam <= 20;
  const roleParam = params.get('role') as RoleView | null;

  let role: RoleView = 'owner';
  if (roleParam && ['customer', 'waiter', 'kds', 'owner'].includes(roleParam)) {
    role = roleParam;
  } else if (hasValidTable) {
    role = 'customer';
  }

  return {
    role,
    tableId: hasValidTable ? tableParam : 4,
  };
}

export default function App() {
  const initial = parseInitialParams();
  const [role, setRole] = useState<RoleView>(initial.role);
  const [tableId, setTableId] = useState<number>(initial.tableId);
  const [showQRModal, setShowQRModal] = useState(false);
  const [showFallbackModal, setShowFallbackModal] = useState(false);

  const {state, socketStatus, error, mutate} = useBlackboardSocket();
  const {isInstallable, isInstalled, isIOS} = usePWAInstall();
  const showInstallInHeader = !isInstalled && (isInstallable || isIOS);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    params.set('role', role);
    if (role === 'customer') {
      params.set('table', String(tableId));
    } else {
      params.delete('table');
    }
    const nextUrl = `${window.location.pathname}?${params.toString()}`;
    window.history.replaceState({}, '', nextUrl);
  }, [role, tableId]);

  const handleSelectTableForCustomer = (nextTableId: number) => {
    setTableId(nextTableId);
    setRole('customer');
  };

  const navItems: {id: RoleView; label: string}[] = [
    {id: 'customer', label: 'Customer QR'},
    {id: 'waiter', label: 'Waiter'},
    {id: 'kds', label: 'Kitchen KDS'},
    {id: 'owner', label: 'Owner Floor'},
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="no-print sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-4 py-3 sm:px-6">
          {/* Zone 1: Single-element wordmark */}
          <a
            href="/?role=owner"
            onClick={(e) => {
              e.preventDefault();
              setRole('owner');
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            SwarmDining
          </a>

          {/* Zone 2: 4 concise single-line role links */}
          <nav
            aria-label="Role Views"
            className="flex items-center gap-4 overflow-x-auto sm:gap-7"
          >
            {navItems.map((item) => {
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

          {/* Zone 3: Single primary action */}
          <div className="hidden sm:flex items-center shrink-0">
            {showInstallInHeader ? (
              <PWAInstallButton />
            ) : (
              <button
                type="button"
                onClick={() => setShowQRModal(true)}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                Table QR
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
            {role === 'owner' && (
              <OwnerView
                state={state}
                onMutate={mutate}
                onOpenQRModal={() => setShowQRModal(true)}
                onOpenFallbackTickets={() => setShowFallbackModal(true)}
              />
            )}
          </>
        )}
      </main>

      {state && showQRModal && (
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
