import {
  ArrowRightLeft,
  BellRing,
  Check,
  GitMerge,
  Plus,
  Receipt,
  Scissors,
  Send,
  Trash2,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatINR, getTableStatusMeta, t } from '../i18n/translations.ts';
import { apiFetch } from '../lib/api.ts';
import { getSocket } from '../lib/socket.ts';
import type {
  CartLine,
  Category,
  DiningTable,
  LangCode,
  MenuItem,
  ServiceRequest,
  StaffUser,
} from '../types/index.ts';

interface Props {
  user: StaffUser;
  branchId: string;
  lang: LangCode;
}

export function CaptainPanel({ user, branchId, lang }: Props) {
  const [tables, setTables] = useState<DiningTable[]>([]);
  const [requests, setRequests] = useState<ServiceRequest[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [selectedZone, setSelectedZone] = useState<string>('All');
  const [selectedCat, setSelectedCat] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [noteInput, setNoteInput] = useState('');
  const [transferTarget, setTransferTarget] = useState('');
  const [mergeSource, setMergeSource] = useState('');
  const [splitTarget, setSplitTarget] = useState('');
  const [splitItemIds, setSplitItemIds] = useState<string[]>([]);
  const [cancelModal, setCancelModal] = useState<{ orderId: string; itemId: string; itemName: string } | null>(null);
  const [cancelReason, setCancelReason] = useState('Guest changed mind');
  const [managerPin, setManagerPin] = useState('');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  };

  const loadData = useCallback(async () => {
    try {
      const [tblRes, reqRes, menuRes] = await Promise.all([
        apiFetch<{ tables: DiningTable[] }>(`/api/tables?branchId=${encodeURIComponent(branchId)}`),
        apiFetch<{ requests: ServiceRequest[] }>(`/api/service-requests?branchId=${encodeURIComponent(branchId)}`),
        apiFetch<{ categories: Category[]; items: MenuItem[] }>(`/api/menu?branchId=${encodeURIComponent(branchId)}`),
      ]);
      setTables(Array.isArray(tblRes?.tables) ? tblRes.tables : []);
      setRequests(Array.isArray(reqRes?.requests) ? reqRes.requests : []);
      setCategories(Array.isArray(menuRes?.categories) ? menuRes.categories : []);
      setMenuItems(Array.isArray(menuRes?.items) ? menuRes.items : []);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load floor data');
    }
  }, [branchId]);

  useEffect(() => {
    loadData();
    const socket = getSocket();
    socket.emit('join:branch', branchId);
    const refresh = () => loadData();
    socket.on('tables:updated', refresh);
    socket.on('service:request', refresh);
    socket.on('kds:updated', refresh);
    return () => {
      socket.off('tables:updated', refresh);
      socket.off('service:request', refresh);
      socket.off('kds:updated', refresh);
    };
  }, [branchId, loadData]);

  const selectedTable = useMemo(
    () => tables.find((tbl) => tbl.id === selectedTableId) || null,
    [tables, selectedTableId]
  );

  const zones = useMemo(() => ['All', ...Array.from(new Set(tables.map((x) => x.floor_zone)))], [tables]);

  const myStats = useMemo(() => {
    const mine = tables.filter((tbl) => tbl.captain_id === user.id && tbl.status !== 'available');
    return {
      activeTables: mine.length,
      runningRevenue: mine.reduce((s, x) => s + x.running_subtotal, 0),
    };
  }, [tables, user.id]);

  const filteredMenu = useMemo(() => {
    return menuItems.filter((it) => {
      if (selectedCat !== 'all' && it.category_id !== selectedCat) return false;
      if (search.trim()) return it.name.toLowerCase().includes(search.toLowerCase());
      return true;
    });
  }, [menuItems, selectedCat, search]);

  const addQuickItem = (item: MenuItem) => {
    if (!item.is_available) return;
    setCart((prev) => {
      const idx = prev.findIndex((p) => p.menuItem.id === item.id && p.instructions === noteInput.trim());
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], quantity: copy[idx].quantity + 1 };
        return copy;
      }
      return [
        ...prev,
        { menuItem: item, quantity: 1, variantName: '', variantDelta: 0, addons: [], instructions: noteInput.trim() },
      ];
    });
    setNoteInput('');
  };

  const openSession = async (tableId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/tables/${tableId}/open-session?branchId=${encodeURIComponent(branchId)}`, {
        method: 'POST',
        body: JSON.stringify({ captainId: user.id }),
      });
      showToast('Table session activated — QR ordering unlocked.');
      await loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to open session');
    } finally {
      setBusy(false);
    }
  };

  const submitOrder = async () => {
    if (!selectedTable || cart.length === 0) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ orderNumber: string; kots: { kotNumber: string }[] }>(
        `/api/orders?branchId=${encodeURIComponent(branchId)}`,
        {
          method: 'POST',
          body: JSON.stringify({
            tableId: selectedTable.id,
            orderType: 'dine_in',
            idempotencyKey: `cap-${selectedTable.id}-${Date.now()}`,
            items: cart.map((c) => ({
              menuItemId: c.menuItem.id,
              quantity: c.quantity,
              variantName: c.variantName,
              addons: c.addons,
              instructions: c.instructions,
            })),
          }),
        }
      );
      setCart([]);
      showToast(`Order ${res.orderNumber} sent · Auto-printed ${res.kots.map((k) => k.kotNumber).join(', ')}`);
      await loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Order failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelItem = async () => {
    if (!cancelModal) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ cancelKotNumber: string }>(
        `/api/orders/${cancelModal.orderId}/cancel-item?branchId=${encodeURIComponent(branchId)}`,
        {
          method: 'POST',
          body: JSON.stringify({
            orderItemId: cancelModal.itemId,
            reason: cancelReason,
            managerPin,
          }),
        }
      );
      showToast(`Item cancelled · Cancellation KOT ${res.cancelKotNumber} printed.`);
      setCancelModal(null);
      setManagerPin('');
      await loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Cancellation failed');
    } finally {
      setBusy(false);
    }
  };

  const handleTransfer = async () => {
    if (!selectedTable || !transferTarget) return;
    try {
      await apiFetch(`/api/tables/${selectedTable.id}/transfer?branchId=${encodeURIComponent(branchId)}`, {
        method: 'POST',
        body: JSON.stringify({ targetTableId: transferTarget }),
      });
      showToast('Table transferred successfully.');
      setSelectedTableId(transferTarget);
      setTransferTarget('');
      await loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Transfer failed');
    }
  };

  const handleMerge = async () => {
    if (!selectedTable || !mergeSource) return;
    try {
      await apiFetch(`/api/tables/${selectedTable.id}/merge?branchId=${encodeURIComponent(branchId)}`, {
        method: 'POST',
        body: JSON.stringify({ sourceTableId: mergeSource }),
      });
      showToast('Tables merged into current order.');
      setMergeSource('');
      await loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Merge failed');
    }
  };

  const handleSplit = async () => {
    if (!selectedTable || !splitTarget || splitItemIds.length === 0) return;
    try {
      await apiFetch(`/api/tables/${selectedTable.id}/split?branchId=${encodeURIComponent(branchId)}`, {
        method: 'POST',
        body: JSON.stringify({ targetTableId: splitTarget, orderItemIds: splitItemIds }),
      });
      showToast(`Split ${splitItemIds.length} item(s) to target table.`);
      setSplitTarget('');
      setSplitItemIds([]);
      await loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Split failed');
    }
  };

  const requestFinalBill = async (tableId: string) => {
    await apiFetch(`/api/tables/${tableId}/request-bill?branchId=${encodeURIComponent(branchId)}`, { method: 'POST' });
    showToast('Final bill requested at Cashier POS.');
    await loadData();
  };

  const resolveRequest = async (id: string) => {
    await apiFetch(`/api/service-requests/${id}/resolve?branchId=${encodeURIComponent(branchId)}`, { method: 'PATCH' });
    await loadData();
  };

  return (
    <div className="space-y-5">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg dark:bg-emerald-600">
          {toast}
        </div>
      )}

      {/* Captain Summary & Live Customer Alerts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Active Captain Shift</div>
          <div className="mt-1 font-display text-lg font-bold text-slate-900 dark:text-white">{user.name}</div>
          <div className="mt-1 flex items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
            <span className="font-mono tabular-nums">{myStats.activeTables} active tables</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
              {formatINR(myStats.runningRevenue)} running
            </span>
          </div>
        </div>

        <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
              <BellRing className="h-4 w-4 text-amber-600" />
              Live Customer Service Requests ({requests.length})
            </span>
          </div>
          {requests.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              No pending guest calls or bill requests right now.
            </p>
          ) : (
            <div className="mt-2.5 flex flex-wrap gap-2">
              {requests.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs dark:border-amber-800/60 dark:bg-amber-950/30"
                >
                  <div>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{r.table_code}</span> ·{' '}
                    <span className="text-slate-700 dark:text-slate-200">{r.message}</span>
                  </div>
                  <button
                    onClick={() => resolveRequest(r.id)}
                    className="flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white dark:bg-emerald-600"
                  >
                    <Check className="h-3 w-3" /> Done
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Main Workspace: Floor Grid + Order Composer */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left: Visual Floor Layout */}
        <section className="xl:col-span-6 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Floor Layout
            </h2>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {zones.map((z) => (
                <button
                  key={z}
                  onClick={() => setSelectedZone(z)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition whitespace-nowrap ${
                    selectedZone === z
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {z}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {tables
              .filter((tbl) => selectedZone === 'All' || tbl.floor_zone === selectedZone)
              .map((tbl) => {
                const meta = getTableStatusMeta(tbl.status, lang);
                const selected = tbl.id === selectedTableId;
                return (
                  <button
                    key={tbl.id}
                    onClick={() => {
                      setSelectedTableId(tbl.id);
                      setSplitItemIds([]);
                    }}
                    className={`flex flex-col justify-between rounded-xl border p-3.5 text-left transition min-h-[112px] ${
                      meta.surface
                    } ${selected ? 'ring-2 ring-slate-900 dark:ring-emerald-400' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-base font-bold text-slate-900 dark:text-white">{tbl.code}</span>
                      <span className={`text-[11px] font-semibold ${meta.text}`}>{meta.label}</span>
                    </div>

                    <div className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                      <div className="flex items-center gap-1 truncate">
                        <Users className="h-3 w-3 shrink-0" />
                        <span>{tbl.capacity} seats</span>
                        {tbl.occupied_minutes > 0 && (
                          <>
                            <span>·</span>
                            <span className="font-mono tabular-nums">{tbl.occupied_minutes}m</span>
                          </>
                        )}
                      </div>
                      <div className="mt-1 flex items-center justify-between font-mono text-xs tabular-nums">
                        <span>{tbl.item_count} items</span>
                        <span className="font-bold text-slate-900 dark:text-white">
                          {tbl.running_subtotal > 0 ? formatINR(tbl.running_subtotal) : '—'}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
          </div>
        </section>

        {/* Right: Selected Table Actions & Order Pad */}
        <section className="xl:col-span-6 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          {!selectedTable ? (
            <div className="flex h-full min-h-[340px] flex-col items-center justify-center text-center">
              <p className="font-display text-sm font-semibold text-slate-800 dark:text-slate-200">
                Select a table from the floor plan
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Tap any table to open a session, add dishes, send KOTs, or transfer/merge/split tables.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
                <div>
                  <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    {selectedTable.name} ({selectedTable.code})
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {selectedTable.floor_zone} · {selectedTable.captain_name || 'Unassigned'} · Running{' '}
                    <span className="font-mono font-semibold tabular-nums">{formatINR(selectedTable.running_subtotal)}</span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {selectedTable.status === 'available' || selectedTable.status === 'reserved' ? (
                    <button
                      disabled={busy}
                      onClick={() => openSession(selectedTable.id)}
                      className="min-h-[40px] rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white dark:bg-emerald-600"
                    >
                      {t(lang, 'openTable')}
                    </button>
                  ) : (
                    <button
                      onClick={() => requestFinalBill(selectedTable.id)}
                      className="flex min-h-[40px] items-center gap-1.5 rounded-lg border border-purple-300 bg-purple-50 px-3 text-xs font-semibold text-purple-800 dark:border-purple-800 dark:bg-purple-950/40 dark:text-purple-300"
                    >
                      <Receipt className="h-3.5 w-3.5" />
                      Request Final Bill
                    </button>
                  )}
                </div>
              </div>

              {/* Active Items on Table */}
              {selectedTable.order_items.length > 0 && (
                <div>
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Active Table Order ({selectedTable.active_order?.order_number})
                  </div>
                  <div className="mt-2 max-h-40 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200 px-3 dark:divide-slate-800 dark:border-slate-800">
                    {selectedTable.order_items.map((oi) => (
                      <div key={oi.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                        <label className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={splitItemIds.includes(oi.id)}
                            onChange={(e) =>
                              setSplitItemIds((prev) =>
                                e.target.checked ? [...prev, oi.id] : prev.filter((id) => id !== oi.id)
                              )
                            }
                          />
                          <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                            {oi.quantity}× {oi.item_name}
                          </span>
                          <span className="text-slate-400 capitalize">· {oi.status}</span>
                        </label>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono tabular-nums">{formatINR(oi.quantity * oi.unit_price)}</span>
                          <button
                            onClick={() =>
                              setCancelModal({
                                orderId: selectedTable.active_order!.id,
                                itemId: oi.id,
                                itemName: oi.item_name,
                              })
                            }
                            className="p-1 text-rose-600 hover:bg-rose-50 rounded dark:hover:bg-rose-950/50"
                            title="Cancel item & print Cancellation KOT"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Table Operations: Transfer, Merge, Split */}
              {selectedTable.status !== 'available' && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div className="flex items-center gap-1">
                    <select
                      value={transferTarget}
                      onChange={(e) => setTransferTarget(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="">Transfer to...</option>
                      {tables
                        .filter((x) => x.status === 'available')
                        .map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.code} ({x.floor_zone})
                          </option>
                        ))}
                    </select>
                    <button
                      disabled={!transferTarget}
                      onClick={handleTransfer}
                      className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700"
                      title="Transfer Table"
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <select
                      value={mergeSource}
                      onChange={(e) => setMergeSource(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="">Merge from...</option>
                      {tables
                        .filter((x) => x.id !== selectedTable.id && x.status !== 'available' && x.status !== 'reserved')
                        .map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.code} ({formatINR(x.running_subtotal)})
                          </option>
                        ))}
                    </select>
                    <button
                      disabled={!mergeSource}
                      onClick={handleMerge}
                      className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700"
                      title="Merge Table"
                    >
                      <GitMerge className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <select
                      value={splitTarget}
                      onChange={(e) => setSplitTarget(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="">Split checked to...</option>
                      {tables
                        .filter((x) => x.id !== selectedTable.id)
                        .map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.code}
                          </option>
                        ))}
                    </select>
                    <button
                      disabled={!splitTarget || splitItemIds.length === 0}
                      onClick={handleSplit}
                      className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700"
                      title="Split Selected Items"
                    >
                      <Scissors className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Quick Order Composer */}
              <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Quick search menu..."
                    className="flex-1 min-w-[140px] rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                  <input
                    type="text"
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder="Cooking note for next tap..."
                    className="flex-1 min-w-[150px] rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>

                <div className="mt-2 flex gap-1 overflow-x-auto pb-1">
                  <button
                    onClick={() => setSelectedCat('all')}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                      selectedCat === 'all' ? 'bg-slate-900 text-white dark:bg-emerald-600' : 'bg-slate-100 dark:bg-slate-800'
                    }`}
                  >
                    All
                  </button>
                  {categories.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => setSelectedCat(c.id)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                        selectedCat === c.id ? 'bg-slate-900 text-white dark:bg-emerald-600' : 'bg-slate-100 dark:bg-slate-800'
                      }`}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>

                <div className="mt-2 grid max-h-48 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                  {filteredMenu.map((it) => (
                    <button
                      key={it.id}
                      disabled={!it.is_available}
                      onClick={() => addQuickItem(it)}
                      className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-left text-xs hover:border-slate-900 disabled:opacity-40 dark:border-slate-800 dark:hover:border-emerald-500"
                    >
                      <span className="truncate font-medium text-slate-800 dark:text-slate-200">{it.name}</span>
                      <span className="ml-2 flex items-center gap-1 font-mono font-semibold tabular-nums shrink-0">
                        {formatINR(it.price)}
                        <Plus className="h-3.5 w-3.5 text-emerald-600" />
                      </span>
                    </button>
                  ))}
                </div>

                {/* New KOT Cart */}
                {cart.length > 0 && (
                  <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-900/60 dark:bg-emerald-950/30">
                    <div className="space-y-1.5 text-xs">
                      {cart.map((c, i) => (
                        <div key={i} className="flex items-center justify-between">
                          <span>
                            {c.quantity}× {c.menuItem.name}
                            {c.instructions ? ` (${c.instructions})` : ''}
                          </span>
                          <button
                            onClick={() => setCart((prev) => prev.filter((_, idx) => idx !== i))}
                            className="text-rose-600 hover:underline"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                    <button
                      disabled={busy}
                      onClick={submitOrder}
                      className="mt-3 flex w-full min-h-[44px] items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {t(lang, 'sendKot')} ({cart.reduce((s, x) => s + x.quantity, 0)} items)
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Cancel Item + Manager Approval PIN Modal */}
      {cancelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Cancel Item & Print Void KOT
            </h3>
            <p className="mt-1 text-xs text-slate-500">Item: {cancelModal.itemName}</p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Cancellation Reason</label>
                <input
                  type="text"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              {!['owner', 'manager', 'super_admin'].includes(user.role) && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Manager Approval PIN (Demo: 1234)
                  </label>
                  <input
                    type="password"
                    value={managerPin}
                    onChange={(e) => setManagerPin(e.target.value)}
                    placeholder="4-digit PIN"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              )}
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setCancelModal(null)}
                className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium dark:border-slate-700"
              >
                Keep Item
              </button>
              <button
                disabled={busy}
                onClick={handleCancelItem}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
              >
                Void & Print Cancel KOT
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
