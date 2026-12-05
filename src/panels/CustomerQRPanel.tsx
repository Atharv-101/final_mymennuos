import {
  ArrowLeft,
  Bell,
  CheckCircle2,
  ChefHat,
  Clock,
  Lock,
  Minus,
  Plus,
  Receipt,
  Search,
  ShoppingBag,
  Utensils,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PoweredByFooter } from '../components/PoweredByFooter.tsx';
import { formatINR, t } from '../i18n/translations.ts';
import { apiFetch } from '../lib/api.ts';
import { getSocket } from '../lib/socket.ts';
import type {
  CartLine,
  Category,
  KotTicket,
  LangCode,
  MenuAddon,
  MenuItem,
  MenuVariant,
  OrderItem,
  ServiceRequest,
} from '../types/index.ts';

interface Props {
  tableCode: string;
  sessionToken?: string;
  lang: LangCode;
  onLangChange: (lang: LangCode) => void;
  onExit: () => void;
}

interface QrTableData {
  table: {
    id: string;
    code: string;
    name: string;
    floor_zone: string;
    status: string;
    captain_name: string | null;
    restaurant_name: string;
    restaurant_address: string;
    branch_name: string;
    gst_rate: number;
    service_charge_rate: number;
    session_active: boolean;
    session_token: string | null;
  };
  categories: Category[];
  items: MenuItem[];
  activeOrder: { id: string; order_number: string } | null;
  orderItems: OrderItem[];
  kots: KotTicket[];
  pendingRequests: ServiceRequest[];
}

export function CustomerQRPanel({ tableCode, sessionToken, lang, onLangChange, onExit }: Props) {
  const [data, setData] = useState<QrTableData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedCat, setSelectedCat] = useState<string>('all');
  const [vegOnly, setVegOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customizing, setCustomizing] = useState<MenuItem | null>(null);
  const [selVariant, setSelVariant] = useState<MenuVariant | null>(null);
  const [selAddons, setSelAddons] = useState<MenuAddon[]>([]);
  const [instructions, setInstructions] = useState('');
  const [qty, setQty] = useState(1);
  const [showCart, setShowCart] = useState(false);
  const [showLiveBill, setShowLiveBill] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState('');

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  };

  const fetchTableData = useCallback(async () => {
    try {
      const qs = sessionToken ? `?session=${encodeURIComponent(sessionToken)}` : '';
      const res = await apiFetch<QrTableData>(`/api/qr/table/${encodeURIComponent(tableCode)}${qs}`);
      setData(res);
      setError('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load menu');
    } finally {
      setLoading(false);
    }
  }, [tableCode, sessionToken]);

  useEffect(() => {
    fetchTableData();
    const socket = getSocket();
    socket.emit('join:table', tableCode);
    const onUpdate = () => fetchTableData();
    socket.on('table:updated', onUpdate);
    return () => {
      socket.off('table:updated', onUpdate);
    };
  }, [fetchTableData, tableCode]);

  const getLocalizedName = (item: { name: string; name_hi?: string; name_mr?: string }) => {
    if (lang === 'hi' && item.name_hi) return item.name_hi;
    if (lang === 'mr' && item.name_mr) return item.name_mr;
    return item.name;
  };

  const filteredItems = useMemo(() => {
    if (!data) return [];
    return data.items.filter((it) => {
      if (selectedCat !== 'all' && it.category_id !== selectedCat) return false;
      if (vegOnly && !it.is_veg) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          it.name.toLowerCase().includes(q) ||
          it.description.toLowerCase().includes(q) ||
          it.name_hi.toLowerCase().includes(q) ||
          it.name_mr.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [data, selectedCat, vegOnly, search]);

  const openCustomize = (item: MenuItem) => {
    const variants: MenuVariant[] = JSON.parse(item.variants_json || '[]');
    setCustomizing(item);
    setSelVariant(variants[0] || null);
    setSelAddons([]);
    setInstructions('');
    setQty(1);
  };

  const addToCart = () => {
    if (!customizing) return;
    setCart((prev) => [
      ...prev,
      {
        menuItem: customizing,
        quantity: qty,
        variantName: selVariant?.name || '',
        variantDelta: selVariant?.priceDelta || 0,
        addons: selAddons,
        instructions: instructions.trim(),
      },
    ]);
    showToast(`Added ${qty}× ${customizing.name} to cart`);
    setCustomizing(null);
  };

  const cartTotal = useMemo(
    () =>
      cart.reduce(
        (sum, line) =>
          sum +
          line.quantity *
            (line.menuItem.price + line.variantDelta + line.addons.reduce((a, b) => a + b.price, 0)),
        0
      ),
    [cart]
  );

  const runningBill = useMemo(() => {
    if (!data) return { subtotal: 0, gst: 0, total: 0 };
    const subtotal = data.orderItems
      .filter((i) => i.status !== 'cancelled')
      .reduce((s, i) => s + i.quantity * (i.unit_price + (i.addons_total || 0)), 0);
    const gst = (subtotal * (data.table.gst_rate || 5)) / 100;
    return { subtotal, gst, total: Math.round(subtotal + gst) };
  }, [data]);

  const placeOrder = async () => {
    if (!data || cart.length === 0) return;
    setSubmitting(true);
    try {
      const res = await apiFetch<{ orderNumber: string; kots: { kotNumber: string }[] }>('/api/qr/order', {
        method: 'POST',
        body: JSON.stringify({
          tableCode: data.table.code,
          sessionToken: data.table.session_token || sessionToken || '',
          customerName: customerName.trim() || `${data.table.name} Guest`,
          idempotencyKey: `qr-${data.table.code}-${Date.now()}`,
          items: cart.map((c) => ({
            menuItemId: c.menuItem.id,
            quantity: c.quantity,
            variantName: c.variantName,
            addons: c.addons,
            instructions: c.instructions,
          })),
        }),
      });
      setCart([]);
      setShowCart(false);
      setShowLiveBill(true);
      showToast(`Order ${res.orderNumber} sent to Kitchen (${res.kots.map((k) => k.kotNumber).join(', ')})`);
      await fetchTableData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Order failed');
    } finally {
      setSubmitting(false);
    }
  };

  const sendServiceRequest = async (requestType: 'call_captain' | 'request_bill') => {
    if (!data) return;
    try {
      await apiFetch('/api/qr/service-request', {
        method: 'POST',
        body: JSON.stringify({
          tableCode: data.table.code,
          sessionToken: data.table.session_token || sessionToken || '',
          requestType,
        }),
      });
      showToast(
        requestType === 'request_bill'
          ? 'Bill request sent to Cashier & Captain.'
          : 'Captain has been alerted and is on the way.'
      );
      await fetchTableData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Request failed');
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950">
        <p className="text-sm text-slate-500">Loading digital menu...</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-50 p-6 dark:bg-slate-950">
        <p className="text-sm font-medium text-rose-600">{error || 'Table menu unavailable'}</p>
        <button onClick={onExit} className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white">
          Return to Portal
        </button>
      </div>
    );
  }

  const activeSession = data.table.session_active;

  return (
    <div className="min-h-screen bg-slate-50 pb-28 dark:bg-slate-950">
      {/* Compact Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={onExit}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Back"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <div className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                {data.table.restaurant_name}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {data.table.name} ({data.table.code}) · {data.table.floor_zone}
                {data.table.captain_name ? ` · Capt. ${data.table.captain_name}` : ''}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center rounded-lg border border-slate-200 p-0.5 text-xs dark:border-slate-700">
              {(['en', 'hi', 'mr'] as LangCode[]).map((code) => (
                <button
                  key={code}
                  onClick={() => onLangChange(code)}
                  className={`rounded-md px-2 py-1 font-medium uppercase ${
                    lang === code
                      ? 'bg-slate-900 text-white dark:bg-emerald-600'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {code}
                </button>
              ))}
            </div>
            <button
              onClick={() => setShowLiveBill(true)}
              className="flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Receipt className="h-3.5 w-3.5" />
              <span className="font-mono tabular-nums">{formatINR(runningBill.total)}</span>
            </button>
          </div>
        </div>
      </header>

      {toast && (
        <div className="fixed top-16 right-4 z-50 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg dark:bg-emerald-600">
          {toast}
        </div>
      )}

      <main className="mx-auto max-w-6xl px-4 py-6">
        {/* Session Status Banner */}
        {!activeSession ? (
          <div className="mb-6 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">Table Session Inactive — Browse Only</p>
              <p className="mt-0.5 text-xs opacity-90">
                To prevent unauthorized orders from empty tables, ordering is locked until your captain activates {data.table.name} in the Captain or Cashier Panel.
              </p>
            </div>
          </div>
        ) : (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-xs text-slate-600 dark:text-slate-300">
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">Active Dining Session</span> ·{' '}
              {data.table.name} · Orders placed here print straight to the kitchen.
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => sendServiceRequest('call_captain')}
                className="flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Bell className="h-3.5 w-3.5" />
                {t(lang, 'callCaptain')}
              </button>
              <button
                onClick={() => sendServiceRequest('request_bill')}
                className="flex min-h-[40px] items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 whitespace-nowrap"
              >
                <Receipt className="h-3.5 w-3.5" />
                {t(lang, 'requestBill')}
              </button>
            </div>
          </div>
        )}

        {/* Search & Filter Controls */}
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search dishes, biryani, dosa, coffee..."
              className="w-full min-h-[44px] rounded-lg border border-slate-200 bg-white pl-9 pr-4 text-sm outline-none focus:border-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-white dark:focus:border-emerald-500"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setVegOnly((v) => !v)}
              className={`flex min-h-[44px] items-center gap-2 rounded-lg border px-3.5 text-xs font-medium transition whitespace-nowrap ${
                vegOnly
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              <span className="inline-block h-2.5 w-2.5 rounded-xs border border-emerald-600 bg-emerald-600" />
              {t(lang, 'vegOnly')}
            </button>
          </div>
        </div>

        {/* Category Segmented Bar */}
        <div className="mb-6 flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            onClick={() => setSelectedCat('all')}
            className={`min-h-[40px] rounded-lg px-3.5 text-xs font-medium transition whitespace-nowrap shrink-0 ${
              selectedCat === 'all'
                ? 'bg-slate-900 text-white dark:bg-emerald-600'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            {t(lang, 'allItems')}
          </button>
          {data.categories.map((cat) => (
            <button
              key={cat.id}
              onClick={() => setSelectedCat(cat.id)}
              className={`min-h-[40px] rounded-lg px-3.5 text-xs font-medium transition whitespace-nowrap shrink-0 ${
                selectedCat === cat.id
                  ? 'bg-slate-900 text-white dark:bg-emerald-600'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              {getLocalizedName(cat)}
            </button>
          ))}
        </div>

        {/* Menu Grid */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredItems.map((item) => {
            const unavailable = !item.is_available;
            return (
              <article
                key={item.id}
                className={`flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 ${
                  unavailable ? 'opacity-60' : ''
                }`}
              >
                {item.image_url ? (
                  <div className="aspect-[4/3] w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
                    <img
                      src={item.image_url}
                      alt={item.name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  </div>
                ) : (
                  <div className="flex h-28 items-center justify-between bg-slate-100/80 px-5 dark:bg-slate-800/50">
                    <Utensils className="h-6 w-6 text-slate-400" />
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {item.department}
                    </span>
                  </div>
                )}

                <div className="flex flex-1 flex-col p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span
                        className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-xs border ${
                          item.is_veg ? 'border-emerald-600' : 'border-rose-600'
                        }`}
                        title={item.is_veg ? 'Vegetarian' : 'Non-Vegetarian'}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${item.is_veg ? 'bg-emerald-600' : 'bg-rose-600'}`} />
                      </span>
                      <span>{item.is_veg ? 'Veg' : 'Non-Veg'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.prep_time_mins} min</span>
                    </div>
                    <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                      {formatINR(item.price)}
                    </span>
                  </div>

                  <h3 className="mt-1.5 font-display text-base font-semibold text-slate-900 dark:text-white">
                    {getLocalizedName(item)}
                  </h3>
                  <p className="mt-1 flex-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400 line-clamp-2">
                    {item.description}
                  </p>

                  <div className="mt-4 flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {unavailable ? 'Currently Sold Out' : item.department}
                    </span>
                    <button
                      disabled={!activeSession || unavailable}
                      onClick={() => openCustomize(item)}
                      className="min-h-[40px] rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                    >
                      + {t(lang, 'addToCart')}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </main>

      {/* Sticky Bottom Cart Bar */}
      {cart.length > 0 && (
        <div className="fixed bottom-4 left-4 right-4 z-40 mx-auto max-w-2xl">
          <button
            onClick={() => setShowCart(true)}
            className="flex w-full min-h-[52px] items-center justify-between rounded-xl bg-slate-900 px-5 py-3 text-white shadow-xl transition hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
          >
            <div className="flex items-center gap-2.5 text-sm font-semibold">
              <ShoppingBag className="h-4 w-4" />
              <span>{cart.reduce((s, c) => s + c.quantity, 0)} items in cart</span>
            </div>
            <div className="flex items-center gap-2 font-mono text-sm font-bold tabular-nums">
              <span>{formatINR(cartTotal)}</span>
              <span>→ Review & Order</span>
            </div>
          </button>
        </div>
      )}

      {/* Customize Dish Modal */}
      {customizing && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 sm:items-center sm:p-4">
          <div className="w-full max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  {getLocalizedName(customizing)}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Base {formatINR(customizing.price)} · {customizing.department}
                </p>
              </div>
              <button onClick={() => setCustomizing(null)} className="p-2 text-slate-400 hover:text-slate-900 dark:hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            {(() => {
              const variants: MenuVariant[] = JSON.parse(customizing.variants_json || '[]');
              const addons: MenuAddon[] = JSON.parse(customizing.addons_json || '[]');
              return (
                <div className="mt-4 space-y-4">
                  {variants.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Choose Portion / Variant</p>
                      <div className="mt-2 space-y-1.5">
                        {variants.map((v) => (
                          <label
                            key={v.name}
                            className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 px-3 py-2.5 text-xs dark:border-slate-700"
                          >
                            <span className="flex items-center gap-2 text-slate-800 dark:text-slate-200">
                              <input
                                type="radio"
                                name="variant"
                                checked={selVariant?.name === v.name}
                                onChange={() => setSelVariant(v)}
                              />
                              {v.name}
                            </span>
                            <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                              {v.priceDelta >= 0 ? `+${formatINR(v.priceDelta)}` : formatINR(v.priceDelta)}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {addons.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Optional Add-ons</p>
                      <div className="mt-2 space-y-1.5">
                        {addons.map((a) => {
                          const checked = selAddons.some((x) => x.name === a.name);
                          return (
                            <label
                              key={a.name}
                              className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 px-3 py-2.5 text-xs dark:border-slate-700"
                            >
                              <span className="flex items-center gap-2 text-slate-800 dark:text-slate-200">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setSelAddons((prev) =>
                                      checked ? prev.filter((x) => x.name !== a.name) : [...prev, a]
                                    )
                                  }
                                />
                                {a.name}
                              </span>
                              <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                                +{formatINR(a.price)}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Special Cooking Instructions
                    </label>
                    <input
                      type="text"
                      value={instructions}
                      onChange={(e) => setInstructions(e.target.value)}
                      placeholder="e.g. Less spicy, Jain prep, extra lemon..."
                      className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setQty((q) => Math.max(1, q - 1))}
                        className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="w-8 text-center font-mono text-sm font-bold tabular-nums">{qty}</span>
                      <button
                        onClick={() => setQty((q) => q + 1)}
                        className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <button
                      onClick={addToCart}
                      className="min-h-[44px] rounded-lg bg-slate-900 px-5 text-xs font-semibold text-white dark:bg-emerald-600"
                    >
                      Add ·{' '}
                      {formatINR(
                        qty *
                          (customizing.price +
                            (selVariant?.priceDelta || 0) +
                            selAddons.reduce((s, a) => s + a.price, 0))
                      )}
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Cart Checkout Modal */}
      {showCart && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 sm:items-center sm:p-4">
          <div className="w-full max-w-lg rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Confirm Order · {data.table.name}
              </h3>
              <button onClick={() => setShowCart(false)} className="p-2 text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {cart.map((line, idx) => (
                <div key={idx} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-white">
                      {line.quantity}× {line.menuItem.name}
                    </div>
                    <div className="text-xs text-slate-500">
                      {[line.variantName, ...line.addons.map((a) => a.name), line.instructions].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-xs font-semibold tabular-nums">
                      {formatINR(
                        line.quantity *
                          (line.menuItem.price + line.variantDelta + line.addons.reduce((s, a) => s + a.price, 0))
                      )}
                    </span>
                    <button
                      onClick={() => setCart((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-xs text-rose-600 hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Your Name (Optional)</label>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Guest name for this table"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            <div className="mt-5 flex items-center justify-between border-t border-slate-200 pt-4 dark:border-slate-800">
              <div>
                <div className="text-xs text-slate-500">Order Subtotal (excl. GST)</div>
                <div className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                  {formatINR(cartTotal)}
                </div>
              </div>
              <button
                disabled={submitting}
                onClick={placeOrder}
                className="min-h-[46px] rounded-lg bg-slate-900 px-6 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-emerald-600 dark:hover:bg-emerald-500"
              >
                {submitting ? 'Sending to Kitchen...' : t(lang, 'placeOrder')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Live Order Status & Running Bill Modal */}
      {showLiveBill && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 sm:items-center sm:p-4">
          <div className="w-full max-w-lg rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  {t(lang, 'runningBill')} · {data.table.name}
                </h3>
                <p className="text-xs text-slate-500">
                  {data.activeOrder ? `Order ${data.activeOrder.order_number}` : 'No items ordered yet'}
                </p>
              </div>
              <button onClick={() => setShowLiveBill(false)} className="p-2 text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>

            {data.orderItems.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">Your dining session has no active dishes yet.</p>
            ) : (
              <div className="mt-3 space-y-4">
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.orderItems.map((oi) => (
                    <div key={oi.id} className="flex items-center justify-between py-2.5 text-sm">
                      <div>
                        <div className={`font-medium ${oi.status === 'cancelled' ? 'line-through text-slate-400' : 'text-slate-900 dark:text-white'}`}>
                          {oi.quantity}× {oi.item_name}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                          {oi.status === 'ready' || oi.status === 'served' ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                          ) : oi.status === 'preparing' ? (
                            <ChefHat className="h-3.5 w-3.5 text-amber-600" />
                          ) : (
                            <Clock className="h-3.5 w-3.5 text-slate-400" />
                          )}
                          <span className="capitalize">{oi.status}</span>
                          {oi.variant_name && (
                            <>
                              <span>·</span>
                              <span>{oi.variant_name}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <span className="font-mono text-xs font-semibold tabular-nums">
                        {oi.status === 'cancelled' ? 'VOID' : formatINR(oi.quantity * (oi.unit_price + (oi.addons_total || 0)))}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="border-t border-slate-200 pt-3 text-xs space-y-1.5 dark:border-slate-800">
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>Subtotal</span>
                    <span className="font-mono tabular-nums">{formatINR(runningBill.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>GST ({data.table.gst_rate}%)</span>
                    <span className="font-mono tabular-nums">{formatINR(runningBill.gst)}</span>
                  </div>
                  <div className="flex justify-between pt-2 text-sm font-bold text-slate-900 dark:text-white">
                    <span>Estimated Total</span>
                    <span className="font-mono tabular-nums">{formatINR(runningBill.total)}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <PoweredByFooter compact />
    </div>
  );
}
