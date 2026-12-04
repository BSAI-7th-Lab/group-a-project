import React, {useEffect, useMemo, useState} from 'react';
import {
  CheckCircle2,
  ChefHat,
  CreditCard,
  Flame,
  MessageSquarePlus,
  Minus,
  Plus,
  QrCode,
  Receipt,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import {MENU_CATEGORIES, MENU_ITEMS} from '../data/menu.ts';
import {Button} from './ui/index.ts';
import type {MenuItem, RestaurantBlackboard} from '../types/swarm.ts';

const cartKey = (tableId: number) => `swarmdining_cart_t${tableId}`;

interface CustomerViewProps {
  state: RestaurantBlackboard;
  tableId: number;
  isAdminPreview?: boolean;
  onChangeTable: (tableId: number) => void;
  onOpenQRModal: () => void;
  onMutate: (url: string, method?: 'POST' | 'PUT', body?: unknown) => Promise<unknown>;
}

interface CartEntry {
  item: MenuItem;
  quantity: number;
  notes: string;
}

export const CustomerView: React.FC<CustomerViewProps> = ({
  state,
  tableId,
  isAdminPreview = false,
  onChangeTable,
  onOpenQRModal,
  onMutate,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [cart, setCart] = useState<Record<string, CartEntry>>(() => {
    try {
      return JSON.parse(localStorage.getItem(cartKey(tableId)) ?? '{}');
    } catch {
      return {};
    }
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Reload cart when switching table, persist on every change (survives refresh / flaky Wi-Fi)
  useEffect(() => {
    try {
      setCart(JSON.parse(localStorage.getItem(cartKey(tableId)) ?? '{}'));
    } catch {
      setCart({});
    }
  }, [tableId]);
  useEffect(() => {
    try {
      localStorage.setItem(cartKey(tableId), JSON.stringify(cart));
    } catch {
      /* ignore */
    }
  }, [cart, tableId]);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [mobilePanel, setMobilePanel] = useState<'menu' | 'orders'>('menu');
  const [confirmationMsg, setConfirmationMsg] = useState<string | null>(null);

  const currentTable = state.tables.find((t) => t.tableId === tableId) ?? state.tables[0];
  const tableTickets = useMemo(
    () => state.tickets.filter((tk) => tk.tableId === tableId && !tk.paid),
    [state.tickets, tableId],
  );

  const filteredMenu = useMemo(() => {
    if (selectedCategory === 'All') return MENU_ITEMS;
    return MENU_ITEMS.filter((item) => item.category === selectedCategory);
  }, [selectedCategory]);

  const cartEntries = Object.values(cart);
  const cartCount = cartEntries.reduce((s, e) => s + e.quantity, 0);
  const cartSubtotal = cartEntries.reduce((s, e) => s + e.item.price * e.quantity, 0);

  const activeBillSubtotal = tableTickets.reduce(
    (s, tk) => s + tk.items.reduce((isum, i) => isum + i.unitPrice * i.quantity, 0),
    0,
  );
  const activeBillTax = activeBillSubtotal * 0.08;
  const activeBillTotal = activeBillSubtotal + activeBillTax;
  const isBillRequested = tableTickets.some((tk) => tk.billRequested) || currentTable?.status === 'bill_requested';

  const updateCartQty = (item: MenuItem, delta: number) => {
    setCart((prev) => {
      const existing = prev[item.id];
      const nextQty = (existing?.quantity ?? 0) + delta;
      if (nextQty <= 0) {
        const copy = {...prev};
        delete copy[item.id];
        return copy;
      }
      return {
        ...prev,
        [item.id]: {
          item,
          quantity: nextQty,
          notes: existing?.notes ?? '',
        },
      };
    });
  };

  const saveItemNote = (itemId: string) => {
    setCart((prev) => {
      const existing = prev[itemId];
      if (!existing) return prev;
      return {
        ...prev,
        [itemId]: {...existing, notes: noteDraft.trim()},
      };
    });
    setEditingNoteId(null);
    setNoteDraft('');
  };

  const handleSubmitOrder = async (payNow = false) => {
    if (cartEntries.length === 0 || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    const result = await onMutate('/api/orders', 'POST', {
      tableId,
      payNow,
      items: cartEntries.map((e) => ({
        menuItemId: e.item.id,
        quantity: e.quantity,
        notes: e.notes,
      })),
    });
    setSubmitting(false);
    if (!result) {
      // Network/server failure: KEEP the cart so the customer can retry — never claim success
      setErrorMsg('Order NOT sent — connection problem. Your cart is saved; please tap send again.');
      return;
    }
    setCart({});
    setConfirmationMsg(
      payNow
        ? `Order sent to Kitchen KDS and paid for Table ${tableId}.`
        : `Order sent to Kitchen KDS for Table ${tableId}.`,
    );
    window.setTimeout(() => setConfirmationMsg(null), 5000);
  };

  const handleRequestBill = async () => {
    setErrorMsg(null);
    const result = await onMutate(`/api/tables/${tableId}/request-bill`, 'POST');
    if (!result) {
      setErrorMsg('Could not request the bill — connection problem. Please try again.');
      return;
    }
    setConfirmationMsg(`Bill requested for Table ${tableId} — a waiter has been dispatched.`);
    window.setTimeout(() => setConfirmationMsg(null), 5000);
  };

  const handlePayNow = async () => {
    setErrorMsg(null);
    const result = await onMutate(`/api/tables/${tableId}/pay`, 'POST');
    if (!result) {
      setErrorMsg('Payment was NOT processed — connection problem. Please try again.');
      return;
    }
    setConfirmationMsg(`Payment confirmed for Table ${tableId}. Thank you for dining!`);
    window.setTimeout(() => setConfirmationMsg(null), 5000);
  };

  const renderItemStatusLabel = (status: string, delayMin: number) => {
    if (status === 'plated') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-orange-700">
          <Flame className="h-3.5 w-3.5" aria-hidden="true" />
          Plated — On the way
        </span>
      );
    }
    if (status === 'cooking') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
          <ChefHat className="h-3.5 w-3.5" aria-hidden="true" />
          Cooking now
        </span>
      );
    }
    if (status === 'delayed') {
      return (
        <span className="text-xs font-semibold text-red-700">
          Delayed (+{delayMin}m)
        </span>
      );
    }
    if (status === 'delivered') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          Served
        </span>
      );
    }
    return <span className="text-xs font-medium text-slate-600">Queued</span>;
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 pb-24 lg:pb-8">
      {/* Table Context Header */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="text-xs font-medium text-slate-500">
            QR Table Session · Direct Kitchen Sync · No App Required
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Table {tableId} Menu &amp; Ordering
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600">
            <span className="capitalize">
              {(currentTable?.status ?? 'free').replace('_', ' ')}
            </span>
            {tableTickets.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums font-medium text-slate-900">
                  Open check ${activeBillTotal.toFixed(2)}
                </span>
              </>
            )}
          </div>
        </div>

        {isAdminPreview && (
          <div className="flex flex-wrap items-center gap-2.5">
            <label htmlFor="customer-table-select" className="text-xs font-medium text-slate-600">
              Preview Table
            </label>
            <select
              id="customer-table-select"
              value={tableId}
              onChange={(e) => onChangeTable(Number(e.target.value))}
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
            >
              {state.tables.map((t) => (
                <option key={t.id} value={t.tableId}>
                  Table {t.tableId}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onOpenQRModal}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              <QrCode className="h-4 w-4" aria-hidden="true" />
              Table QR
            </button>
          </div>
        )}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-900"
        >
          {errorMsg}
        </div>
      )}

      {confirmationMsg && (
        <div
          role="status"
          className="mt-4 flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900"
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
          <span>{confirmationMsg}</span>
        </div>
      )}

      {/* Mobile Tab Switcher (Menu vs Cart & Bill) */}
      <div className="mt-4 grid grid-cols-2 gap-1 rounded-lg bg-slate-200/70 p-1 lg:hidden">
        <button
          type="button"
          onClick={() => setMobilePanel('menu')}
          className={`min-h-[44px] rounded-md text-sm font-medium transition-colors ${
            mobilePanel === 'menu' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          Menu
        </button>
        <button
          type="button"
          onClick={() => setMobilePanel('orders')}
          className={`min-h-[44px] rounded-md text-sm font-medium transition-colors tabular-nums ${
            mobilePanel === 'orders' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          Cart ({cartCount}) &amp; Bill
        </button>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-12 items-start">
        {/* Left: Menu Catalog */}
        <div className={`lg:col-span-8 ${mobilePanel === 'orders' ? 'hidden lg:block' : ''}`}>
          {/* Category Filter Bar */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-2">
            {['All', ...MENU_CATEGORIES].map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`min-h-[40px] rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>

          {/* Menu Grid */}
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {filteredMenu.map((item) => {
              const inCart = cart[item.id];
              const qty = inCart?.quantity ?? 0;

              return (
                <article
                  key={item.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 transition-colors hover:border-slate-300"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <h2 className="text-base font-semibold text-slate-900">{item.name}</h2>
                      <span className="font-mono text-base font-semibold text-slate-900 tabular-nums shrink-0">
                        ${item.price.toFixed(2)}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                      <span>{item.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{item.prepMinutes} min prep</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{item.calories} kcal</span>
                      {item.dietary && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-700 font-medium">{item.dietary}</span>
                        </>
                      )}
                    </div>

                    <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
                      {item.description}
                    </p>

                    {inCart?.notes && (
                      <div className="mt-2.5 text-xs font-medium text-slate-700">
                        Kitchen note: &ldquo;{inCart.notes}&rdquo;
                      </div>
                    )}

                    {editingNoteId === item.id && (
                      <div className="mt-3 flex gap-2">
                        <input
                          type="text"
                          value={noteDraft}
                          onChange={(e) => setNoteDraft(e.target.value)}
                          placeholder="e.g. Medium rare, allergy note"
                          className="min-h-[40px] flex-1 rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => saveItemNote(item.id)}
                          className="min-h-[40px] rounded-lg bg-slate-900 px-3 text-xs font-medium text-white hover:bg-slate-800"
                        >
                          Save
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                    {qty > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNoteId(editingNoteId === item.id ? null : item.id);
                          setNoteDraft(inCart?.notes ?? '');
                        }}
                        className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                      >
                        <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                        {inCart?.notes ? 'Edit Note' : 'Add Note'}
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400 capitalize">{item.station} station</span>
                    )}

                    {qty === 0 ? (
                      <button
                        type="button"
                        onClick={() => updateCartQty(item, 1)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-medium text-white hover:bg-slate-800 active:scale-[0.98] transition-all"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        Add
                      </button>
                    ) : (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => updateCartQty(item, -1)}
                          aria-label={`Remove one ${item.name}`}
                          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-100"
                        >
                          <Minus className="h-4 w-4" />
                        </button>
                        <span className="w-8 text-center font-mono text-sm font-semibold text-slate-900 tabular-nums">
                          {qty}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateCartQty(item, 1)}
                          aria-label={`Add one ${item.name}`}
                          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-slate-900 text-white hover:bg-slate-800"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>

        {/* Right: Cart & Live Order / Bill Status */}
        <aside
          className={`lg:col-span-4 space-y-6 ${mobilePanel === 'menu' ? 'hidden lg:block' : ''}`}
        >
          {/* Active Cart */}
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <ShoppingBag className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <h2 className="text-base font-semibold text-slate-900">Your Order Cart</h2>
              </div>
              <span className="font-mono text-xs font-medium text-slate-500 tabular-nums">
                {cartCount} item{cartCount === 1 ? '' : 's'}
              </span>
            </div>

            {cartEntries.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                Select dishes from the menu to send directly to the kitchen swarm.
              </p>
            ) : (
              <>
                <div className="divide-y divide-slate-100">
                  {cartEntries.map(({item, quantity, notes}) => (
                    <div key={item.id} className="flex items-start justify-between gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-slate-900">{item.name}</div>
                        {notes && (
                          <div className="mt-0.5 text-xs text-slate-500">Note: {notes}</div>
                        )}
                        <div className="mt-1 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => updateCartQty(item, -1)}
                            aria-label={`Decrease ${item.name}`}
                            className="flex h-8 w-8 items-center justify-center rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="font-mono text-xs font-semibold tabular-nums">
                            {quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateCartQty(item, 1)}
                            aria-label={`Increase ${item.name}`}
                            className="flex h-8 w-8 items-center justify-center rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => updateCartQty(item, -quantity)}
                            aria-label={`Delete ${item.name}`}
                            className="ml-1 flex h-8 w-8 items-center justify-center rounded text-slate-400 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        ${(item.price * quantity).toFixed(2)}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-3 border-t border-slate-200 pt-3">
                  <div className="flex items-center justify-between text-sm font-semibold text-slate-900">
                    <span>Cart Subtotal</span>
                    <span className="font-mono tabular-nums">${cartSubtotal.toFixed(2)}</span>
                  </div>

                  <div className="mt-4 grid grid-cols-1 gap-2">
                    <Button
                      variant="accent"
                      className="min-h-[48px] w-full text-sm"
                      disabled={submitting}
                      onClick={() => handleSubmitOrder(false)}
                    >
                      {submitting ? 'Sending...' : `Send Order to Kitchen · $${cartSubtotal.toFixed(2)}`}
                    </Button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleSubmitOrder(true)}
                      className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 transition-colors"
                    >
                      <CreditCard className="h-4 w-4" aria-hidden="true" />
                      Order &amp; Pay Now
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>

          {/* Submitted Orders & Bill Request */}
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Receipt className="h-4 w-4 text-slate-700" aria-hidden="true" />
                <h2 className="text-base font-semibold text-slate-900">
                  Table {tableId} Order &amp; Bill
                </h2>
              </div>
              {isBillRequested && (
                <span className="text-xs font-semibold text-amber-700">Bill Requested</span>
              )}
            </div>

            {tableTickets.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                No active tickets for Table {tableId}.
              </p>
            ) : (
              <>
                <div className="divide-y divide-slate-100">
                  {tableTickets.flatMap((tk) => tk.items).map((item) => (
                    <div key={item.id} className="flex items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900">
                          {item.quantity}× {item.name}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2">
                          {renderItemStatusLabel(item.status, item.delayMinutes)}
                        </div>
                      </div>
                      <div className="font-mono text-sm text-slate-700 tabular-nums shrink-0">
                        ${(item.unitPrice * item.quantity).toFixed(2)}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-3 space-y-1.5 border-t border-slate-200 pt-3 text-sm">
                  <div className="flex justify-between text-slate-600">
                    <span>Subtotal</span>
                    <span className="font-mono tabular-nums">${activeBillSubtotal.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Tax (8%)</span>
                    <span className="font-mono tabular-nums">${activeBillTax.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between pt-1 text-base font-semibold text-slate-900">
                    <span>Total Due</span>
                    <span className="font-mono tabular-nums">${activeBillTotal.toFixed(2)}</span>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isBillRequested}
                    onClick={handleRequestBill}
                    className="flex min-h-[44px] items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {isBillRequested ? 'Waiter Notified' : 'Request Bill'}
                  </button>
                  <button
                    type="button"
                    onClick={handlePayNow}
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                    Pay ${activeBillTotal.toFixed(2)}
                  </button>
                </div>
              </>
            )}
          </section>
        </aside>
      </div>

      {/* Mobile Compact Bottom Bar (<= 15% viewport height) */}
      {(cartCount > 0 || tableTickets.length > 0) && mobilePanel === 'menu' && (
        <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 bg-white/95 px-4 py-2.5 backdrop-blur-md lg:hidden">
          <div className="mx-auto flex max-w-md items-center justify-between gap-3">
            <div className="text-xs">
              <div className="font-semibold text-slate-900 tabular-nums">
                {cartCount > 0 ? `${cartCount} in cart · $${cartSubtotal.toFixed(2)}` : `Check $${activeBillTotal.toFixed(2)}`}
              </div>
              <div className="text-slate-500">Table {tableId}</div>
            </div>
            <button
              type="button"
              onClick={() => setMobilePanel('orders')}
              className="min-h-[44px] rounded-lg bg-orange-600 px-4 text-xs font-semibold text-white hover:bg-orange-700 whitespace-nowrap"
            >
              {cartCount > 0 ? 'Review & Send' : 'View Order & Bill'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
