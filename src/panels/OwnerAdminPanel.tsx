import {
  CloudUpload,
  Database,
  Download,
  HardDriveDownload,
  Printer,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { formatINR } from '../i18n/translations.ts';
import { apiFetch } from '../lib/api.ts';
import type { Branch, Category, DiningTable, MenuItem, PrinterConfig } from '../types/index.ts';

interface AdminOverview {
  restaurant: {
    id: string;
    name: string;
    legal_name: string;
    gstin: string;
    fssai: string;
    phone: string;
    address: string;
    gst_rate: number;
    service_charge_rate: number;
    auto_round: number;
  };
  branches: Branch[];
  employees: { id: string; name: string; email: string; phone: string; role: string; branch_name: string; is_active: number }[];
  offers: { id: string; code: string; title: string; discount_type: string; discount_value: number; min_order_amount: number }[];
  customers: { id: string; name: string; phone: string; visits: number; total_spent: number; loyalty_points: number }[];
  expenses: { id: string; category: string; description: string; amount: number; payment_mode: string; expense_date: string }[];
  reservations: { id: string; table_code: string | null; customer_name: string; customer_phone: string; party_size: number; reserved_for: string; status: string }[];
  auditLogs: { id: string; user_name: string; action: string; entity_type: string; entity_id: string; created_at: string }[];
  backups: { filename: string; sizeBytes: number; createdAt: string }[];
  syncStatus: {
    localServerStatus: string;
    sqliteMode: string;
    cloudConfigured: boolean;
    cloudTarget: string;
    pendingCount: number;
    syncedCount: number;
    failedCount: number;
    lastSyncedAt: string | null;
  };
  dbInfo: { path: string; sizeBytes: number; walMode: string };
}

interface Props {
  branchId: string;
  onOpenCustomerQr: (tableCode: string, sessionToken?: string) => void;
}

export function OwnerAdminPanel({ branchId, onOpenCustomerQr }: Props) {
  const [tab, setTab] = useState<'menu' | 'tables_qr' | 'printers' | 'staff' | 'ops' | 'settings' | 'system'>('menu');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [tables, setTables] = useState<DiningTable[]>([]);
  const [printers, setPrinters] = useState<PrinterConfig[]>([]);
  const [qrPreview, setQrPreview] = useState<{ tableCode: string; tableName: string; qrUrl: string; dataUrl: string } | null>(null);
  const [testPrintOutput, setTestPrintOutput] = useState<string>('');
  const [toast, setToast] = useState('');

  // Forms
  const [menuForm, setMenuForm] = useState({ categoryId: '', name: '', price: '', costPrice: '', isVeg: true, department: 'Main Kitchen', description: '' });
  const [tableForm, setTableForm] = useState({ code: '', name: '', floorZone: 'Main Hall', capacity: '4' });
  const [printerForm, setPrinterForm] = useState({ name: '', department: 'Main Kitchen', role: 'kot' as 'kot' | 'bill', connectionType: 'spooler' as 'lan' | 'usb' | 'bluetooth' | 'spooler', host: '192.168.1.205', port: '9100', paperWidthMm: 80 as 58 | 80 });
  const [empForm, setEmpForm] = useState({ name: '', email: '', phone: '', role: 'captain' as 'manager' | 'cashier' | 'captain' | 'kitchen', password: '', pin: '' });
  const [expForm, setExpForm] = useState({ category: 'Raw Materials', description: '', amount: '', paymentMode: 'cash' as 'cash' | 'upi' | 'card' | 'bank_transfer' });
  const [resForm, setResForm] = useState({ tableId: '', customerName: '', customerPhone: '', partySize: '4', reservedFor: '2026-12-06 20:00', notes: '' });
  const [branchForm, setBranchForm] = useState({ name: '', code: '', address: '', phone: '' });
  const [settingsForm, setSettingsForm] = useState({ name: '', gstin: '', fssai: '', address: '', gstRate: '5', serviceChargeRate: '0', autoRound: true });

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  };

  const loadData = useCallback(async () => {
    const [ov, menuRes, tblRes, prtRes] = await Promise.all([
      apiFetch<AdminOverview>(`/api/admin/overview?branchId=${encodeURIComponent(branchId)}`),
      apiFetch<{ categories: Category[]; items: MenuItem[] }>(`/api/menu?branchId=${encodeURIComponent(branchId)}`),
      apiFetch<{ tables: DiningTable[] }>(`/api/tables?branchId=${encodeURIComponent(branchId)}`),
      apiFetch<{ printers: PrinterConfig[] }>(`/api/printers?branchId=${encodeURIComponent(branchId)}`),
    ]);
    setOverview(ov);
    setCategories(Array.isArray(menuRes?.categories) ? menuRes.categories : []);
    setMenuItems(Array.isArray(menuRes?.items) ? menuRes.items : []);
    setTables(Array.isArray(tblRes?.tables) ? tblRes.tables : []);
    setPrinters(Array.isArray(prtRes?.printers) ? prtRes.printers : []);
    if (ov.restaurant) {
      setSettingsForm({
        name: ov.restaurant.name,
        gstin: ov.restaurant.gstin,
        fssai: ov.restaurant.fssai,
        address: ov.restaurant.address,
        gstRate: String(ov.restaurant.gst_rate),
        serviceChargeRate: String(ov.restaurant.service_charge_rate),
        autoRound: Boolean(ov.restaurant.auto_round),
      });
    }
  }, [branchId]);

  useEffect(() => {
    loadData().catch(() => {});
  }, [loadData]);

  const addMenuItem = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/menu-items?branchId=${encodeURIComponent(branchId)}`, {
        method: 'POST',
        body: JSON.stringify({
          categoryId: menuForm.categoryId || categories[0]?.id,
          name: menuForm.name,
          price: Number(menuForm.price),
          costPrice: Number(menuForm.costPrice || 0),
          isVeg: menuForm.isVeg,
          department: menuForm.department,
          description: menuForm.description,
        }),
      });
      setMenuForm({ categoryId: '', name: '', price: '', costPrice: '', isVeg: true, department: 'Main Kitchen', description: '' });
      showToast('Menu dish added across POS & QR Menu.');
      await loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to add dish');
    }
  };

  const toggleItemAvailability = async (it: MenuItem) => {
    await apiFetch(`/api/menu-items/${it.id}?branchId=${encodeURIComponent(branchId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ isAvailable: !it.is_available }),
    });
    await loadData();
  };

  const addTable = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch(`/api/tables-admin?branchId=${encodeURIComponent(branchId)}`, {
      method: 'POST',
      body: JSON.stringify({
        code: tableForm.code,
        name: tableForm.name,
        floorZone: tableForm.floorZone,
        capacity: Number(tableForm.capacity),
      }),
    });
    setTableForm({ code: '', name: '', floorZone: 'Main Hall', capacity: '4' });
    showToast('New table added to floor plan.');
    await loadData();
  };

  const generateQr = async (tableId: string) => {
    const res = await apiFetch<{ tableCode: string; tableName: string; qrUrl: string; dataUrl: string }>(
      `/api/tables/${tableId}/qr?branchId=${encodeURIComponent(branchId)}`
    );
    setQrPreview(res);
  };

  const addPrinter = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch(`/api/printers?branchId=${encodeURIComponent(branchId)}`, {
      method: 'POST',
      body: JSON.stringify({
        name: printerForm.name,
        department: printerForm.department,
        role: printerForm.role,
        connectionType: printerForm.connectionType,
        host: printerForm.host,
        port: Number(printerForm.port),
        paperWidthMm: printerForm.paperWidthMm,
      }),
    });
    setPrinterForm({ ...printerForm, name: '' });
    showToast('Thermal printer registered.');
    await loadData();
  };

  const testPrint = async (printerId: string) => {
    const res = await apiFetch<{ status: string; error?: string; plainText: string }>(
      `/api/printers/${printerId}/test?branchId=${encodeURIComponent(branchId)}`,
      { method: 'POST' }
    );
    setTestPrintOutput(res.plainText);
    showToast(res.status === 'printed' ? 'Test ticket dispatched to thermal printer.' : `Printer error: ${res.error}`);
    await loadData();
  };

  const addEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/employees?branchId=${encodeURIComponent(branchId)}`, {
        method: 'POST',
        body: JSON.stringify({
          name: empForm.name,
          email: empForm.email,
          phone: empForm.phone,
          role: empForm.role,
          password: empForm.password,
          pin: empForm.pin || undefined,
        }),
      });
      setEmpForm({ name: '', email: '', phone: '', role: 'captain', password: '', pin: '' });
      showToast('Staff account created with hashed credentials.');
      await loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Employee creation failed');
    }
  };

  const addExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch(`/api/expenses?branchId=${encodeURIComponent(branchId)}`, {
      method: 'POST',
      body: JSON.stringify({
        category: expForm.category,
        description: expForm.description,
        amount: Number(expForm.amount),
        paymentMode: expForm.paymentMode,
      }),
    });
    setExpForm({ category: 'Raw Materials', description: '', amount: '', paymentMode: 'cash' });
    showToast('Expense logged.');
    await loadData();
  };

  const addReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch(`/api/reservations?branchId=${encodeURIComponent(branchId)}`, {
      method: 'POST',
      body: JSON.stringify({
        tableId: resForm.tableId || null,
        customerName: resForm.customerName,
        customerPhone: resForm.customerPhone,
        partySize: Number(resForm.partySize),
        reservedFor: resForm.reservedFor,
        notes: resForm.notes,
      }),
    });
    setResForm({ tableId: '', customerName: '', customerPhone: '', partySize: '4', reservedFor: '2026-12-06 20:00', notes: '' });
    showToast('Reservation confirmed.');
    await loadData();
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch(`/api/settings?branchId=${encodeURIComponent(branchId)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: settingsForm.name,
        gstin: settingsForm.gstin,
        fssai: settingsForm.fssai,
        address: settingsForm.address,
        gstRate: Number(settingsForm.gstRate),
        serviceChargeRate: Number(settingsForm.serviceChargeRate),
        autoRound: settingsForm.autoRound,
      }),
    });
    showToast('Restaurant GST & billing settings updated.');
    await loadData();
  };

  const addBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch(`/api/branches`, {
      method: 'POST',
      body: JSON.stringify(branchForm),
    });
    setBranchForm({ name: '', code: '', address: '', phone: '' });
    showToast('New restaurant branch added.');
    await loadData();
  };

  const triggerBackup = async () => {
    const res = await apiFetch<{ backup: { filename: string } }>(`/api/backups?branchId=${encodeURIComponent(branchId)}`, { method: 'POST' });
    showToast(`SQLite WAL backup saved: ${res.backup.filename}`);
    await loadData();
  };

  const triggerSync = async () => {
    const res = await apiFetch<{ message: string }>(`/api/sync/run?branchId=${encodeURIComponent(branchId)}`, { method: 'POST' });
    showToast(res.message);
    await loadData();
  };

  if (!overview) return <div className="py-12 text-center text-sm text-slate-500">Loading admin console...</div>;

  return (
    <div className="space-y-5">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg dark:bg-emerald-600">
          {toast}
        </div>
      )}

      {/* Admin Sub-tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit dark:bg-slate-800">
        {[
          ['menu', 'Menu & Dishes'],
          ['tables_qr', 'Tables & QR Codes'],
          ['printers', 'ESC/POS Printers'],
          ['staff', 'Employees & RBAC'],
          ['ops', 'Expenses & Reservations'],
          ['settings', 'Branches & GST Tax'],
          ['system', 'Backups, Sync & Audit'],
        ].map(([id, lbl]) => (
          <button
            key={id}
            onClick={() => setTab(id as typeof tab)}
            className={`rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap ${
              tab === id ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {/* MENU MANAGEMENT */}
      {tab === 'menu' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50">
                <tr>
                  <th className="px-4 py-3">Dish</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3 text-right">Price</th>
                  <th className="px-4 py-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {menuItems.map((it) => (
                  <tr key={it.id}>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900 dark:text-white">{it.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {it.category_name} · {it.is_veg ? 'Veg' : 'Non-Veg'}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-400">{it.department}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">{formatINR(it.price)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        onClick={() => toggleItemAvailability(it)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                          it.is_available
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                            : 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                        }`}
                      >
                        {it.is_available ? 'Available' : 'Sold Out (86)'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form onSubmit={addMenuItem} className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900 h-fit">
            <h3 className="font-display text-sm font-bold">Add Menu Dish</h3>
            <select
              value={menuForm.categoryId}
              onChange={(e) => setMenuForm({ ...menuForm, categoryId: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <input
              required
              placeholder="Dish Name"
              value={menuForm.name}
              onChange={(e) => setMenuForm({ ...menuForm, name: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                required
                type="number"
                placeholder="Selling Price (₹)"
                value={menuForm.price}
                onChange={(e) => setMenuForm({ ...menuForm, price: e.target.value })}
                className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="number"
                placeholder="Food Cost (₹)"
                value={menuForm.costPrice}
                onChange={(e) => setMenuForm({ ...menuForm, costPrice: e.target.value })}
                className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <select
                value={menuForm.department}
                onChange={(e) => setMenuForm({ ...menuForm, department: e.target.value })}
                className="rounded-lg border border-slate-200 px-2.5 py-2 dark:border-slate-700 dark:bg-slate-950"
              >
                <option>Main Kitchen</option>
                <option>Tandoor</option>
                <option>Beverages Bar</option>
              </select>
              <label className="flex items-center gap-2 px-2">
                <input type="checkbox" checked={menuForm.isVeg} onChange={(e) => setMenuForm({ ...menuForm, isVeg: e.target.checked })} />
                Vegetarian
              </label>
            </div>
            <textarea
              rows={2}
              placeholder="Menu description..."
              value={menuForm.description}
              onChange={(e) => setMenuForm({ ...menuForm, description: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
            <button type="submit" className="w-full min-h-[42px] rounded-lg bg-slate-900 text-xs font-semibold text-white dark:bg-emerald-600">
              Publish Dish
            </button>
          </form>
        </div>
      )}

      {/* TABLES & QR CODE GENERATOR */}
      {tab === 'tables_qr' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-sm font-bold">Table QR Codes & Floor Inventory</h3>
            <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {tables.map((t) => (
                <div key={t.id} className="flex items-center justify-between rounded-lg border border-slate-200 px-3.5 py-3 text-xs dark:border-slate-800">
                  <div>
                    <div className="font-mono font-bold text-slate-900 dark:text-white">
                      {t.code} · {t.name}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {t.floor_zone} · {t.capacity} seats · {t.status}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => generateQr(t.id)}
                      className="flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1.5 font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      <QrCode className="h-3.5 w-3.5" /> QR
                    </button>
                    <button
                      onClick={() => onOpenCustomerQr(t.code, t.active_session_token || undefined)}
                      className="rounded bg-slate-900 px-2.5 py-1.5 font-medium text-white dark:bg-emerald-600"
                    >
                      Open
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-4 space-y-4">
            {qrPreview && (
              <div className="rounded-xl border border-slate-200 bg-white p-5 text-center dark:border-slate-800 dark:bg-slate-900">
                <h4 className="font-display text-sm font-bold">
                  {qrPreview.tableName} ({qrPreview.tableCode}) QR
                </h4>
                <img src={qrPreview.dataUrl} alt={`QR Code for ${qrPreview.tableName}`} className="mx-auto mt-3 h-48 w-48 rounded-lg border border-slate-200 p-2 bg-white" />
                <p className="mt-2 break-all font-mono text-[10px] text-slate-500">{qrPreview.qrUrl}</p>
                <a
                  href={qrPreview.dataUrl}
                  download={`MyMenuOS_${qrPreview.tableCode}_QR.png`}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white dark:bg-emerald-600"
                >
                  <Download className="h-3.5 w-3.5" /> Download Table Tent QR
                </a>
              </div>
            )}

            <form onSubmit={addTable} className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="font-display text-sm font-bold">Add Floor Table</h3>
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  placeholder="Code (e.g. T9)"
                  value={tableForm.code}
                  onChange={(e) => setTableForm({ ...tableForm, code: e.target.value })}
                  className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  required
                  type="number"
                  placeholder="Seats"
                  value={tableForm.capacity}
                  onChange={(e) => setTableForm({ ...tableForm, capacity: e.target.value })}
                  className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <input
                required
                placeholder="Table Name (e.g. Table 09)"
                value={tableForm.name}
                onChange={(e) => setTableForm({ ...tableForm, name: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                required
                placeholder="Floor Zone (Main Hall / Garden)"
                value={tableForm.floorZone}
                onChange={(e) => setTableForm({ ...tableForm, floorZone: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <button type="submit" className="w-full min-h-[42px] rounded-lg bg-slate-900 text-xs font-semibold text-white dark:bg-emerald-600">
                Add Table
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ESC/POS THERMAL PRINTERS */}
      {tab === 'printers' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="font-display text-sm font-bold">Configured Kitchen & Billing Printers</h3>
              <p className="mt-1 text-xs text-slate-500">
                Supports 58mm & 80mm ESC/POS thermal units over LAN TCP (port 9100), USB/Bluetooth via Desktop Print Agent, or Local Spooler.
              </p>
              <div className="mt-4 space-y-2.5">
                {printers.map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 px-4 py-3 text-xs dark:border-slate-800">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">{p.name}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {p.role.toUpperCase()} · {p.department} · {p.paper_width_mm}mm · {p.connection_type.toUpperCase()}
                        {p.connection_type === 'lan' ? ` (${p.host}:${p.port})` : ''} · Status:{' '}
                        <span className={p.status === 'ready' ? 'text-emerald-600 font-semibold' : 'text-rose-600 font-semibold'}>
                          {p.status}
                        </span>
                      </div>
                      {p.last_error && <div className="mt-1 text-[11px] text-rose-600">{p.last_error}</div>}
                    </div>
                    <button
                      onClick={() => testPrint(p.id)}
                      className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      <Printer className="h-3.5 w-3.5" /> Test Print
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {testPrintOutput && (
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <h4 className="font-display text-xs font-bold">Last ESC/POS Test Output</h4>
                <pre className="mt-2 rounded-lg bg-slate-950 p-3 font-mono text-[11px] text-emerald-300 overflow-x-auto">
                  {testPrintOutput}
                </pre>
              </div>
            )}
          </div>

          <form onSubmit={addPrinter} className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900 h-fit">
            <h3 className="font-display text-sm font-bold">Register Thermal Printer</h3>
            <input
              required
              placeholder="Printer Name (e.g. Grill Station Epson TM-T82)"
              value={printerForm.name}
              onChange={(e) => setPrinterForm({ ...printerForm, name: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="grid grid-cols-2 gap-2 text-xs">
              <select
                value={printerForm.role}
                onChange={(e) => setPrinterForm({ ...printerForm, role: e.target.value as 'kot' | 'bill' })}
                className="rounded-lg border border-slate-200 px-2.5 py-2 dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="kot">Kitchen KOT</option>
                <option value="bill">Cashier Bill</option>
              </select>
              <select
                value={printerForm.paperWidthMm}
                onChange={(e) => setPrinterForm({ ...printerForm, paperWidthMm: Number(e.target.value) as 58 | 80 })}
                className="rounded-lg border border-slate-200 px-2.5 py-2 dark:border-slate-700 dark:bg-slate-950"
              >
                <option value={80}>80mm Roll</option>
                <option value={58}>58mm Roll</option>
              </select>
            </div>
            <input
              required
              placeholder="Department (Main Kitchen / Tandoor / Beverages Bar)"
              value={printerForm.department}
              onChange={(e) => setPrinterForm({ ...printerForm, department: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
            <select
              value={printerForm.connectionType}
              onChange={(e) => setPrinterForm({ ...printerForm, connectionType: e.target.value as typeof printerForm.connectionType })}
              className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="spooler">Local ESC/POS Spooler (Zero Hardware Required)</option>
              <option value="lan">LAN Ethernet (Raw TCP Port 9100)</option>
              <option value="usb">USB (Requires MyMenuOS Desktop Print Agent)</option>
              <option value="bluetooth">Bluetooth (Requires Desktop/Mobile Bridge)</option>
            </select>
            {printerForm.connectionType === 'lan' && (
              <div className="grid grid-cols-3 gap-2">
                <input
                  placeholder="LAN IP (192.168.1.201)"
                  value={printerForm.host}
                  onChange={(e) => setPrinterForm({ ...printerForm, host: e.target.value })}
                  className="col-span-2 rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  type="number"
                  value={printerForm.port}
                  onChange={(e) => setPrinterForm({ ...printerForm, port: e.target.value })}
                  className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            )}
            <button type="submit" className="w-full min-h-[42px] rounded-lg bg-slate-900 text-xs font-semibold text-white dark:bg-emerald-600">
              Save Printer
            </button>
          </form>
        </div>
      )}

      {/* STAFF & RBAC */}
      {tab === 'staff' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50">
                <tr>
                  <th className="px-4 py-3">Employee</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Branch</th>
                  <th className="px-4 py-3">Phone</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {overview.employees.map((e) => (
                  <tr key={e.id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold">{e.name}</div>
                      <div className="text-[11px] text-slate-500">{e.email}</div>
                    </td>
                    <td className="px-4 py-3 capitalize font-medium">{e.role}</td>
                    <td className="px-4 py-3 text-slate-500">{e.branch_name || 'All Branches'}</td>
                    <td className="px-4 py-3 font-mono text-slate-500">{e.phone || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form onSubmit={addEmployee} className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900 h-fit">
            <h3 className="flex items-center gap-1.5 font-display text-sm font-bold">
              <ShieldCheck className="h-4 w-4 text-emerald-600" /> Add Staff Member
            </h3>
            <input required placeholder="Full Name" value={empForm.name} onChange={(e) => setEmpForm({ ...empForm, name: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            <input required type="email" placeholder="Work Email" value={empForm.email} onChange={(e) => setEmpForm({ ...empForm, email: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            <input placeholder="Phone" value={empForm.phone} onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            <select value={empForm.role} onChange={(e) => setEmpForm({ ...empForm, role: e.target.value as typeof empForm.role })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950">
              <option value="captain">Captain</option>
              <option value="kitchen">Kitchen Staff</option>
              <option value="cashier">Cashier</option>
              <option value="manager">Manager</option>
            </select>
            <input required type="password" placeholder="Login Password (min 6 chars)" value={empForm.password} onChange={(e) => setEmpForm({ ...empForm, password: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            {empForm.role === 'manager' && (
              <input type="password" placeholder="4-digit Manager Approval PIN" value={empForm.pin} onChange={(e) => setEmpForm({ ...empForm, pin: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950" />
            )}
            <button type="submit" className="w-full min-h-[42px] rounded-lg bg-slate-900 text-xs font-semibold text-white dark:bg-emerald-600">
              Create Staff Account
            </button>
          </form>
        </div>
      )}

      {/* EXPENSES & RESERVATIONS */}
      {tab === 'ops' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-sm font-bold">Record Operating Expense</h3>
            <form onSubmit={addExpense} className="grid grid-cols-2 gap-2.5 text-xs">
              <input required placeholder="Category (Utilities/Produce)" value={expForm.category} onChange={(e) => setExpForm({ ...expForm, category: e.target.value })} className="rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950" />
              <input required type="number" placeholder="Amount (₹)" value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} className="rounded-lg border border-slate-200 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-950" />
              <input required placeholder="Description" value={expForm.description} onChange={(e) => setExpForm({ ...expForm, description: e.target.value })} className="col-span-2 rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950" />
              <button type="submit" className="col-span-2 min-h-[40px] rounded-lg bg-slate-900 font-semibold text-white dark:bg-emerald-600">
                Log Expense
              </button>
            </form>
            <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {overview.expenses.map((ex) => (
                <div key={ex.id} className="flex justify-between py-2">
                  <span>{ex.description} ({ex.category})</span>
                  <span className="font-mono font-semibold tabular-nums">{formatINR(ex.amount)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-sm font-bold">Table Reservations</h3>
            <form onSubmit={addReservation} className="grid grid-cols-2 gap-2.5 text-xs">
              <input required placeholder="Guest Name" value={resForm.customerName} onChange={(e) => setResForm({ ...resForm, customerName: e.target.value })} className="rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950" />
              <input required placeholder="Phone" value={resForm.customerPhone} onChange={(e) => setResForm({ ...resForm, customerPhone: e.target.value })} className="rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950" />
              <select value={resForm.tableId} onChange={(e) => setResForm({ ...resForm, tableId: e.target.value })} className="rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950">
                <option value="">Any Table</option>
                {tables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.code} ({t.capacity} seats)
                  </option>
                ))}
              </select>
              <input required placeholder="Date & Time (YYYY-MM-DD HH:MM)" value={resForm.reservedFor} onChange={(e) => setResForm({ ...resForm, reservedFor: e.target.value })} className="rounded-lg border border-slate-200 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-950" />
              <button type="submit" className="col-span-2 min-h-[40px] rounded-lg bg-slate-900 font-semibold text-white dark:bg-emerald-600">
                Book Reservation
              </button>
            </form>
            <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {overview.reservations.map((r) => (
                <div key={r.id} className="flex justify-between py-2">
                  <div>
                    <div className="font-semibold">{r.customer_name} ({r.party_size} guests)</div>
                    <div className="text-[11px] text-slate-500">{r.reserved_for} · Table {r.table_code || 'Unassigned'}</div>
                  </div>
                  <span className="capitalize text-emerald-700 dark:text-emerald-400">{r.status}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* BRANCHES & GST TAX SETTINGS */}
      {tab === 'settings' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <form onSubmit={saveSettings} className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-sm font-bold">Restaurant Profile & Indian GST Configuration</h3>
            <input value={settingsForm.name} onChange={(e) => setSettingsForm({ ...settingsForm, name: e.target.value })} placeholder="Restaurant Name" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            <div className="grid grid-cols-2 gap-2">
              <input value={settingsForm.gstin} onChange={(e) => setSettingsForm({ ...settingsForm, gstin: e.target.value })} placeholder="GSTIN" className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input value={settingsForm.fssai} onChange={(e) => setSettingsForm({ ...settingsForm, fssai: e.target.value })} placeholder="FSSAI License" className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input type="number" step="0.5" value={settingsForm.gstRate} onChange={(e) => setSettingsForm({ ...settingsForm, gstRate: e.target.value })} placeholder="Default GST %" className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input type="number" step="0.5" value={settingsForm.serviceChargeRate} onChange={(e) => setSettingsForm({ ...settingsForm, serviceChargeRate: e.target.value })} placeholder="Service Charge %" className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950" />
            </div>
            <input value={settingsForm.address} onChange={(e) => setSettingsForm({ ...settingsForm, address: e.target.value })} placeholder="Address" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            <button type="submit" className="min-h-[42px] rounded-lg bg-slate-900 px-5 text-xs font-semibold text-white dark:bg-emerald-600">
              Save GST & Invoice Settings
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-sm font-bold">Branches ({overview.branches.length})</h3>
            <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {overview.branches.map((b) => (
                <div key={b.id} className="py-2">
                  <div className="font-semibold">{b.name} ({b.code})</div>
                  <div className="text-[11px] text-slate-500">{b.address} · {b.phone}</div>
                </div>
              ))}
            </div>
            <form onSubmit={addBranch} className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 text-xs dark:border-slate-800">
              <input required placeholder="Branch Name" value={branchForm.name} onChange={(e) => setBranchForm({ ...branchForm, name: e.target.value })} className="rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950" />
              <input required placeholder="Code (e.g. KP-03)" value={branchForm.code} onChange={(e) => setBranchForm({ ...branchForm, code: e.target.value })} className="rounded-lg border border-slate-200 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-950" />
              <input placeholder="Address" value={branchForm.address} onChange={(e) => setBranchForm({ ...branchForm, address: e.target.value })} className="col-span-2 rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950" />
              <button type="submit" className="col-span-2 min-h-[40px] rounded-lg bg-slate-900 font-semibold text-white dark:bg-emerald-600">
                Add Branch
              </button>
            </form>
          </div>
        </div>
      )}

      {/* BACKUPS, OFFLINE SYNC & AUDIT LOGS */}
      {tab === 'system' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="flex items-center gap-2 font-display text-sm font-bold">
                <Database className="h-4 w-4 text-emerald-600" /> Local SQLite WAL & Cloud Sync
              </h3>
              <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                <div>Journal Mode: <span className="font-mono font-semibold text-slate-900 dark:text-white">{overview.syncStatus.sqliteMode}</span></div>
                <div>Local DB Size: <span className="font-mono tabular-nums">{(overview.dbInfo.sizeBytes / 1024).toFixed(1)} KB</span></div>
                <div>Cloud Target: <span className="text-slate-800 dark:text-slate-200">{overview.syncStatus.cloudTarget}</span></div>
                <div>Outbox Queue: <span className="font-mono tabular-nums">{overview.syncStatus.pendingCount} pending · {overview.syncStatus.syncedCount} synced</span></div>
              </div>
              <div className="flex gap-2 pt-2">
                <button onClick={triggerSync} className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white dark:bg-emerald-600">
                  <CloudUpload className="h-3.5 w-3.5" /> Sync Outbox
                </button>
                <button onClick={triggerBackup} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium dark:border-slate-700">
                  <HardDriveDownload className="h-3.5 w-3.5" /> Snapshot Backup
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h4 className="font-display text-sm font-bold">Local Database Backups ({overview.backups.length})</h4>
              <div className="mt-3 divide-y divide-slate-100 text-xs dark:divide-slate-800">
                {overview.backups.map((bk) => (
                  <div key={bk.filename} className="flex items-center justify-between py-2">
                    <div className="truncate pr-2">
                      <div className="font-mono text-[11px] font-medium truncate">{bk.filename}</div>
                      <div className="text-[11px] text-slate-500">{(bk.sizeBytes / 1024).toFixed(1)} KB</div>
                    </div>
                    <button
                      onClick={async () => {
                        const r = await apiFetch<{ message: string }>('/api/backups/verify', {
                          method: 'POST',
                          body: JSON.stringify({ filename: bk.filename }),
                        });
                        showToast(r.message);
                      }}
                      className="rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium dark:border-slate-700"
                    >
                      Verify
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-bold">Security & Activity Audit Trail</h3>
              <button onClick={loadData} className="p-1.5 text-slate-500 hover:text-slate-900">
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-3 max-h-[480px] divide-y divide-slate-100 overflow-y-auto text-xs dark:divide-slate-800">
              {overview.auditLogs.map((log) => (
                <div key={log.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">{log.action}</span>
                    <span className="text-slate-500"> · {log.user_name} · {log.entity_type}</span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 shrink-0">
                    {new Date(log.created_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
