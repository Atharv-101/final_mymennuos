import {
  Banknote,
  CreditCard,
  Download,
  Plus,
  Printer,
  RotateCcw,
  ShoppingBag,
  Smartphone,
  Split,
  Wallet,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ThermalPreviewModal } from '../components/ThermalPreviewModal.tsx';
import { formatINR, getTableStatusMeta } from '../i18n/translations.ts';
import { apiFetch } from '../lib/api.ts';
import { exportInvoicePDF } from '../lib/exports.ts';
import { getSocket } from '../lib/socket.ts';
import type {
  DiningTable,
  InvoiceRecord,
  LangCode,
  MenuItem,
  PrintJob,
  StaffUser,
} from '../types/index.ts';

interface CashierShift {
  id: string;
  cashier_name: string;
  opening_cash: number;
  closing_cash: number | null;
  expected_cash: number | null;
  cash_sales: number;
  upi_sales: number;
  card_sales: number;
  total_sales: number;
  status: 'open' | 'closed';
  opened_at: string;
  closed_at: string | null;
  notes: string;
}

interface Props {
  user: StaffUser;
  branchId: string;
  lang: LangCode;
}

export function CashierPOSPanel({ user, branchId, lang }: Props) {
  const [subTab, setSubTab] = useState<'floor' | 'takeaway' | 'invoices' | 'shift'>('floor');
  const [tables, setTables] = useState<DiningTable[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [currentShift, setCurrentShift] = useState<CashierShift | null>(null);
  const [shiftHistory, setShiftHistory] = useState<CashierShift[]>([]);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);

  // Billing controls
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [discountType, setDiscountType] = useState<'none' | 'percent' | 'fixed'>('none');
  const [discountValue, setDiscountValue] = useState<number>(0);
  const [gstRate, setGstRate] = useState<number>(5);
  const [serviceChargeRate, setServiceChargeRate] = useState<number>(0);
  const [autoRound, setAutoRound] = useState(true);
  const [managerPin, setManagerPin] = useState('');
  const [splitMode, setSplitMode] = useState<'full' | 'items' | 'guests'>('full');
  const [splitGuests, setSplitGuests] = useState(2);
  const [selectedSplitIds, setSelectedSplitIds] = useState<string[]>([]);
  const [paymentMode, setPaymentMode] = useState<'cash' | 'upi' | 'card' | 'mixed' | 'partial'>('upi');
  const [mixedCash, setMixedCash] = useState(0);
  const [mixedUpi, setMixedUpi] = useState(0);
  const [mixedCard, setMixedCard] = useState(0);

  // Takeaway / Parcel POS state
  const [takeawayType, setTakeawayType] = useState<'takeaway' | 'parcel'>('takeaway');
  const [takeawayCart, setTakeawayCart] = useState<{ item: MenuItem; qty: number }[]>([]);
  const [takeawaySearch, setTakeawaySearch] = useState('');

  // Shift forms
  const [openingCashInput, setOpeningCashInput] = useState('5000');
  const [closingCashInput, setClosingCashInput] = useState('');
  const [shiftNotes, setShiftNotes] = useState('');

  // Refund modal & Thermal Preview
  const [refundInv, setRefundInv] = useState<InvoiceRecord | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundPin, setRefundPin] = useState('');
  const [previewJob, setPreviewJob] = useState<PrintJob | null>(null);

  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  };

  const loadData = useCallback(async () => {
    try {
      const [tblRes, menuRes, invRes, shfRes] = await Promise.all([
        apiFetch<{ tables: DiningTable[] }>(`/api/tables?branchId=${encodeURIComponent(branchId)}`),
        apiFetch<{ items: MenuItem[] }>(`/api/menu?branchId=${encodeURIComponent(branchId)}`),
        apiFetch<{ invoices: InvoiceRecord[] }>(`/api/invoices?branchId=${encodeURIComponent(branchId)}`),
        apiFetch<{ currentShift: CashierShift | null; history: CashierShift[] }>(
          `/api/shifts/current?branchId=${encodeURIComponent(branchId)}`
        ),
      ]);
      setTables(Array.isArray(tblRes?.tables) ? tblRes.tables : []);
      setMenuItems(Array.isArray(menuRes?.items) ? menuRes.items : []);
      setInvoices(Array.isArray(invRes?.invoices) ? invRes.invoices : []);
      setCurrentShift(shfRes?.currentShift ?? null);
      setShiftHistory(Array.isArray(shfRes?.history) ? shfRes.history : []);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to sync POS');
    }
  }, [branchId]);

  useEffect(() => {
    loadData();
    const socket = getSocket();
    socket.emit('join:branch', branchId);
    const refresh = () => loadData();
    socket.on('tables:updated', refresh);
    socket.on('invoice:created', refresh);
    socket.on('kds:updated', refresh);
    return () => {
      socket.off('tables:updated', refresh);
      socket.off('invoice:created', refresh);
      socket.off('kds:updated', refresh);
    };
  }, [branchId, loadData]);

  const selectedTable = useMemo(
    () => tables.find((t) => t.id === selectedTableId) || null,
    [tables, selectedTableId]
  );

  // Compute live bill breakdown
  const billCalc = useMemo(() => {
    if (!selectedTable) {
      return { subtotal: 0, discount: 0, cgst: 0, sgst: 0, sc: 0, roundOff: 0, grandTotal: 0, perGuest: 0 };
    }
    const items =
      splitMode === 'items' && selectedSplitIds.length > 0
        ? selectedTable.order_items.filter((i) => selectedSplitIds.includes(i.id))
        : selectedTable.order_items;

    const subtotal = items.reduce((s, i) => s + i.quantity * (i.unit_price + (i.addons_total || 0)), 0);
    const discount =
      discountType === 'percent'
        ? (subtotal * Math.min(100, discountValue)) / 100
        : discountType === 'fixed'
          ? Math.min(subtotal, discountValue)
          : 0;
    const taxable = Math.max(0, subtotal - discount);
    const sc = (taxable * serviceChargeRate) / 100;
    const gst = (taxable * gstRate) / 100;
    const cgst = gst / 2;
    const sgst = gst - cgst;
    const raw = taxable + gst + sc;
    const grandTotal = autoRound ? Math.round(raw) : Number(raw.toFixed(2));
    const roundOff = Number((grandTotal - raw).toFixed(2));
    const perGuest = splitGuests > 0 ? Number((grandTotal / splitGuests).toFixed(2)) : grandTotal;
    return { subtotal, discount, cgst, sgst, sc, roundOff, grandTotal, perGuest };
  }, [selectedTable, splitMode, selectedSplitIds, discountType, discountValue, serviceChargeRate, gstRate, autoRound, splitGuests]);

  const handleSettle = async () => {
    if (!selectedTable?.active_order) return;
    setBusy(true);
    try {
      let payments: { method: 'cash' | 'upi' | 'card' | 'credit'; amount: number }[] = [];
      if (paymentMode === 'mixed') {
        if (mixedCash > 0) payments.push({ method: 'cash', amount: mixedCash });
        if (mixedUpi > 0) payments.push({ method: 'upi', amount: mixedUpi });
        if (mixedCard > 0) payments.push({ method: 'card', amount: mixedCard });
        if (payments.length === 0) payments = [{ method: 'cash', amount: billCalc.grandTotal }];
      } else if (paymentMode === 'partial') {
        payments = [
          { method: 'cash', amount: mixedCash },
          { method: 'credit', amount: Math.max(0, billCalc.grandTotal - mixedCash) },
        ];
      } else {
        payments = [{ method: paymentMode, amount: billCalc.grandTotal }];
      }

      const res = await apiFetch<{ invoice: InvoiceRecord; printResult: { jobId: string; status: string } }>(
        `/api/invoices/settle?branchId=${encodeURIComponent(branchId)}`,
        {
          method: 'POST',
          body: JSON.stringify({
            orderId: selectedTable.active_order.id,
            customerName: customerName.trim() || selectedTable.active_order.customer_name || 'Walk-in Guest',
            customerPhone: customerPhone.trim(),
            discountType,
            discountValue,
            managerPin,
            gstRate,
            serviceChargeRate,
            autoRound,
            payments,
            splitLabel:
              splitMode === 'guests'
                ? `Split 1/${splitGuests}`
                : splitMode === 'items'
                  ? `Split (${selectedSplitIds.length} items)`
                  : '',
            splitItemIds: splitMode === 'items' ? selectedSplitIds : undefined,
            releaseTable: splitMode !== 'items',
          }),
        }
      );

      showToast(`Invoice ${res.invoice.invoice_number} settled (${formatINR(res.invoice.grand_total)}) · Auto-printed & table released.`);
      setDiscountType('none');
      setDiscountValue(0);
      setManagerPin('');
      setSelectedSplitIds([]);
      if (splitMode !== 'items') setSelectedTableId(null);
      await loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Settlement failed');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickTakeawayCheckout = async (method: 'cash' | 'upi' | 'card') => {
    if (takeawayCart.length === 0) return;
    setBusy(true);
    try {
      const ord = await apiFetch<{ orderId: string; orderNumber: string }>(
        `/api/orders?branchId=${encodeURIComponent(branchId)}`,
        {
          method: 'POST',
          body: JSON.stringify({
            tableId: null,
            orderType: takeawayType,
            customerName: customerName.trim() || `${takeawayType.toUpperCase()} Guest`,
            customerPhone: customerPhone.trim(),
            items: takeawayCart.map((c) => ({ menuItemId: c.item.id, quantity: c.qty })),
          }),
        }
      );
      const subtotal = takeawayCart.reduce((s, c) => s + c.item.price * c.qty, 0);
      const grand = Math.round(subtotal * (1 + gstRate / 100));
      const settled = await apiFetch<{ invoice: InvoiceRecord }>(
        `/api/invoices/settle?branchId=${encodeURIComponent(branchId)}`,
        {
          method: 'POST',
          body: JSON.stringify({
            orderId: ord.orderId,
            customerName: customerName.trim() || `${takeawayType.toUpperCase()} Guest`,
            customerPhone: customerPhone.trim(),
            gstRate,
            autoRound: true,
            payments: [{ method, amount: grand }],
            releaseTable: true,
          }),
        }
      );
      setTakeawayCart([]);
      showToast(`Takeaway KOT + Invoice ${settled.invoice.invoice_number} (${formatINR(settled.invoice.grand_total)}) generated.`);
      await loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Takeaway billing failed');
    } finally {
      setBusy(false);
    }
  };

  const handleReprint = async (invId: string) => {
    try {
      await apiFetch(`/api/invoices/${invId}/reprint?branchId=${encodeURIComponent(branchId)}`, { method: 'POST' });
      const jobsRes = await apiFetch<{ jobs: PrintJob[] }>(`/api/print-jobs?branchId=${encodeURIComponent(branchId)}`);
      const latest = jobsRes.jobs.find((j) => j.reference_id === invId);
      if (latest) setPreviewJob(latest);
      showToast('Invoice queued for thermal reprint.');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Reprint failed');
    }
  };

  const handleRefund = async () => {
    if (!refundInv) return;
    setBusy(true);
    try {
      await apiFetch(`/api/invoices/${refundInv.id}/refund?branchId=${encodeURIComponent(branchId)}`, {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(refundAmount || refundInv.grand_total),
          reason: refundReason || 'Customer refund',
          managerPin: refundPin,
        }),
      });
      showToast(`Refund recorded for ${refundInv.invoice_number}.`);
      setRefundInv(null);
      setRefundPin('');
      await loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Refund failed');
    } finally {
      setBusy(false);
    }
  };

  const openShift = async () => {
    setBusy(true);
    try {
      await apiFetch(`/api/shifts/open?branchId=${encodeURIComponent(branchId)}`, {
        method: 'POST',
        body: JSON.stringify({ openingCash: Number(openingCashInput || 0) }),
      });
      showToast('Cashier shift opened.');
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const closeShift = async () => {
    if (!currentShift) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ expectedCash: number; variance: number }>(
        `/api/shifts/close?branchId=${encodeURIComponent(branchId)}`,
        {
          method: 'POST',
          body: JSON.stringify({
            shiftId: currentShift.id,
            closingCash: Number(closingCashInput || 0),
            notes: shiftNotes,
          }),
        }
      );
      showToast(`Shift closed. Expected cash ${formatINR(res.expectedCash)} (Variance: ${formatINR(res.variance)})`);
      setClosingCashInput('');
      setShiftNotes('');
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const statusCounts = useMemo(() => {
    const map: Record<string, number> = { available: 0, occupied: 0, preparing: 0, ready: 0, bill_requested: 0, reserved: 0 };
    for (const tbl of tables) map[tbl.status] = (map[tbl.status] || 0) + 1;
    return map;
  }, [tables]);

  return (
    <div className="space-y-5">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg dark:bg-emerald-600">
          {toast}
        </div>
      )}

      {/* POS Sub-navigation & Legend */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
          {[
            { id: 'floor', label: 'Floor & Table Billing' },
            { id: 'takeaway', label: 'Takeaway & Parcel' },
            { id: 'invoices', label: 'Invoices & Refunds' },
            { id: 'shift', label: 'Shift & EOD Cash' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setSubTab(tab.id as typeof subTab)}
              className={`rounded-md px-3.5 py-2 text-xs font-medium transition whitespace-nowrap ${
                subTab === tab.id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
          {(
            [
              ['available', 'bg-emerald-500', 'Available'],
              ['occupied', 'bg-rose-500', 'Occupied'],
              ['preparing', 'bg-amber-500', 'Preparing'],
              ['ready', 'bg-blue-500', 'Ready'],
              ['bill_requested', 'bg-purple-500', 'Bill Req'],
              ['reserved', 'bg-slate-400', 'Reserved'],
            ] as const
          ).map(([key, dot, lbl]) => (
            <span key={key} className="flex items-center gap-1.5 whitespace-nowrap">
              <span className={`h-2.5 w-2.5 rounded-xs ${dot}`} />
              <span>{lbl}</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-200">
                {statusCounts[key] || 0}
              </span>
            </span>
          ))}
        </div>
      </div>

      {/* TAB 1: FLOOR PLAN + LIVE BILLING REGISTER */}
      {subTab === 'floor' && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <section className="xl:col-span-7 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Live Restaurant Floor
            </h2>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {tables.map((tbl) => {
                const meta = getTableStatusMeta(tbl.status, lang);
                const active = tbl.id === selectedTableId;
                return (
                  <button
                    key={tbl.id}
                    onClick={() => {
                      setSelectedTableId(tbl.id);
                      setCustomerName(tbl.active_order?.customer_name || '');
                      setSelectedSplitIds([]);
                    }}
                    className={`flex min-h-[124px] flex-col justify-between rounded-xl border p-3.5 text-left transition ${
                      meta.surface
                    } ${active ? 'ring-2 ring-slate-900 dark:ring-emerald-400' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono text-base font-bold text-slate-900 dark:text-white">{tbl.code}</span>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{tbl.floor_zone}</div>
                      </div>
                      <span className={`text-[11px] font-semibold ${meta.text}`}>{meta.label}</span>
                    </div>

                    <div className="mt-2 space-y-1 text-xs">
                      <div className="truncate text-slate-600 dark:text-slate-300">
                        {tbl.captain_name ? `Capt. ${tbl.captain_name}` : `${tbl.capacity} seats`}
                        {tbl.occupied_minutes > 0 ? ` · ${tbl.occupied_minutes}m` : ''}
                      </div>
                      <div className="flex items-center justify-between font-mono tabular-nums pt-1 border-t border-black/5 dark:border-white/5">
                        <span className="text-slate-500">{tbl.item_count} items</span>
                        <span className="text-sm font-bold text-slate-900 dark:text-white">
                          {tbl.running_subtotal > 0 ? formatINR(tbl.running_subtotal) : '₹0'}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Right: Cashier Billing Register */}
          <aside className="xl:col-span-5 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            {!selectedTable ? (
              <div className="flex min-h-[420px] flex-col items-center justify-center text-center">
                <Wallet className="h-8 w-8 text-slate-400" />
                <p className="mt-3 font-display text-sm font-semibold text-slate-800 dark:text-slate-200">
                  Select an Occupied Table to Settle Bill
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Purple cards indicate guests who requested their final GST invoice.
                </p>
              </div>
            ) : !selectedTable.active_order ? (
              <div className="flex min-h-[360px] flex-col items-center justify-center text-center">
                <p className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  {selectedTable.name} ({selectedTable.code}) has no active order
                </p>
                <p className="mt-1 text-xs text-slate-500">Status: {selectedTable.status}</p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
                  <div>
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                      {selectedTable.name} · {selectedTable.active_order.order_number}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {selectedTable.order_items.length} line items · Capt. {selectedTable.captain_name || 'Counter'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 text-[11px] dark:bg-slate-800">
                    {(['full', 'items', 'guests'] as const).map((m) => (
                      <button
                        key={m}
                        onClick={() => setSplitMode(m)}
                        className={`rounded px-2 py-1 font-medium capitalize ${
                          splitMode === m ? 'bg-white text-slate-900 dark:bg-slate-700 dark:text-white' : 'text-slate-500'
                        }`}
                      >
                        {m === 'full' ? 'Full' : m === 'items' ? 'Split Items' : 'Split Guest'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Line Items */}
                <div className="max-h-44 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 px-3 dark:divide-slate-800 dark:border-slate-800">
                  {selectedTable.order_items.map((oi) => (
                    <div key={oi.id} className="flex items-center justify-between py-2 text-xs">
                      <label className="flex items-center gap-2 min-w-0">
                        {splitMode === 'items' && (
                          <input
                            type="checkbox"
                            checked={selectedSplitIds.includes(oi.id)}
                            onChange={(e) =>
                              setSelectedSplitIds((prev) =>
                                e.target.checked ? [...prev, oi.id] : prev.filter((id) => id !== oi.id)
                              )
                            }
                          />
                        )}
                        <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                          {oi.quantity}× {oi.item_name}
                        </span>
                      </label>
                      <span className="font-mono tabular-nums font-semibold">
                        {formatINR(oi.quantity * (oi.unit_price + (oi.addons_total || 0)))}
                      </span>
                    </div>
                  ))}
                </div>

                {splitMode === 'guests' && (
                  <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-800/60">
                    <span className="flex items-center gap-1.5 font-medium">
                      <Split className="h-3.5 w-3.5" /> Split Equally Among Guests
                    </span>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={2}
                        max={20}
                        value={splitGuests}
                        onChange={(e) => setSplitGuests(Math.max(2, Number(e.target.value)))}
                        className="w-14 rounded border border-slate-300 px-2 py-1 text-center font-mono dark:border-slate-700 dark:bg-slate-950"
                      />
                      <span className="font-mono font-bold tabular-nums">{formatINR(billCalc.perGuest)} / guest</span>
                    </div>
                  </div>
                )}

                {/* Guest & Discount/Tax Controls */}
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Customer Name"
                    className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                  <input
                    type="tel"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="Phone (Loyalty CRM)"
                    className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs">
                  <select
                    value={discountType}
                    onChange={(e) => setDiscountType(e.target.value as typeof discountType)}
                    className="rounded-lg border border-slate-200 px-2 py-2 dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="none">No Discount</option>
                    <option value="percent">% Discount</option>
                    <option value="fixed">₹ Fixed Off</option>
                  </select>
                  <input
                    type="number"
                    min={0}
                    disabled={discountType === 'none'}
                    value={discountValue}
                    onChange={(e) => setDiscountValue(Number(e.target.value))}
                    placeholder="Value"
                    className="rounded-lg border border-slate-200 px-2.5 py-2 font-mono dark:border-slate-700 dark:bg-slate-950"
                  />
                  <input
                    type="number"
                    min={0}
                    max={28}
                    value={gstRate}
                    onChange={(e) => setGstRate(Number(e.target.value))}
                    title="GST Rate %"
                    className="rounded-lg border border-slate-200 px-2.5 py-2 font-mono dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                    <span>Service Chg %:</span>
                    <input
                      type="number"
                      min={0}
                      max={15}
                      value={serviceChargeRate}
                      onChange={(e) => setServiceChargeRate(Number(e.target.value))}
                      className="w-14 rounded border border-slate-200 px-1.5 py-1 font-mono dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                    <input type="checkbox" checked={autoRound} onChange={(e) => setAutoRound(e.target.checked)} />
                    Auto-Round
                  </label>
                </div>

                {discountType !== 'none' && discountValue > 15 && !['owner', 'manager', 'super_admin'].includes(user.role) && (
                  <input
                    type="password"
                    value={managerPin}
                    onChange={(e) => setManagerPin(e.target.value)}
                    placeholder="Manager Approval PIN for >15% discount (Demo: 1234)"
                    className="w-full rounded-lg border border-amber-300 bg-amber-50/50 px-3 py-2 text-xs font-mono dark:border-amber-700 dark:bg-amber-950/30"
                  />
                )}

                {/* Tax & Totals Summary */}
                <div className="space-y-1.5 border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>Subtotal</span>
                    <span className="font-mono tabular-nums">{formatINR(billCalc.subtotal)}</span>
                  </div>
                  {billCalc.discount > 0 && (
                    <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                      <span>Discount</span>
                      <span className="font-mono tabular-nums">-{formatINR(billCalc.discount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>CGST ({(gstRate / 2).toFixed(1)}%) + SGST ({(gstRate / 2).toFixed(1)}%)</span>
                    <span className="font-mono tabular-nums">{formatINR(billCalc.cgst + billCalc.sgst)}</span>
                  </div>
                  {billCalc.sc > 0 && (
                    <div className="flex justify-between text-slate-600 dark:text-slate-400">
                      <span>Service Charge ({serviceChargeRate}%)</span>
                      <span className="font-mono tabular-nums">{formatINR(billCalc.sc)}</span>
                    </div>
                  )}
                  <div className="flex justify-between pt-2 text-base font-bold text-slate-900 dark:text-white">
                    <span>Grand Total</span>
                    <span className="font-mono tabular-nums">{formatINR(billCalc.grandTotal)}</span>
                  </div>
                </div>

                {/* Payment Mode Selector */}
                <div className="grid grid-cols-5 gap-1.5">
                  {(
                    [
                      ['upi', Smartphone, 'UPI'],
                      ['cash', Banknote, 'Cash'],
                      ['card', CreditCard, 'Card'],
                      ['mixed', Wallet, 'Mixed'],
                      ['partial', Split, 'Partial'],
                    ] as const
                  ).map(([id, Icon, lbl]) => (
                    <button
                      key={id}
                      onClick={() => {
                        setPaymentMode(id);
                        if (id === 'mixed') {
                          setMixedCash(Math.floor(billCalc.grandTotal / 2));
                          setMixedUpi(billCalc.grandTotal - Math.floor(billCalc.grandTotal / 2));
                          setMixedCard(0);
                        } else if (id === 'partial') {
                          setMixedCash(Math.floor(billCalc.grandTotal / 2));
                        }
                      }}
                      className={`flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-lg border text-[11px] font-medium transition ${
                        paymentMode === id
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-emerald-500 dark:bg-emerald-600'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {lbl}
                    </button>
                  ))}
                </div>

                {(paymentMode === 'mixed' || paymentMode === 'partial') && (
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <label className="text-[11px] text-slate-500">Cash (₹)</label>
                      <input
                        type="number"
                        value={mixedCash}
                        onChange={(e) => setMixedCash(Number(e.target.value))}
                        className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    {paymentMode === 'mixed' && (
                      <>
                        <div>
                          <label className="text-[11px] text-slate-500">UPI (₹)</label>
                          <input
                            type="number"
                            value={mixedUpi}
                            onChange={(e) => setMixedUpi(Number(e.target.value))}
                            className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] text-slate-500">Card (₹)</label>
                          <input
                            type="number"
                            value={mixedCard}
                            onChange={(e) => setMixedCard(Number(e.target.value))}
                            className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                      </>
                    )}
                  </div>
                )}

                <button
                  disabled={busy || billCalc.grandTotal <= 0}
                  onClick={handleSettle}
                  className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                >
                  <Printer className="h-4 w-4" />
                  {busy ? 'Settling...' : `Settle ${formatINR(billCalc.grandTotal)} & Auto-Print Invoice`}
                </button>
              </div>
            )}
          </aside>
        </div>
      )}

      {/* TAB 2: TAKEAWAY & PARCEL QUICK POS */}
      {subTab === 'takeaway' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                {(['takeaway', 'parcel'] as const).map((tType) => (
                  <button
                    key={tType}
                    onClick={() => setTakeawayType(tType)}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold capitalize ${
                      takeawayType === tType ? 'bg-white text-slate-900 dark:bg-slate-700 dark:text-white' : 'text-slate-500'
                    }`}
                  >
                    {tType}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={takeawaySearch}
                onChange={(e) => setTakeawaySearch(e.target.value)}
                placeholder="Search items for quick counter order..."
                className="flex-1 max-w-xs rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {menuItems
                .filter((i) => i.is_available && i.name.toLowerCase().includes(takeawaySearch.toLowerCase()))
                .map((it) => (
                  <button
                    key={it.id}
                    onClick={() =>
                      setTakeawayCart((prev) => {
                        const found = prev.find((x) => x.item.id === it.id);
                        return found
                          ? prev.map((x) => (x.item.id === it.id ? { ...x, qty: x.qty + 1 } : x))
                          : [...prev, { item: it, qty: 1 }];
                      })
                    }
                    className="flex min-h-[48px] items-center justify-between rounded-lg border border-slate-200 px-3.5 py-2 text-left text-xs hover:border-slate-900 dark:border-slate-800 dark:hover:border-emerald-500"
                  >
                    <span className="font-medium text-slate-900 dark:text-white truncate">{it.name}</span>
                    <span className="ml-2 flex items-center gap-1 font-mono font-bold tabular-nums shrink-0">
                      {formatINR(it.price)}
                      <Plus className="h-3.5 w-3.5 text-emerald-600" />
                    </span>
                  </button>
                ))}
            </div>
          </div>

          <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="flex items-center gap-2 font-display text-base font-bold text-slate-900 dark:text-white capitalize">
              <ShoppingBag className="h-4 w-4" />
              {takeawayType} Counter Cart
            </h3>

            <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
              {takeawayCart.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">Tap menu items on the left to build a counter order.</p>
              ) : (
                takeawayCart.map((c) => (
                  <div key={c.item.id} className="flex items-center justify-between py-2.5 text-xs">
                    <span className="font-medium">
                      {c.qty}× {c.item.name}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono tabular-nums font-semibold">{formatINR(c.item.price * c.qty)}</span>
                      <button
                        onClick={() => setTakeawayCart((p) => p.filter((x) => x.item.id !== c.item.id))}
                        className="text-rose-600 hover:underline"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {takeawayCart.length > 0 && (
              <div className="mt-4 space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                <div className="flex justify-between text-sm font-bold">
                  <span>Total (incl. {gstRate}% GST)</span>
                  <span className="font-mono tabular-nums">
                    {formatINR(Math.round(takeawayCart.reduce((s, c) => s + c.item.price * c.qty, 0) * (1 + gstRate / 100)))}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['cash', 'upi', 'card'] as const).map((m) => (
                    <button
                      key={m}
                      disabled={busy}
                      onClick={() => handleQuickTakeawayCheckout(m)}
                      className="min-h-[44px] rounded-lg bg-slate-900 text-xs font-semibold uppercase text-white hover:bg-slate-800 dark:bg-emerald-600"
                    >
                      Pay {m}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: INVOICES, REPRINT & REFUNDS */}
      {subTab === 'invoices' && (
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
                <tr>
                  <th className="px-4 py-3 font-semibold">Invoice #</th>
                  <th className="px-4 py-3 font-semibold">Time</th>
                  <th className="px-4 py-3 font-semibold">Table / Guest</th>
                  <th className="px-4 py-3 font-semibold text-right">Subtotal</th>
                  <th className="px-4 py-3 font-semibold text-right">GST</th>
                  <th className="px-4 py-3 font-semibold text-right">Grand Total</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-white">{inv.invoice_number}</td>
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-500">
                      {new Date(inv.created_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-medium text-slate-900 dark:text-slate-200">{inv.table_name || 'Takeaway'}</span> ·{' '}
                      <span className="text-slate-500">{inv.customer_name}</span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(inv.subtotal)}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(inv.cgst_amount + inv.sgst_amount)}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                      {formatINR(inv.grand_total)}
                    </td>
                    <td className="px-4 py-3 capitalize font-medium">
                      <span
                        className={
                          inv.payment_status === 'paid'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : inv.payment_status === 'refunded'
                              ? 'text-rose-600'
                              : 'text-amber-600'
                        }
                      >
                        {inv.payment_status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => handleReprint(inv.id)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                        >
                          <Printer className="h-3 w-3" /> Reprint
                        </button>
                        <button
                          onClick={() => exportInvoicePDF(inv)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                        >
                          <Download className="h-3 w-3" /> PDF
                        </button>
                        {inv.payment_status !== 'refunded' && (
                          <button
                            onClick={() => {
                              setRefundInv(inv);
                              setRefundAmount(String(inv.grand_total));
                            }}
                            className="inline-flex items-center gap-1 rounded border border-rose-200 px-2 py-1 text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400"
                          >
                            <RotateCcw className="h-3 w-3" /> Refund
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: CASHIER SHIFT & EOD SETTLEMENT */}
      {subTab === 'shift' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Active Cash Drawer & EOD Settlement
            </h3>

            {!currentShift ? (
              <div className="mt-4 space-y-3">
                <p className="text-xs text-slate-500">No shift is currently open. Enter opening cash float to begin.</p>
                <input
                  type="number"
                  value={openingCashInput}
                  onChange={(e) => setOpeningCashInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  disabled={busy}
                  onClick={openShift}
                  className="w-full min-h-[44px] rounded-lg bg-slate-900 text-xs font-semibold text-white dark:bg-emerald-600"
                >
                  Open Cashier Shift
                </button>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                    <div className="text-slate-500">Opening Float</div>
                    <div className="mt-1 font-mono text-base font-bold tabular-nums">{formatINR(currentShift.opening_cash)}</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                    <div className="text-slate-500">Expected Cash in Drawer</div>
                    <div className="mt-1 font-mono text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatINR(currentShift.opening_cash + currentShift.cash_sales)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                    <div className="text-slate-500">Cash Sales</div>
                    <div className="mt-1 font-mono text-sm font-semibold tabular-nums">{formatINR(currentShift.cash_sales)}</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                    <div className="text-slate-500">UPI + Card Sales</div>
                    <div className="mt-1 font-mono text-sm font-semibold tabular-nums">
                      {formatINR(currentShift.upi_sales + currentShift.card_sales)}
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <label className="block text-xs font-medium">Counted Closing Cash (₹)</label>
                  <input
                    type="number"
                    value={closingCashInput}
                    onChange={(e) => setClosingCashInput(e.target.value)}
                    placeholder={String(currentShift.opening_cash + currentShift.cash_sales)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                  <input
                    type="text"
                    value={shiftNotes}
                    onChange={(e) => setShiftNotes(e.target.value)}
                    placeholder="Handover remarks..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                  <button
                    disabled={busy || !closingCashInput}
                    onClick={closeShift}
                    className="w-full min-h-[44px] rounded-lg bg-slate-900 text-xs font-semibold text-white disabled:opacity-50 dark:bg-emerald-600"
                  >
                    Close Shift & Record EOD Settlement
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">Shift Settlement History</h3>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                  <tr>
                    <th className="py-2 pr-3">Cashier</th>
                    <th className="py-2 px-2 text-right">Opening</th>
                    <th className="py-2 px-2 text-right">Total Sales</th>
                    <th className="py-2 px-2 text-right">Closing</th>
                    <th className="py-2 pl-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {shiftHistory.map((sh) => (
                    <tr key={sh.id}>
                      <td className="py-2.5 pr-3 font-medium">{sh.cashier_name}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{formatINR(sh.opening_cash)}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold">{formatINR(sh.total_sales)}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                        {sh.closing_cash !== null ? formatINR(sh.closing_cash) : '—'}
                      </td>
                      <td className="py-2.5 pl-2 capitalize">{sh.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Refund Modal */}
      {refundInv && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-base font-bold">Process Refund · {refundInv.invoice_number}</h3>
            <div className="mt-3 space-y-3 text-xs">
              <div>
                <label className="block font-medium">Refund Amount (Max {formatINR(refundInv.grand_total)})</label>
                <input
                  type="number"
                  value={refundAmount}
                  onChange={(e) => setRefundAmount(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-medium">Reason</label>
                <input
                  type="text"
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="e.g. Overcharged / Cancelled order"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              {!['owner', 'manager', 'super_admin'].includes(user.role) && (
                <div>
                  <label className="block font-medium">Manager Approval PIN (Demo: 1234)</label>
                  <input
                    type="password"
                    value={refundPin}
                    onChange={(e) => setRefundPin(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              )}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setRefundInv(null)} className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs">
                Cancel
              </button>
              <button
                disabled={busy}
                onClick={handleRefund}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white"
              >
                Confirm Refund
              </button>
            </div>
          </div>
        </div>
      )}

      <ThermalPreviewModal job={previewJob} onClose={() => setPreviewJob(null)} />
    </div>
  );
}
