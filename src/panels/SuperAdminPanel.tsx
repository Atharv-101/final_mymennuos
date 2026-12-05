import {
  Archive,
  Building2,
  CheckCircle2,
  FileText,
  LifeBuoy,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  Save,
  Server,
  Store,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { formatINR } from '../i18n/translations.ts';
import { apiFetch } from '../lib/api.ts';
import { exportReportToPDF } from '../lib/exports.ts';

interface Tenant {
  id: string;
  name: string;
  legal_name: string;
  gstin: string;
  fssai: string;
  phone: string;
  email: string;
  address: string;
  plan: 'starter_monthly' | 'pro_monthly' | 'pro_yearly' | 'enterprise_yearly';
  status: 'active' | 'trial' | 'suspended';
  trial_ends_at: string | null;
  subscription_expires_at: string | null;
  monthly_fee: number;
  features_json: string;
  gst_rate: number;
  service_charge_rate: number;
  auto_round: number;
  currency: string;
  branch_count: number;
  staff_count: number;
  printer_count: number;
  order_count?: number;
  saved_report_count?: number;
  gmv_total: number;
}

interface Ticket {
  id: string;
  restaurant_name: string;
  subject: string;
  priority: string;
  status: 'open' | 'in_progress' | 'resolved';
  message: string;
  created_at: string;
}

interface SuperOverview {
  metrics: {
    totalTenants: number;
    activeTenants: number;
    trialTenants: number;
    mrr: number;
    arr: number;
    softwareVersion: string;
    uptimeSeconds: number;
    memoryMb: number;
  };
  tenants: Tenant[];
  tickets: Ticket[];
}

interface BranchRow {
  id: string;
  name: string;
  code: string;
  address: string;
  phone: string;
  is_active: number;
}

interface UserRow {
  id: string;
  branch_id: string | null;
  name: string;
  email: string;
  phone: string;
  role: 'owner' | 'manager' | 'cashier' | 'captain' | 'kitchen';
  is_active: number;
}

interface MenuItemRow {
  id: string;
  name: string;
  description: string;
  price: number;
  cost_price: number;
  department: string;
  category_name?: string;
  is_veg: number;
  is_available: number;
  gst_rate: number;
}

interface TableRow {
  id: string;
  branch_name: string;
  code: string;
  name: string;
  floor_zone: string;
  capacity: number;
  status: 'available' | 'occupied' | 'preparing' | 'ready' | 'bill_requested' | 'reserved';
}

interface OrderRow {
  id: string;
  order_number: string;
  restaurant_name?: string;
  branch_name: string;
  table_name: string | null;
  order_type: string;
  source: string;
  customer_name: string;
  customer_phone: string;
  status: 'active' | 'billed' | 'cancelled';
  notes: string;
  invoice_number: string | null;
  billed_total: number;
  created_at: string;
}

interface SavedReportRow {
  id: string;
  restaurant_name?: string;
  branch_name?: string | null;
  title: string;
  report_type: string;
  date_from: string;
  date_to: string;
  summary_json: string;
  created_by_name: string;
  created_at: string;
}

interface TenantDetails {
  restaurant: Tenant;
  branches: BranchRow[];
  users: UserRow[];
  menuItems: MenuItemRow[];
  tables: TableRow[];
  orders: OrderRow[];
  savedReports: SavedReportRow[];
}

export function SuperAdminPanel() {
  const [data, setData] = useState<SuperOverview | null>(null);
  const [tab, setTab] = useState<'overview' | 'edit' | 'archives'>('overview');
  const [editSubTab, setEditSubTab] = useState<'identity' | 'branches' | 'staff' | 'menu' | 'tables' | 'orders'>('identity');
  const [selectedTenantId, setSelectedTenantId] = useState<string>('');
  const [details, setDetails] = useState<TenantDetails | null>(null);
  const [globalOrders, setGlobalOrders] = useState<OrderRow[]>([]);
  const [globalReports, setGlobalReports] = useState<SavedReportRow[]>([]);
  const [toast, setToast] = useState('');

  // Restaurant Identity + Billing + Subscription Edit Form
  const [restForm, setRestForm] = useState({
    name: '',
    legalName: '',
    gstin: '',
    fssai: '',
    phone: '',
    email: '',
    address: '',
    currency: 'INR',
    gstRate: '5',
    serviceChargeRate: '0',
    autoRound: true,
    plan: 'pro_yearly' as Tenant['plan'],
    status: 'active' as Tenant['status'],
    monthlyFee: '2499',
    trialEndsAt: '',
    subscriptionExpiresAt: '',
    features: {} as Record<string, boolean>,
  });

  // New branch under selected restaurant
  const [newBranch, setNewBranch] = useState({ name: '', code: '', address: '', phone: '' });

  // Inline password/pin resets keyed by userId
  const [userSecrets, setUserSecrets] = useState<Record<string, { password: string; pin: string }>>({});

  // Onboard new restaurant form
  const [form, setForm] = useState({
    name: '',
    legalName: '',
    email: '',
    phone: '',
    address: '',
    gstin: '',
    plan: 'pro_yearly' as Tenant['plan'],
    monthlyFee: '2999',
    status: 'trial' as 'active' | 'trial',
    ownerName: '',
    ownerPassword: '',
  });

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  };

  const loadData = useCallback(async () => {
    const res = await apiFetch<SuperOverview>('/api/super-admin/overview');
    setData(res);
    if (!selectedTenantId && res.tenants.length > 0) {
      setSelectedTenantId(res.tenants[0].id);
    }
  }, [selectedTenantId]);

  const loadTenantDetails = useCallback(async (tenantId: string) => {
    if (!tenantId) return;
    const res = await apiFetch<TenantDetails>(`/api/super-admin/tenants/${tenantId}/details`);
    setDetails(res);
    const r = res.restaurant;
    setRestForm({
      name: r.name || '',
      legalName: r.legal_name || '',
      gstin: r.gstin || '',
      fssai: r.fssai || '',
      phone: r.phone || '',
      email: r.email || '',
      address: r.address || '',
      currency: r.currency || 'INR',
      gstRate: String(r.gst_rate ?? 5),
      serviceChargeRate: String(r.service_charge_rate ?? 0),
      autoRound: Boolean(r.auto_round),
      plan: r.plan,
      status: r.status,
      monthlyFee: String(r.monthly_fee ?? 0),
      trialEndsAt: r.trial_ends_at || '',
      subscriptionExpiresAt: r.subscription_expires_at || '',
      features: JSON.parse(r.features_json || '{}') as Record<string, boolean>,
    });
  }, []);

  const loadGlobalArchives = useCallback(async () => {
    const [ordRes, repRes] = await Promise.all([
      apiFetch<{ orders: OrderRow[] }>('/api/orders/archive?allTenants=true'),
      apiFetch<{ reports: SavedReportRow[] }>('/api/reports/saved?allTenants=true'),
    ]);
    setGlobalOrders(ordRes.orders || []);
    setGlobalReports(repRes.reports || []);
  }, []);

  useEffect(() => {
    loadData().catch(() => {});
  }, [loadData]);

  useEffect(() => {
    if (tab === 'edit' && selectedTenantId) {
      loadTenantDetails(selectedTenantId).catch(() => {});
    }
    if (tab === 'archives') {
      loadGlobalArchives().catch(() => {});
    }
  }, [tab, selectedTenantId, loadTenantDetails, loadGlobalArchives]);

  const openEditorForTenant = (tenantId: string) => {
    setSelectedTenantId(tenantId);
    setTab('edit');
    setEditSubTab('identity');
  };

  const onboardTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/super-admin/tenants', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          monthlyFee: Number(form.monthlyFee),
        }),
      });
      setForm({
        name: '',
        legalName: '',
        email: '',
        phone: '',
        address: '',
        gstin: '',
        plan: 'pro_yearly',
        monthlyFee: '2999',
        status: 'trial',
        ownerName: '',
        ownerPassword: '',
      });
      showToast('Restaurant tenant onboarded with isolated workspace & Owner credentials.');
      await loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Onboarding failed');
    }
  };

  const updateTenantQuick = async (id: string, patch: Record<string, unknown>) => {
    await apiFetch(`/api/super-admin/tenants/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    showToast('Restaurant tenant updated.');
    await loadData();
  };

  const saveFullRestaurant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTenantId) return;
    try {
      await apiFetch(`/api/super-admin/tenants/${selectedTenantId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: restForm.name,
          legalName: restForm.legalName,
          gstin: restForm.gstin,
          fssai: restForm.fssai,
          phone: restForm.phone,
          email: restForm.email,
          address: restForm.address,
          currency: restForm.currency,
          gstRate: Number(restForm.gstRate),
          serviceChargeRate: Number(restForm.serviceChargeRate),
          autoRound: restForm.autoRound,
          plan: restForm.plan,
          status: restForm.status,
          monthlyFee: Number(restForm.monthlyFee),
          trialEndsAt: restForm.trialEndsAt || null,
          subscriptionExpiresAt: restForm.subscriptionExpiresAt || null,
          features: restForm.features,
        }),
      });
      showToast(`Saved all changes for "${restForm.name}" across the system.`);
      await Promise.all([loadData(), loadTenantDetails(selectedTenantId)]);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to save restaurant changes');
    }
  };

  const saveBranch = async (b: BranchRow) => {
    await apiFetch(`/api/super-admin/branches/${b.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: b.name,
        code: b.code,
        address: b.address,
        phone: b.phone,
        isActive: Boolean(b.is_active),
      }),
    });
    showToast(`Branch "${b.name}" updated.`);
    await Promise.all([loadData(), loadTenantDetails(selectedTenantId)]);
  };

  const addBranchToTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTenantId) return;
    await apiFetch(`/api/super-admin/tenants/${selectedTenantId}/branches`, {
      method: 'POST',
      body: JSON.stringify(newBranch),
    });
    setNewBranch({ name: '', code: '', address: '', phone: '' });
    showToast('New branch added to restaurant.');
    await Promise.all([loadData(), loadTenantDetails(selectedTenantId)]);
  };

  const saveUser = async (u: UserRow) => {
    const secrets = userSecrets[u.id] || { password: '', pin: '' };
    const payload: Record<string, unknown> = {
      name: u.name,
      email: u.email,
      phone: u.phone,
      role: u.role,
      branchId: u.branch_id,
      isActive: Boolean(u.is_active),
    };
    if (secrets.password.trim().length >= 6) payload.newPassword = secrets.password.trim();
    if (/^\d{4,6}$/.test(secrets.pin.trim())) payload.newPin = secrets.pin.trim();
    try {
      await apiFetch(`/api/super-admin/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setUserSecrets((prev) => ({ ...prev, [u.id]: { password: '', pin: '' } }));
      showToast(`Updated account "${u.name}".`);
      await loadTenantDetails(selectedTenantId);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to update user');
    }
  };

  const saveMenuItem = async (it: MenuItemRow) => {
    await apiFetch(`/api/super-admin/menu-items/${it.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: it.name,
        description: it.description,
        price: Number(it.price),
        costPrice: Number(it.cost_price),
        department: it.department,
        isVeg: Boolean(it.is_veg),
        isAvailable: Boolean(it.is_available),
        gstRate: Number(it.gst_rate),
      }),
    });
    showToast(`Menu item "${it.name}" saved.`);
    await loadTenantDetails(selectedTenantId);
  };

  const saveTable = async (tbl: TableRow) => {
    await apiFetch(`/api/super-admin/tables/${tbl.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: tbl.name,
        code: tbl.code,
        floorZone: tbl.floor_zone,
        capacity: Number(tbl.capacity),
        status: tbl.status,
      }),
    });
    showToast(`Table "${tbl.name}" saved.`);
    await loadTenantDetails(selectedTenantId);
  };

  const saveOrder = async (ord: OrderRow) => {
    await apiFetch(`/api/super-admin/orders/${ord.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        customerName: ord.customer_name,
        customerPhone: ord.customer_phone,
        status: ord.status,
        notes: ord.notes,
      }),
    });
    showToast(`Order ${ord.order_number} updated.`);
    await loadTenantDetails(selectedTenantId);
  };

  const updateTicket = async (id: string, status: 'open' | 'in_progress' | 'resolved') => {
    await apiFetch(`/api/super-admin/tickets/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await loadData();
  };

  const downloadArchivedReportPDF = async (repId: string) => {
    const res = await apiFetch<{
      report: {
        title: string;
        restaurant_name: string;
        date_from: string;
        date_to: string;
        summary: Record<string, number>;
        payload: { itemSales?: { name: string; category: string; qty: number; revenue: number }[] };
      };
    }>(`/api/reports/saved/${repId}`);
    const r = res.report;
    exportReportToPDF({
      title: `${r.restaurant_name} — ${r.title}`,
      subtitle: `Permanent Archived Report · Period: ${r.date_from} to ${r.date_to}`,
      kpis: [
        { label: 'Gross Sales', value: `Rs.${Number(r.summary.grossSales || r.summary.totalSales || 0).toFixed(2)}` },
        { label: 'Invoices', value: String(r.summary.invoiceCount || 0) },
        { label: 'Total GST', value: `Rs.${Number(r.summary.totalGst || 0).toFixed(2)}` },
        { label: 'Net Profit', value: `Rs.${Number(r.summary.netProfit || 0).toFixed(2)}` },
      ],
      tableTitle: 'Archived Dish Sales Snapshot',
      headers: ['Dish Name', 'Category', 'Qty Sold', 'Revenue (INR)'],
      rows: (r.payload.itemSales || []).map((i) => [i.name, i.category, i.qty, i.revenue.toFixed(2)]),
      filename: `${r.title.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`,
    });
  };

  if (!data) return <div className="py-12 text-center text-sm text-slate-500">Loading ATH Innovations SaaS Console...</div>;

  return (
    <div className="space-y-5">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg dark:bg-emerald-600">
          {toast}
        </div>
      )}

      {/* Top Navigation Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
          {[
            ['overview', 'Tenants & Overview', Building2],
            ['edit', 'Edit Everything (Master Editor)', Pencil],
            ['archives', 'Permanent Orders & Reports', Archive],
          ].map(([id, label, Icon]) => {
            const TabIcon = Icon as typeof Building2;
            return (
              <button
                key={id as string}
                onClick={() => setTab(id as typeof tab)}
                className={`flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-medium whitespace-nowrap ${
                  tab === id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <TabIcon className="h-3.5 w-3.5" />
                {label as string}
              </button>
            );
          })}
        </div>
      </div>

      {/* SaaS Revenue & Health KPIs */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500">Monthly Recurring (MRR)</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatINR(data.metrics.mrr)}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500">Annual Run Rate (ARR)</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums">{formatINR(data.metrics.arr)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500">Restaurant Tenants</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums">
            {data.metrics.activeTenants} <span className="text-sm font-normal text-slate-400">/ {data.metrics.totalTenants}</span>
          </div>
          <div className="text-[11px] text-slate-500">{data.metrics.trialTenants} in free trial</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500">Release Version</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums">v{data.metrics.softwareVersion}</div>
          <div className="text-[11px] text-slate-500">Web · Electron · Mobile</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500">Node Health</div>
          <div className="mt-1 flex items-center gap-1.5 font-mono text-lg font-bold tabular-nums">
            <Server className="h-4 w-4 text-emerald-600" />
            {data.metrics.memoryMb} MB
          </div>
          <div className="text-[11px] text-slate-500">Uptime {Math.floor(data.metrics.uptimeSeconds / 60)}m</div>
        </div>
      </div>

      {/* TAB 1: OVERVIEW & TENANTS */}
      {tab === 'overview' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="lg:col-span-8 space-y-5">
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
              <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                <h2 className="flex items-center gap-2 font-display text-sm font-bold">
                  <Building2 className="h-4 w-4" /> Onboarded Restaurants (Strict Tenant Isolation)
                </h2>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.tenants.map((t) => {
                  const features: Record<string, boolean> = JSON.parse(t.features_json || '{}');
                  return (
                    <div key={t.id} className="p-4 text-xs space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="font-display text-sm font-bold text-slate-900 dark:text-white">{t.name}</div>
                          <div className="mt-0.5 text-slate-500">
                            {t.legal_name} · {t.email} · {t.branch_count} branches · {t.staff_count} staff · {t.order_count ?? 0} orders ·{' '}
                            {t.saved_report_count ?? 0} archived reports
                          </div>
                          <div className="mt-1 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                            Plan: <span className="font-semibold">{t.plan}</span> · Fee: {formatINR(t.monthly_fee)}/mo · GMV:{' '}
                            {formatINR(t.gmv_total)} · Status:{' '}
                            <span
                              className={`font-semibold uppercase ${
                                t.status === 'active'
                                  ? 'text-emerald-600'
                                  : t.status === 'trial'
                                    ? 'text-amber-600'
                                    : 'text-rose-600'
                              }`}
                            >
                              {t.status}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            onClick={() => openEditorForTenant(t.id)}
                            className="flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                          >
                            <Pencil className="h-3.5 w-3.5" /> Edit Everything
                          </button>
                          {t.status !== 'active' && (
                            <button
                              onClick={() => updateTenantQuick(t.id, { status: 'active' })}
                              className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white"
                            >
                              <PlayCircle className="h-3.5 w-3.5" /> Activate
                            </button>
                          )}
                          {t.status !== 'suspended' && (
                            <button
                              onClick={() => updateTenantQuick(t.id, { status: 'suspended' })}
                              className="flex items-center gap-1 rounded-lg border border-rose-300 px-3 py-1.5 font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-400"
                            >
                              <PauseCircle className="h-3.5 w-3.5" /> Suspend
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
                        <span className="text-[11px] font-medium text-slate-500">Licensed Modules:</span>
                        {(['qr_ordering', 'inventory', 'multi_branch', 'kds', 'cloud_sync'] as const).map((flag) => (
                          <label key={flag} className="flex items-center gap-1.5 cursor-pointer text-[11px]">
                            <input
                              type="checkbox"
                              checked={Boolean(features[flag])}
                              onChange={(e) =>
                                updateTenantQuick(t.id, { features: { ...features, [flag]: e.target.checked } })
                              }
                            />
                            <span className="capitalize">{flag.replace('_', ' ')}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Support Tickets */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="flex items-center gap-2 font-display text-sm font-bold">
                <LifeBuoy className="h-4 w-4 text-amber-600" /> Customer Support Tickets
              </h3>
              <div className="mt-3 divide-y divide-slate-100 text-xs dark:divide-slate-800">
                {data.tickets.map((tkt) => (
                  <div key={tkt.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">{tkt.subject}</div>
                      <div className="mt-0.5 text-slate-500">
                        {tkt.restaurant_name} · Priority: <span className="uppercase font-medium">{tkt.priority}</span> · {tkt.message}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {tkt.status !== 'resolved' ? (
                        <button
                          onClick={() => updateTicket(tkt.id, 'resolved')}
                          className="flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 font-medium text-white dark:bg-emerald-600"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Resolve
                        </button>
                      ) : (
                        <span className="text-emerald-600 font-medium">Resolved</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <form onSubmit={onboardTenant} className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900 h-fit">
            <h3 className="flex items-center gap-1.5 font-display text-sm font-bold">
              <Plus className="h-4 w-4" /> Onboard New Restaurant
            </h3>
            <input required placeholder="Restaurant Brand Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            <input required placeholder="Legal Business Entity" value={form.legalName} onChange={(e) => setForm({ ...form, legalName: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            <input required placeholder="Owner Full Name" value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            <input required type="email" placeholder="Owner Login Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            <input required type="password" placeholder="Initial Owner Password" value={form.ownerPassword} onChange={(e) => setForm({ ...form, ownerPassword: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950" />
            <div className="grid grid-cols-2 gap-2 text-xs">
              <select value={form.plan} onChange={(e) => setForm({ ...form, plan: e.target.value as Tenant['plan'] })} className="rounded-lg border border-slate-200 px-2 py-2 dark:border-slate-700 dark:bg-slate-950">
                <option value="starter_monthly">Starter Monthly</option>
                <option value="pro_monthly">Pro Monthly</option>
                <option value="pro_yearly">Pro Yearly</option>
                <option value="enterprise_yearly">Enterprise Chain</option>
              </select>
              <input required type="number" placeholder="Monthly ₹" value={form.monthlyFee} onChange={(e) => setForm({ ...form, monthlyFee: e.target.value })} className="rounded-lg border border-slate-200 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-950" />
            </div>
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as 'active' | 'trial' })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950">
              <option value="trial">14-Day Free Trial</option>
              <option value="active">Active Paid License</option>
            </select>
            <button type="submit" className="w-full min-h-[44px] rounded-lg bg-slate-900 text-xs font-semibold text-white dark:bg-emerald-600">
              Provision Tenant Workspace
            </button>
          </form>
        </div>
      )}

      {/* TAB 2: MASTER SUPER ADMIN EDITOR (EDIT EVERYTHING) */}
      {tab === 'edit' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-slate-900">
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Super Admin Master Editor — Edit Restaurant Name, Branches, Staff, Menu, Tables & Orders
              </h2>
              <p className="text-xs text-slate-500">
                All changes persist permanently to SQLite WAL, write to the audit trail, and broadcast live to terminals.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-slate-500">Select Restaurant:</label>
              <select
                value={selectedTenantId}
                onChange={(e) => setSelectedTenantId(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {data.tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.status.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Sub-section selector */}
          <div className="flex flex-wrap gap-1.5">
            {[
              ['identity', 'Restaurant Name, Tax & Plan', Store],
              ['branches', `Branches (${details?.branches.length ?? 0})`, Building2],
              ['staff', `Staff & Owners (${details?.users.length ?? 0})`, Users],
              ['menu', `Menu & Prices (${details?.menuItems.length ?? 0})`, UtensilsCrossed],
              ['tables', `Tables (${details?.tables.length ?? 0})`, Building2],
              ['orders', `Orders (${details?.orders.length ?? 0})`, Archive],
            ].map(([id, label, Icon]) => {
              const SubIcon = Icon as typeof Store;
              return (
                <button
                  key={id as string}
                  onClick={() => setEditSubTab(id as typeof editSubTab)}
                  className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${
                    editSubTab === id
                      ? 'border-slate-900 bg-slate-900 text-white dark:border-emerald-600 dark:bg-emerald-600'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                  }`}
                >
                  <SubIcon className="h-3.5 w-3.5" />
                  {label as string}
                </button>
              );
            })}
          </div>

          {!details ? (
            <div className="py-12 text-center text-xs text-slate-500">Loading restaurant configuration...</div>
          ) : (
            <>
              {/* SUB-TAB 1: RESTAURANT IDENTITY, TAX & SUBSCRIPTION */}
              {editSubTab === 'identity' && (
                <form
                  onSubmit={saveFullRestaurant}
                  className="rounded-xl border border-slate-200 bg-white p-5 space-y-5 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300">Restaurant Name</label>
                      <input
                        required
                        value={restForm.name}
                        onChange={(e) => setRestForm({ ...restForm, name: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400">Legal Business Name</label>
                      <input
                        required
                        value={restForm.legalName}
                        onChange={(e) => setRestForm({ ...restForm, legalName: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400">Contact Email</label>
                      <input
                        required
                        type="email"
                        value={restForm.email}
                        onChange={(e) => setRestForm({ ...restForm, email: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400">Phone</label>
                      <input
                        value={restForm.phone}
                        onChange={(e) => setRestForm({ ...restForm, phone: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400">GSTIN</label>
                      <input
                        value={restForm.gstin}
                        onChange={(e) => setRestForm({ ...restForm, gstin: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400">FSSAI License</label>
                      <input
                        value={restForm.fssai}
                        onChange={(e) => setRestForm({ ...restForm, fssai: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>

                    <div className="md:col-span-2">
                      <label className="block font-medium text-slate-600 dark:text-slate-400">Full Address</label>
                      <input
                        value={restForm.address}
                        onChange={(e) => setRestForm({ ...restForm, address: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400">Currency</label>
                      <input
                        value={restForm.currency}
                        onChange={(e) => setRestForm({ ...restForm, currency: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400">GST Rate (%)</label>
                      <input
                        type="number"
                        step="0.5"
                        value={restForm.gstRate}
                        onChange={(e) => setRestForm({ ...restForm, gstRate: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400">Service Charge (%)</label>
                      <input
                        type="number"
                        step="0.5"
                        value={restForm.serviceChargeRate}
                        onChange={(e) => setRestForm({ ...restForm, serviceChargeRate: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div className="flex items-end pb-2">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={restForm.autoRound}
                          onChange={(e) => setRestForm({ ...restForm, autoRound: e.target.checked })}
                        />
                        <span>Auto-Round Final Invoice</span>
                      </label>
                    </div>

                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400">Subscription Plan</label>
                      <select
                        value={restForm.plan}
                        onChange={(e) => setRestForm({ ...restForm, plan: e.target.value as Tenant['plan'] })}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="starter_monthly">Starter Monthly</option>
                        <option value="pro_monthly">Pro Monthly</option>
                        <option value="pro_yearly">Pro Yearly</option>
                        <option value="enterprise_yearly">Enterprise Yearly</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400">License Status</label>
                      <select
                        value={restForm.status}
                        onChange={(e) => setRestForm({ ...restForm, status: e.target.value as Tenant['status'] })}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="active">Active</option>
                        <option value="trial">Trial</option>
                        <option value="suspended">Suspended</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400">Monthly Fee (₹)</label>
                      <input
                        type="number"
                        value={restForm.monthlyFee}
                        onChange={(e) => setRestForm({ ...restForm, monthlyFee: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">Enabled Feature Modules</div>
                    <div className="flex flex-wrap gap-4 text-xs">
                      {(['qr_ordering', 'inventory', 'multi_branch', 'kds', 'cloud_sync'] as const).map((flag) => (
                        <label key={flag} className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(restForm.features[flag])}
                            onChange={(e) =>
                              setRestForm({
                                ...restForm,
                                features: { ...restForm.features, [flag]: e.target.checked },
                              })
                            }
                          />
                          <span className="capitalize">{flag.replace('_', ' ')}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                    >
                      <Save className="h-4 w-4" /> Save All Restaurant Settings
                    </button>
                  </div>
                </form>
              )}

              {/* SUB-TAB 2: BRANCHES */}
              {editSubTab === 'branches' && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
                    <h3 className="font-display text-sm font-bold">Edit Restaurant Branches</h3>
                    {details.branches.map((b, idx) => (
                      <div key={b.id} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 p-3 text-xs md:grid-cols-12 dark:border-slate-800">
                        <input
                          value={b.name}
                          onChange={(e) => {
                            const next = [...details.branches];
                            next[idx] = { ...b, name: e.target.value };
                            setDetails({ ...details, branches: next });
                          }}
                          placeholder="Branch Name"
                          className="md:col-span-3 rounded border border-slate-200 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                        />
                        <input
                          value={b.code}
                          onChange={(e) => {
                            const next = [...details.branches];
                            next[idx] = { ...b, code: e.target.value };
                            setDetails({ ...details, branches: next });
                          }}
                          placeholder="Code"
                          className="md:col-span-2 rounded border border-slate-200 px-2.5 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                        />
                        <input
                          value={b.address}
                          onChange={(e) => {
                            const next = [...details.branches];
                            next[idx] = { ...b, address: e.target.value };
                            setDetails({ ...details, branches: next });
                          }}
                          placeholder="Address"
                          className="md:col-span-3 rounded border border-slate-200 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                        />
                        <input
                          value={b.phone}
                          onChange={(e) => {
                            const next = [...details.branches];
                            next[idx] = { ...b, phone: e.target.value };
                            setDetails({ ...details, branches: next });
                          }}
                          placeholder="Phone"
                          className="md:col-span-2 rounded border border-slate-200 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                        />
                        <button
                          onClick={() => saveBranch(b)}
                          className="md:col-span-2 flex items-center justify-center gap-1 rounded bg-slate-900 px-3 py-1.5 font-semibold text-white dark:bg-emerald-600"
                        >
                          <Save className="h-3.5 w-3.5" /> Save
                        </button>
                      </div>
                    ))}
                  </div>

                  <form
                    onSubmit={addBranchToTenant}
                    className="rounded-xl border border-slate-200 bg-white p-5 grid grid-cols-1 gap-2 text-xs md:grid-cols-12 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="md:col-span-12 font-display text-sm font-bold mb-1">Add New Branch</div>
                    <input required placeholder="Branch Name" value={newBranch.name} onChange={(e) => setNewBranch({ ...newBranch, name: e.target.value })} className="md:col-span-3 rounded border border-slate-200 px-2.5 py-2 dark:border-slate-700 dark:bg-slate-950" />
                    <input required placeholder="Code (e.g. BR-03)" value={newBranch.code} onChange={(e) => setNewBranch({ ...newBranch, code: e.target.value })} className="md:col-span-2 rounded border border-slate-200 px-2.5 py-2 font-mono dark:border-slate-700 dark:bg-slate-950" />
                    <input placeholder="Address" value={newBranch.address} onChange={(e) => setNewBranch({ ...newBranch, address: e.target.value })} className="md:col-span-3 rounded border border-slate-200 px-2.5 py-2 dark:border-slate-700 dark:bg-slate-950" />
                    <input placeholder="Phone" value={newBranch.phone} onChange={(e) => setNewBranch({ ...newBranch, phone: e.target.value })} className="md:col-span-2 rounded border border-slate-200 px-2.5 py-2 dark:border-slate-700 dark:bg-slate-950" />
                    <button type="submit" className="md:col-span-2 rounded bg-emerald-600 px-3 py-2 font-semibold text-white">
                      + Add Branch
                    </button>
                  </form>
                </div>
              )}

              {/* SUB-TAB 3: STAFF & OWNERS */}
              {editSubTab === 'staff' && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
                  <h3 className="font-display text-sm font-bold">Edit Staff & Owner Accounts (Including Password / PIN Reset)</h3>
                  {details.users.map((u, idx) => {
                    const sec = userSecrets[u.id] || { password: '', pin: '' };
                    return (
                      <div key={u.id} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 p-3 text-xs md:grid-cols-12 dark:border-slate-800">
                        <input
                          value={u.name}
                          onChange={(e) => {
                            const next = [...details.users];
                            next[idx] = { ...u, name: e.target.value };
                            setDetails({ ...details, users: next });
                          }}
                          className="md:col-span-2 rounded border border-slate-200 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                        />
                        <input
                          value={u.email}
                          onChange={(e) => {
                            const next = [...details.users];
                            next[idx] = { ...u, email: e.target.value };
                            setDetails({ ...details, users: next });
                          }}
                          className="md:col-span-3 rounded border border-slate-200 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                        />
                        <select
                          value={u.role}
                          onChange={(e) => {
                            const next = [...details.users];
                            next[idx] = { ...u, role: e.target.value as UserRow['role'] };
                            setDetails({ ...details, users: next });
                          }}
                          className="md:col-span-2 rounded border border-slate-200 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                        >
                          <option value="owner">Owner</option>
                          <option value="manager">Manager</option>
                          <option value="cashier">Cashier</option>
                          <option value="captain">Captain</option>
                          <option value="kitchen">Kitchen</option>
                        </select>
                        <input
                          type="password"
                          placeholder="Reset Password (opt)"
                          value={sec.password}
                          onChange={(e) => setUserSecrets((p) => ({ ...p, [u.id]: { ...sec, password: e.target.value } }))}
                          className="md:col-span-2 rounded border border-slate-200 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                        />
                        <input
                          placeholder="PIN (4-6d)"
                          value={sec.pin}
                          onChange={(e) => setUserSecrets((p) => ({ ...p, [u.id]: { ...sec, pin: e.target.value } }))}
                          className="md:col-span-1 rounded border border-slate-200 px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                        />
                        <label className="md:col-span-1 flex items-center gap-1">
                          <input
                            type="checkbox"
                            checked={Boolean(u.is_active)}
                            onChange={(e) => {
                              const next = [...details.users];
                              next[idx] = { ...u, is_active: e.target.checked ? 1 : 0 };
                              setDetails({ ...details, users: next });
                            }}
                          />
                          Act
                        </label>
                        <button
                          onClick={() => saveUser(u)}
                          className="md:col-span-1 rounded bg-slate-900 px-2 py-1.5 font-semibold text-white dark:bg-emerald-600"
                        >
                          Save
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* SUB-TAB 4: MENU & PRICING */}
              {editSubTab === 'menu' && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2.5 dark:border-slate-800 dark:bg-slate-900">
                  <h3 className="font-display text-sm font-bold">Edit Menu Dishes, Pricing, GST & Availability</h3>
                  {details.menuItems.map((it, idx) => (
                    <div key={it.id} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 p-2.5 text-xs md:grid-cols-12 items-center dark:border-slate-800">
                      <input
                        value={it.name}
                        onChange={(e) => {
                          const next = [...details.menuItems];
                          next[idx] = { ...it, name: e.target.value };
                          setDetails({ ...details, menuItems: next });
                        }}
                        className="md:col-span-4 rounded border border-slate-200 px-2 py-1.5 font-medium dark:border-slate-700 dark:bg-slate-950"
                      />
                      <input
                        type="number"
                        value={it.price}
                        onChange={(e) => {
                          const next = [...details.menuItems];
                          next[idx] = { ...it, price: Number(e.target.value) };
                          setDetails({ ...details, menuItems: next });
                        }}
                        className="md:col-span-2 rounded border border-slate-200 px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                        title="Selling Price (INR)"
                      />
                      <input
                        value={it.department}
                        onChange={(e) => {
                          const next = [...details.menuItems];
                          next[idx] = { ...it, department: e.target.value };
                          setDetails({ ...details, menuItems: next });
                        }}
                        className="md:col-span-2 rounded border border-slate-200 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                      />
                      <label className="md:col-span-1 flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={Boolean(it.is_veg)}
                          onChange={(e) => {
                            const next = [...details.menuItems];
                            next[idx] = { ...it, is_veg: e.target.checked ? 1 : 0 };
                            setDetails({ ...details, menuItems: next });
                          }}
                        />
                        Veg
                      </label>
                      <label className="md:col-span-1 flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={Boolean(it.is_available)}
                          onChange={(e) => {
                            const next = [...details.menuItems];
                            next[idx] = { ...it, is_available: e.target.checked ? 1 : 0 };
                            setDetails({ ...details, menuItems: next });
                          }}
                        />
                        Live
                      </label>
                      <button
                        onClick={() => saveMenuItem(it)}
                        className="md:col-span-2 rounded bg-slate-900 px-3 py-1.5 font-semibold text-white dark:bg-emerald-600"
                      >
                        Save Dish
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* SUB-TAB 5: TABLES */}
              {editSubTab === 'tables' && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2.5 dark:border-slate-800 dark:bg-slate-900">
                  <h3 className="font-display text-sm font-bold">Edit Dining Tables & Floor Zones</h3>
                  {details.tables.map((tbl, idx) => (
                    <div key={tbl.id} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 p-2.5 text-xs md:grid-cols-12 items-center dark:border-slate-800">
                      <input
                        value={tbl.code}
                        onChange={(e) => {
                          const next = [...details.tables];
                          next[idx] = { ...tbl, code: e.target.value };
                          setDetails({ ...details, tables: next });
                        }}
                        className="md:col-span-2 rounded border border-slate-200 px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                      />
                      <input
                        value={tbl.name}
                        onChange={(e) => {
                          const next = [...details.tables];
                          next[idx] = { ...tbl, name: e.target.value };
                          setDetails({ ...details, tables: next });
                        }}
                        className="md:col-span-3 rounded border border-slate-200 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                      />
                      <input
                        value={tbl.floor_zone}
                        onChange={(e) => {
                          const next = [...details.tables];
                          next[idx] = { ...tbl, floor_zone: e.target.value };
                          setDetails({ ...details, tables: next });
                        }}
                        className="md:col-span-2 rounded border border-slate-200 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                      />
                      <input
                        type="number"
                        value={tbl.capacity}
                        onChange={(e) => {
                          const next = [...details.tables];
                          next[idx] = { ...tbl, capacity: Number(e.target.value) };
                          setDetails({ ...details, tables: next });
                        }}
                        className="md:col-span-1 rounded border border-slate-200 px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                      />
                      <select
                        value={tbl.status}
                        onChange={(e) => {
                          const next = [...details.tables];
                          next[idx] = { ...tbl, status: e.target.value as TableRow['status'] };
                          setDetails({ ...details, tables: next });
                        }}
                        className="md:col-span-2 rounded border border-slate-200 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="available">Available</option>
                        <option value="occupied">Occupied</option>
                        <option value="preparing">Preparing</option>
                        <option value="ready">Ready</option>
                        <option value="bill_requested">Bill Requested</option>
                        <option value="reserved">Reserved</option>
                      </select>
                      <button
                        onClick={() => saveTable(tbl)}
                        className="md:col-span-2 rounded bg-slate-900 px-3 py-1.5 font-semibold text-white dark:bg-emerald-600"
                      >
                        Save Table
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* SUB-TAB 6: ORDERS */}
              {editSubTab === 'orders' && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2.5 dark:border-slate-800 dark:bg-slate-900">
                  <h3 className="font-display text-sm font-bold">Edit Persisted Orders (Customer Info, Status & Notes)</h3>
                  {details.orders.map((ord, idx) => (
                    <div key={ord.id} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 p-2.5 text-xs md:grid-cols-12 items-center dark:border-slate-800">
                      <div className="md:col-span-2">
                        <div className="font-mono font-bold">{ord.order_number}</div>
                        <div className="text-[10px] text-slate-500">{ord.table_name || ord.order_type} · {formatINR(ord.billed_total)}</div>
                      </div>
                      <input
                        value={ord.customer_name}
                        onChange={(e) => {
                          const next = [...details.orders];
                          next[idx] = { ...ord, customer_name: e.target.value };
                          setDetails({ ...details, orders: next });
                        }}
                        placeholder="Customer Name"
                        className="md:col-span-3 rounded border border-slate-200 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                      />
                      <input
                        value={ord.notes}
                        onChange={(e) => {
                          const next = [...details.orders];
                          next[idx] = { ...ord, notes: e.target.value };
                          setDetails({ ...details, orders: next });
                        }}
                        placeholder="Order Notes"
                        className="md:col-span-3 rounded border border-slate-200 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                      />
                      <select
                        value={ord.status}
                        onChange={(e) => {
                          const next = [...details.orders];
                          next[idx] = { ...ord, status: e.target.value as OrderRow['status'] };
                          setDetails({ ...details, orders: next });
                        }}
                        className="md:col-span-2 rounded border border-slate-200 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="active">Active</option>
                        <option value="billed">Billed</option>
                        <option value="cancelled">Cancelled</option>
                      </select>
                      <button
                        onClick={() => saveOrder(ord)}
                        className="md:col-span-2 rounded bg-slate-900 px-3 py-1.5 font-semibold text-white dark:bg-emerald-600"
                      >
                        Save Order
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 3: PLATFORM-WIDE PERMANENT ORDERS & SAVED REPORTS */}
      {tab === 'archives' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 px-5 py-3.5 font-display text-sm font-bold dark:border-slate-800">
              Permanently Stored Reports ({globalReports.length})
            </div>
            <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {globalReports.length === 0 ? (
                <div className="p-6 text-center text-slate-500">No archived reports yet. Save a report from the Reports panel or close a cashier shift.</div>
              ) : (
                globalReports.map((r) => {
                  const s = JSON.parse(r.summary_json || '{}') as { grossSales?: number; totalSales?: number; invoiceCount?: number };
                  return (
                    <div key={r.id} className="flex items-center justify-between gap-3 p-4">
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-white">{r.title}</div>
                        <div className="mt-0.5 text-slate-500">
                          {r.restaurant_name} · {r.date_from} to {r.date_to} · by {r.created_by_name}
                        </div>
                        <div className="mt-1 font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                          Sales: {formatINR(Number(s.grossSales ?? s.totalSales ?? 0))} · {r.report_type.toUpperCase()}
                        </div>
                      </div>
                      <button
                        onClick={() => downloadArchivedReportPDF(r.id)}
                        className="flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                      >
                        <FileText className="h-3.5 w-3.5" /> PDF
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 px-5 py-3.5 font-display text-sm font-bold dark:border-slate-800">
              Permanently Stored Orders Ledger ({globalOrders.length})
            </div>
            <div className="max-h-[540px] overflow-y-auto divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {globalOrders.map((o) => (
                <div key={o.id} className="flex items-center justify-between gap-3 p-3.5">
                  <div>
                    <div className="font-mono font-bold text-slate-900 dark:text-white">
                      {o.order_number}{' '}
                      <span className="font-sans font-normal text-slate-500">· {o.restaurant_name}</span>
                    </div>
                    <div className="mt-0.5 text-slate-500">
                      {o.customer_name || 'Walk-in'} · {o.table_name || o.order_type} · {new Date(o.created_at).toLocaleString('en-IN')}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono font-bold tabular-nums">{formatINR(Number(o.billed_total || 0))}</div>
                    <div className="text-[10px] uppercase font-semibold text-slate-500">{o.status}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
