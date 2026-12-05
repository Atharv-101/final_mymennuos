import { Archive, BookmarkPlus, Download, FileSpreadsheet, FileText, History, Printer, Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatINR } from '../i18n/translations.ts';
import { apiFetch } from '../lib/api.ts';
import { exportReportToPDF, exportRowsToCSV, exportRowsToExcel } from '../lib/exports.ts';

interface ComprehensiveReport {
  range: { from: string; to: string };
  summary: {
    grossSales: number;
    netSales: number;
    invoiceCount: number;
    avgOrderValue: number;
    totalDiscounts: number;
    totalRefunds: number;
    totalCgst: number;
    totalSgst: number;
    totalGst: number;
    totalServiceCharge: number;
    totalExpenses: number;
    estimatedFoodCost: number;
    foodCostPct: number;
    netProfit: number;
    totalStockValue: number;
  };
  dailySales: { date: string; sales: number; orders: number; tax: number }[];
  hourlySales: { hour: string; sales: number; orders: number }[];
  paymentBreakdown: { method: string; amount: number }[];
  itemSales: { name: string; category: string; qty: number; revenue: number }[];
  categorySales: { category: string; revenue: number; qty: number }[];
  tableRevenue: { table: string; orders: number; revenue: number }[];
  captainPerformance: { captain: string; orders: number; revenue: number }[];
  branchPerformance: { branch: string; orders: number; revenue: number }[];
  cancelledItems: { item_name: string; quantity: number; unit_price: number; cancel_reason: string; cancelled_by: string; created_at: string }[];
  expenses: { id: string; category: string; description: string; amount: number; payment_mode: string; expense_date: string }[];
  stockValuation: { name: string; unit: string; current_stock: number; unit_cost: number; value: number }[];
  customers: { name: string; phone: string; visits: number; total_spent: number; loyalty_points: number }[];
}

interface SavedReportItem {
  id: string;
  title: string;
  report_type: string;
  date_from: string;
  date_to: string;
  summary_json: string;
  created_by_name: string;
  created_at: string;
  branch_name?: string | null;
}

interface ArchivedOrder {
  id: string;
  order_number: string;
  branch_name: string;
  table_name: string | null;
  order_type: string;
  source: string;
  captain_name: string | null;
  customer_name: string;
  status: string;
  invoice_number: string | null;
  billed_total: number;
  items_subtotal: number;
  payment_status: string | null;
  created_at: string;
  items: { id: string; item_name: string; quantity: number; unit_price: number; status: string }[];
}

const CHART_COLORS = ['#0f172a', '#059669', '#d97706', '#2563eb', '#7c3aed', '#e11d48'];

interface Props {
  branchId: string;
}

export function ReportsPanel({ branchId }: Props) {
  const [from, setFrom] = useState(() => new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10));
  const [to, setTo] = useState(() => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));
  const [allBranches, setAllBranches] = useState(false);
  const [section, setSection] = useState<'sales' | 'items' | 'gst_pnl' | 'operations' | 'saved_reports' | 'order_archive'>('sales');
  const [report, setReport] = useState<ComprehensiveReport | null>(null);
  const [savedReports, setSavedReports] = useState<SavedReportItem[]>([]);
  const [archivedOrders, setArchivedOrders] = useState<ArchivedOrder[]>([]);
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatus, setOrderStatus] = useState('');
  const [savingReport, setSavingReport] = useState(false);
  const [toast, setToast] = useState('');

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const loadReport = useCallback(async () => {
    const res = await apiFetch<ComprehensiveReport>(
      `/api/reports/comprehensive?branchId=${encodeURIComponent(branchId)}&from=${from}&to=${to}&allBranches=${allBranches}`
    );
    setReport(res);
  }, [branchId, from, to, allBranches]);

  const loadSavedReports = useCallback(async () => {
    const res = await apiFetch<{ reports: SavedReportItem[] }>(`/api/reports/saved?branchId=${encodeURIComponent(branchId)}`);
    setSavedReports(res.reports || []);
  }, [branchId]);

  const loadOrderArchive = useCallback(async () => {
    const params = new URLSearchParams({
      branchId,
      from,
      to,
      allBranches: String(allBranches),
    });
    if (orderStatus) params.set('status', orderStatus);
    if (orderSearch.trim()) params.set('search', orderSearch.trim());
    const res = await apiFetch<{ orders: ArchivedOrder[] }>(`/api/orders/archive?${params.toString()}`);
    setArchivedOrders(res.orders || []);
  }, [branchId, from, to, allBranches, orderStatus, orderSearch]);

  useEffect(() => {
    loadReport().catch(() => {});
    loadSavedReports().catch(() => {});
  }, [loadReport, loadSavedReports]);

  useEffect(() => {
    if (section === 'order_archive') {
      loadOrderArchive().catch(() => {});
    }
  }, [section, loadOrderArchive]);

  const handleSaveReportPermanently = async () => {
    setSavingReport(true);
    try {
      const title = `Financial & Sales Archive (${from} to ${to})`;
      await apiFetch(`/api/reports/saved?branchId=${encodeURIComponent(branchId)}`, {
        method: 'POST',
        body: JSON.stringify({
          title,
          reportType: 'comprehensive',
          from,
          to,
          allBranches,
        }),
      });
      await loadSavedReports();
      showToast('Report snapshot permanently archived in SQLite WAL database.');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to archive report');
    } finally {
      setSavingReport(false);
    }
  };

  const handleExportSavedPDF = async (repId: string) => {
    const res = await apiFetch<{
      report: {
        title: string;
        date_from: string;
        date_to: string;
        summary: Record<string, number>;
        payload: { itemSales?: { name: string; category: string; qty: number; revenue: number }[] };
      };
    }>(`/api/reports/saved/${repId}`);
    const r = res.report;
    exportReportToPDF({
      title: r.title,
      subtitle: `Permanent Archived Report · Period: ${r.date_from} to ${r.date_to}`,
      kpis: [
        { label: 'Gross Sales', value: `Rs.${Number(r.summary.grossSales ?? r.summary.totalSales ?? 0).toFixed(2)}` },
        { label: 'Invoices', value: String(r.summary.invoiceCount || 0) },
        { label: 'Total GST', value: `Rs.${Number(r.summary.totalGst || 0).toFixed(2)}` },
        { label: 'Net Profit', value: `Rs.${Number(r.summary.netProfit || 0).toFixed(2)}` },
      ],
      tableTitle: 'Archived Dish Sales',
      headers: ['Dish Name', 'Category', 'Qty Sold', 'Revenue (INR)'],
      rows: (r.payload.itemSales || []).map((i) => [i.name, i.category, i.qty, i.revenue.toFixed(2)]),
      filename: `${r.title.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`,
    });
  };

  if (!report) {
    return <div className="py-16 text-center text-sm text-slate-500">Generating financial analytics...</div>;
  }

  const handleExportPDF = () => {
    exportReportToPDF({
      title: 'MyMenuOS Sales, GST & Profit/Loss Report',
      subtitle: `Period: ${report.range.from} to ${report.range.to}`,
      kpis: [
        { label: 'Gross Sales', value: `Rs.${report.summary.grossSales.toFixed(2)}` },
        { label: 'Invoices', value: String(report.summary.invoiceCount) },
        { label: 'Total GST (CGST+SGST)', value: `Rs.${report.summary.totalGst.toFixed(2)}` },
        { label: 'Total Expenses', value: `Rs.${report.summary.totalExpenses.toFixed(2)}` },
        { label: 'Est. Food Cost', value: `Rs.${report.summary.estimatedFoodCost.toFixed(2)} (${report.summary.foodCostPct}%)` },
        { label: 'Net Profit', value: `Rs.${report.summary.netProfit.toFixed(2)}` },
      ],
      tableTitle: 'Top Selling Dishes',
      headers: ['Dish Name', 'Category', 'Qty Sold', 'Revenue (INR)'],
      rows: report.itemSales.map((i) => [i.name, i.category, i.qty, i.revenue.toFixed(2)]),
      filename: `MyMenuOS_Report_${from}_to_${to}.pdf`,
    });
  };

  const handleExportExcel = () => {
    exportRowsToExcel(`MyMenuOS_Analytics_${from}_to_${to}.xlsx`, [
      {
        name: 'Daily Sales',
        rows: report.dailySales.map((d) => ({ Date: d.date, Orders: d.orders, Sales_INR: d.sales, GST_INR: d.tax })),
      },
      {
        name: 'Item Sales',
        rows: report.itemSales.map((i) => ({ Item: i.name, Category: i.category, Qty: i.qty, Revenue_INR: i.revenue })),
      },
      {
        name: 'Captain Performance',
        rows: report.captainPerformance.map((c) => ({ Captain: c.captain, Orders: c.orders, Revenue_INR: c.revenue })),
      },
      {
        name: 'Stock Valuation',
        rows: report.stockValuation.map((s) => ({
          Ingredient: s.name,
          Stock: s.current_stock,
          Unit: s.unit,
          Rate_INR: s.unit_cost,
          Value_INR: s.value,
        })),
      },
    ]);
  };

  const handleExportCSV = () => {
    exportRowsToCSV(
      `MyMenuOS_ItemSales_${from}_${to}.csv`,
      ['Item', 'Category', 'Quantity', 'Revenue (INR)'],
      report.itemSales.map((i) => [i.name, i.category, i.qty, i.revenue.toFixed(2)])
    );
  };

  return (
    <div className="space-y-5">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg dark:bg-emerald-600">
          {toast}
        </div>
      )}

      {/* Filter & Export Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="rounded-lg border border-slate-200 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-950"
          />
          <span className="text-slate-400">to</span>
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="rounded-lg border border-slate-200 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-950"
          />
          <label className="flex items-center gap-1.5 pl-2 text-slate-600 dark:text-slate-300">
            <input type="checkbox" checked={allBranches} onChange={(e) => setAllBranches(e.target.checked)} />
            All Branches
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleSaveReportPermanently}
            disabled={savingReport}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            {savingReport ? 'Archiving...' : 'Save Report Permanently'}
          </button>
          <button
            onClick={handleExportPDF}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <FileText className="h-3.5 w-3.5" /> PDF
          </button>
          <button
            onClick={handleExportExcel}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
          </button>
          <button
            onClick={handleExportCSV}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
          <button
            onClick={() => window.print()}
            className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white dark:bg-slate-700"
          >
            <Printer className="h-3.5 w-3.5" /> Print
          </button>
        </div>
      </div>

      {/* Top Financial KPIs */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        {[
          { label: 'Gross Sales', val: formatINR(report.summary.grossSales), sub: `${report.summary.invoiceCount} invoices` },
          { label: 'Avg Order Value', val: formatINR(report.summary.avgOrderValue), sub: `Discounts ${formatINR(report.summary.totalDiscounts)}` },
          { label: 'GST Collected', val: formatINR(report.summary.totalGst), sub: `CGST ${formatINR(report.summary.totalCgst)} · SGST ${formatINR(report.summary.totalSgst)}` },
          { label: 'Food Cost & Expenses', val: formatINR(report.summary.estimatedFoodCost + report.summary.totalExpenses), sub: `Food cost ~${report.summary.foodCostPct}%` },
          { label: 'Estimated Net Profit', val: formatINR(report.summary.netProfit), sub: `Stock Val. ${formatINR(report.summary.totalStockValue)}` },
        ].map((k) => (
          <div key={k.label} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-xs text-slate-500 dark:text-slate-400">{k.label}</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">{k.val}</div>
            <div className="mt-1 text-[11px] text-slate-500 truncate">{k.sub}</div>
          </div>
        ))}
      </div>

      {/* Report Section Switcher */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit dark:bg-slate-800">
        {[
          ['sales', 'Sales & Payments'],
          ['items', 'Items, Categories & Tables'],
          ['gst_pnl', 'GST, Expenses & P&L'],
          ['operations', 'Captains, Voids & CRM'],
          ['saved_reports', `Saved Reports Archive (${savedReports.length})`],
          ['order_archive', 'Permanent Order History'],
        ].map(([id, label]) => (
          <button
            key={id}
            onClick={() => setSection(id as typeof section)}
            className={`rounded-md px-3.5 py-2 text-xs font-medium whitespace-nowrap ${
              section === id ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {section === 'sales' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-sm font-bold">Daily Sales Trend (INR)</h3>
            <div className="mt-4 h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={report.dailySales}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v) => formatINR(Number(v))} />
                  <Bar dataKey="sales" fill="#059669" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-sm font-bold">Payment Method Collections</h3>
            <div className="mt-4 h-52">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={report.paymentBreakdown.filter((p) => p.amount > 0)} dataKey="amount" nameKey="method" innerRadius={48} outerRadius={78}>
                    {report.paymentBreakdown.map((_, idx) => (
                      <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(v) => formatINR(Number(v))} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-2 space-y-1.5 text-xs">
              {report.paymentBreakdown.map((p) => (
                <div key={p.method} className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-400">{p.method}</span>
                  <span className="font-mono font-semibold tabular-nums">{formatINR(p.amount)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-12 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-sm font-bold">Hourly Peak Sales Distribution</h3>
            <div className="mt-4 h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={report.hourlySales}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="hour" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v) => formatINR(Number(v))} />
                  <Bar dataKey="sales" fill="#0f172a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {section === 'items' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 px-4 py-3 font-display text-sm font-bold dark:border-slate-800">
              Item-Wise Sales Ranking
            </div>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50">
                <tr>
                  <th className="px-4 py-2.5">Dish</th>
                  <th className="px-4 py-2.5">Category</th>
                  <th className="px-4 py-2.5 text-right">Qty</th>
                  <th className="px-4 py-2.5 text-right">Revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {report.itemSales.map((it) => (
                  <tr key={it.name}>
                    <td className="px-4 py-2.5 font-medium">{it.name}</td>
                    <td className="px-4 py-2.5 text-slate-500">{it.category}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{it.qty}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">{formatINR(it.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="lg:col-span-5 space-y-5">
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="font-display text-sm font-bold">Category Revenue Mix</h3>
              <div className="mt-3 space-y-2 text-xs">
                {report.categorySales.map((c) => (
                  <div key={c.category} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span>{c.category} ({c.qty} sold)</span>
                    <span className="font-mono font-semibold tabular-nums">{formatINR(c.revenue)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="font-display text-sm font-bold">Table-Wise Revenue</h3>
              <div className="mt-3 space-y-2 text-xs">
                {report.tableRevenue.map((t) => (
                  <div key={t.table} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span>{t.table} ({t.orders} bills)</span>
                    <span className="font-mono font-semibold tabular-nums">{formatINR(t.revenue)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {section === 'gst_pnl' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-sm font-bold">Profit & Loss Statement</h3>
            <div className="mt-4 space-y-2.5 text-xs">
              {[
                ['Gross Billed Revenue', formatINR(report.summary.grossSales)],
                ['Less: Customer Refunds', `-${formatINR(report.summary.totalRefunds)}`],
                ['Less: GST Collected (CGST + SGST)', `-${formatINR(report.summary.totalGst)}`],
                ['Less: Estimated Raw Food Cost (COGS)', `-${formatINR(report.summary.estimatedFoodCost)}`],
                ['Less: Operating Expenses', `-${formatINR(report.summary.totalExpenses)}`],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                  <span className="text-slate-600 dark:text-slate-400">{k}</span>
                  <span className="font-mono tabular-nums font-medium">{v}</span>
                </div>
              ))}
              <div className="flex justify-between pt-2 text-sm font-bold text-emerald-700 dark:text-emerald-400">
                <span>Net Operating Profit</span>
                <span className="font-mono tabular-nums">{formatINR(report.summary.netProfit)}</span>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-sm font-bold">Operating Expenses Ledger</h3>
            <div className="mt-3 divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {report.expenses.map((e) => (
                <div key={e.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <div className="font-medium">{e.description}</div>
                    <div className="text-[11px] text-slate-500">
                      {e.category} · {e.expense_date} · {e.payment_mode.toUpperCase()}
                    </div>
                  </div>
                  <span className="font-mono font-semibold tabular-nums">{formatINR(e.amount)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {section === 'operations' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-sm font-bold">Captain Performance</h3>
            <div className="mt-3 space-y-2 text-xs">
              {report.captainPerformance.map((c) => (
                <div key={c.captain} className="flex justify-between border-b border-slate-100 py-2 dark:border-slate-800">
                  <span>{c.captain} ({c.orders} orders)</span>
                  <span className="font-mono font-semibold tabular-nums">{formatINR(c.revenue)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-sm font-bold">Cancelled Items & Void KOTs</h3>
            <div className="mt-3 space-y-2 text-xs">
              {report.cancelledItems.length === 0 ? (
                <p className="text-slate-500">Zero cancelled items in this period.</p>
              ) : (
                report.cancelledItems.map((ci, idx) => (
                  <div key={idx} className="border-b border-slate-100 py-2 dark:border-slate-800">
                    <div className="font-semibold">
                      {ci.quantity}× {ci.item_name}
                    </div>
                    <div className="text-[11px] text-rose-600">
                      {ci.cancel_reason} · by {ci.cancelled_by}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-sm font-bold">Top Loyalty Customers</h3>
            <div className="mt-3 space-y-2 text-xs">
              {report.customers.map((c) => (
                <div key={c.phone} className="flex justify-between border-b border-slate-100 py-2 dark:border-slate-800">
                  <div>
                    <div className="font-medium">{c.name}</div>
                    <div className="text-[11px] text-slate-500">
                      {c.visits} visits · {c.loyalty_points} pts
                    </div>
                  </div>
                  <span className="font-mono font-semibold tabular-nums">{formatINR(c.total_spent)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {section === 'saved_reports' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <div>
              <h3 className="flex items-center gap-2 font-display text-sm font-bold">
                <Archive className="h-4 w-4 text-emerald-600" /> Permanently Archived Reports ({savedReports.length})
              </h3>
              <p className="text-xs text-slate-500">
                Every saved report & Shift EOD Settlement is permanently stored in SQLite WAL and queued for cloud sync.
              </p>
            </div>
          </div>
          <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
            {savedReports.length === 0 ? (
              <div className="p-8 text-center text-slate-500">
                No archived reports yet. Click &ldquo;Save Report Permanently&rdquo; above to store a snapshot.
              </div>
            ) : (
              savedReports.map((sr) => {
                const s = JSON.parse(sr.summary_json || '{}') as {
                  grossSales?: number;
                  totalSales?: number;
                  invoiceCount?: number;
                  totalGst?: number;
                  netProfit?: number;
                };
                return (
                  <div key={sr.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
                    <div>
                      <div className="font-display text-sm font-bold text-slate-900 dark:text-white">{sr.title}</div>
                      <div className="mt-0.5 text-slate-500">
                        Period: {sr.date_from} to {sr.date_to} · Type: <span className="uppercase font-medium">{sr.report_type.replace('_', ' ')}</span> · Archived by{' '}
                        {sr.created_by_name} on {new Date(sr.created_at).toLocaleString('en-IN')}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-4 font-mono tabular-nums text-[11px] text-slate-700 dark:text-slate-300">
                        <span>Sales: <strong>{formatINR(Number(s.grossSales ?? s.totalSales ?? 0))}</strong></span>
                        {s.invoiceCount !== undefined && <span>Invoices: <strong>{s.invoiceCount}</strong></span>}
                        {s.totalGst !== undefined && <span>GST: <strong>{formatINR(Number(s.totalGst))}</strong></span>}
                        {s.netProfit !== undefined && <span className="text-emerald-700 dark:text-emerald-400">Net Profit: <strong>{formatINR(Number(s.netProfit))}</strong></span>}
                      </div>
                    </div>
                    <button
                      onClick={() => handleExportSavedPDF(sr.id)}
                      className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      <FileText className="h-3.5 w-3.5" /> Export PDF
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {section === 'order_archive' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <h3 className="flex items-center gap-2 font-display text-sm font-bold">
              <History className="h-4 w-4 text-slate-700 dark:text-emerald-400" /> Permanent Order History ({archivedOrders.length})
            </h3>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="Search order #, guest, table..."
                  className="rounded-lg border border-slate-200 pl-8 pr-3 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <select
                value={orderStatus}
                onChange={(e) => setOrderStatus(e.target.value)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">All Statuses</option>
                <option value="billed">Billed / Settled</option>
                <option value="active">Active</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50">
                <tr>
                  <th className="px-4 py-2.5">Order / Invoice</th>
                  <th className="px-4 py-2.5">Date & Time</th>
                  <th className="px-4 py-2.5">Table / Guest</th>
                  <th className="px-4 py-2.5">Items Ordered</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {archivedOrders.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      No orders matched the selected filter range.
                    </td>
                  </tr>
                ) : (
                  archivedOrders.map((o) => (
                    <tr key={o.id}>
                      <td className="px-4 py-3">
                        <div className="font-mono font-bold text-slate-900 dark:text-white">{o.order_number}</div>
                        <div className="text-[11px] text-slate-500">
                          {o.invoice_number ? `Inv: ${o.invoice_number}` : o.source.toUpperCase()}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        {new Date(o.created_at).toLocaleString('en-IN')}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium">{o.table_name || o.order_type}</div>
                        <div className="text-[11px] text-slate-500">{o.customer_name || 'Walk-in Guest'}</div>
                      </td>
                      <td className="px-4 py-3 max-w-xs">
                        <div className="text-[11px] text-slate-700 dark:text-slate-300 truncate">
                          {o.items.length > 0
                            ? o.items.map((it) => `${it.quantity}× ${it.item_name}`).join(', ')
                            : 'Settled Order'}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`font-semibold uppercase text-[11px] ${
                            o.status === 'billed'
                              ? 'text-emerald-600'
                              : o.status === 'cancelled'
                                ? 'text-rose-600'
                                : 'text-amber-600'
                          }`}
                        >
                          {o.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold tabular-nums">
                        {formatINR(o.billed_total > 0 ? o.billed_total : o.items_subtotal)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
