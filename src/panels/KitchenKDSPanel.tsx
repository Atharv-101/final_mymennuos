import {
  AlertTriangle,
  CheckCircle2,
  ChefHat,
  Clock,
  Eye,
  Printer,
  RefreshCw,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ThermalPreviewModal } from '../components/ThermalPreviewModal.tsx';
import { apiFetch } from '../lib/api.ts';
import { getSocket } from '../lib/socket.ts';
import type { KotTicket, PrinterConfig, PrintJob } from '../types/index.ts';

interface Props {
  branchId: string;
}

export function KitchenKDSPanel({ branchId }: Props) {
  const [kots, setKots] = useState<KotTicket[]>([]);
  const [printers, setPrinters] = useState<PrinterConfig[]>([]);
  const [printJobs, setPrintJobs] = useState<PrintJob[]>([]);
  const [deptFilter, setDeptFilter] = useState<string>('All');
  const [showServed, setShowServed] = useState(false);
  const [previewJob, setPreviewJob] = useState<PrintJob | null>(null);
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [toast, setToast] = useState('');

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const loadData = useCallback(async () => {
    try {
      const [kotRes, prtRes, jobRes] = await Promise.all([
        apiFetch<{ kots: KotTicket[] }>(`/api/kots?branchId=${encodeURIComponent(branchId)}&includeServed=${showServed}`),
        apiFetch<{ printers: PrinterConfig[] }>(`/api/printers?branchId=${encodeURIComponent(branchId)}`),
        apiFetch<{ jobs: PrintJob[] }>(`/api/print-jobs?branchId=${encodeURIComponent(branchId)}`),
      ]);
      setKots(Array.isArray(kotRes?.kots) ? kotRes.kots : []);
      setPrinters(Array.isArray(prtRes?.printers) ? prtRes.printers : []);
      setPrintJobs(Array.isArray(jobRes?.jobs) ? jobRes.jobs : []);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load kitchen queue');
    }
  }, [branchId, showServed]);

  useEffect(() => {
    loadData();
    const timer = setInterval(() => setNowTs(Date.now()), 1000);
    const socket = getSocket();
    socket.emit('join:branch', branchId);
    const refresh = () => loadData();
    socket.on('kds:new-kot', refresh);
    socket.on('kds:updated', refresh);
    socket.on('print:updated', refresh);
    return () => {
      clearInterval(timer);
      socket.off('kds:new-kot', refresh);
      socket.off('kds:updated', refresh);
      socket.off('print:updated', refresh);
    };
  }, [branchId, loadData]);

  const departments = useMemo(
    () => ['All', ...Array.from(new Set(kots.map((k) => k.department)))],
    [kots]
  );

  const visibleKots = useMemo(
    () => kots.filter((k) => deptFilter === 'All' || k.department === deptFilter),
    [kots, deptFilter]
  );

  const advanceStatus = async (kotId: string, nextStatus: KotTicket['status']) => {
    try {
      await apiFetch(`/api/kots/${kotId}/status?branchId=${encodeURIComponent(branchId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Status update failed');
    }
  };

  const retryPrintJob = async (jobId: string) => {
    try {
      const res = await apiFetch<{ status: string; error?: string }>(`/api/print-jobs/${jobId}/retry`, { method: 'POST' });
      showToast(res.status === 'printed' ? 'KOT dispatched to thermal printer.' : `Print failed: ${res.error}`);
      await loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Retry failed');
    }
  };

  const formatTimer = (createdAt: string) => {
    const secs = Math.max(0, Math.floor((nowTs - new Date(createdAt).getTime()) / 1000));
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    return { label: `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`, mins };
  };

  const nextAction = (status: KotTicket['status']): { label: string; target: KotTicket['status'] } | null => {
    if (status === 'received') return { label: 'Start Preparing', target: 'preparing' };
    if (status === 'preparing') return { label: 'Mark Ready', target: 'ready' };
    if (status === 'ready') return { label: 'Mark Served', target: 'served' };
    return null;
  };

  return (
    <div className="space-y-5">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg dark:bg-emerald-600">
          {toast}
        </div>
      )}

      {/* KDS Top Toolbar & Printer Health Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            {departments.map((d) => (
              <button
                key={d}
                onClick={() => setDeptFilter(d)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition whitespace-nowrap ${
                  deptFilter === d
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {d}
              </button>
            ))}
          </div>

          <button
            onClick={() => setShowServed((s) => !s)}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {showServed ? 'Hide Served KOTs' : 'Show Served History'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
          {printers
            .filter((p) => p.role === 'kot')
            .map((p) => (
              <span key={p.id} className="flex items-center gap-1.5 whitespace-nowrap">
                <Printer className={`h-3.5 w-3.5 ${p.status === 'ready' ? 'text-emerald-600' : 'text-rose-500'}`} />
                <span className="font-medium text-slate-800 dark:text-slate-200">{p.department}</span>
                <span>({p.paper_width_mm}mm · {p.status})</span>
              </span>
            ))}
        </div>
      </div>

      {/* Live KDS Cards + ESC/POS Print Queue */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <section className="xl:col-span-8">
          {visibleKots.length === 0 ? (
            <div className="flex min-h-[320px] flex-col items-center justify-center rounded-xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
              <ChefHat className="h-8 w-8 text-slate-400" />
              <p className="mt-3 font-display text-sm font-semibold text-slate-900 dark:text-white">
                All Kitchen Tickets Cleared
              </p>
              <p className="mt-1 text-xs text-slate-500">
                New QR or Captain orders will appear here instantly and auto-dispatch to configured ESC/POS printers.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {visibleKots.map((kot) => {
                const timer = formatTimer(kot.created_at);
                const action = nextAction(kot.status);
                const isCancel = kot.kot_type === 'cancellation';
                const linkedJob = printJobs.find((j) => j.reference_id === kot.id);
                const urgent = timer.mins >= 20 && kot.status !== 'served';

                return (
                  <article
                    key={kot.id}
                    className={`flex flex-col justify-between rounded-xl border bg-white p-4 dark:bg-slate-900 ${
                      isCancel
                        ? 'border-rose-300 dark:border-rose-800'
                        : urgent
                          ? 'border-amber-400 dark:border-amber-700'
                          : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                              {kot.kot_number}
                            </span>
                            <span className="text-xs text-slate-500">·</span>
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                              {kot.table_name || kot.order_type?.toUpperCase()}
                            </span>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {kot.department} · {kot.source_label}
                          </div>
                        </div>

                        <div className="text-right">
                          <div
                            className={`flex items-center justify-end gap-1 font-mono text-sm font-bold tabular-nums ${
                              urgent ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            <Clock className="h-3.5 w-3.5" />
                            {timer.label}
                          </div>
                          <div className="mt-0.5 text-[11px] font-medium capitalize text-slate-500">
                            {isCancel ? 'Cancellation KOT' : kot.status}
                          </div>
                        </div>
                      </div>

                      {isCancel && (
                        <div className="mt-3 flex items-center gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          STOP PREPARATION — VOID TICKET
                        </div>
                      )}

                      <ul className="mt-3 space-y-2.5">
                        {kot.items.map((item) => (
                          <li key={item.id} className="text-sm">
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="font-semibold text-slate-900 dark:text-white">
                                <span className="font-mono tabular-nums mr-1.5">{item.quantity}×</span>
                                {item.item_name}
                              </span>
                            </div>
                            {item.variant_name && (
                              <div className="ml-6 text-xs text-slate-500">Variant: {item.variant_name}</div>
                            )}
                            {item.instructions && (
                              <div className="ml-6 mt-0.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
                                Chef Note: {item.instructions}
                              </div>
                            )}
                            {item.cancel_reason && (
                              <div className="ml-6 mt-0.5 text-xs text-rose-600">Void Reason: {item.cancel_reason}</div>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                      <div className="flex items-center gap-2">
                        {linkedJob && (
                          <button
                            onClick={() => setPreviewJob(linkedJob)}
                            className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            KOT ({linkedJob.status})
                          </button>
                        )}
                      </div>

                      {action ? (
                        <button
                          onClick={() => advanceStatus(kot.id, action.target)}
                          className="min-h-[42px] rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                        >
                          {action.label}
                        </button>
                      ) : (
                        <span className="flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Served
                        </span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Persistent ESC/POS Thermal Print Queue */}
        <aside className="xl:col-span-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                ESC/POS Print Queue
              </h3>
              <p className="text-xs text-slate-500">Persistent SQLite spooler with retry & reprint</p>
            </div>
            <button
              onClick={loadData}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
              aria-label="Refresh print queue"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-3 max-h-[540px] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
            {printJobs.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No thermal print jobs queued yet. Place an order or run a test print.
              </p>
            ) : (
              printJobs.map((job) => (
                <div key={job.id} className="flex items-center justify-between gap-2 py-3 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {job.reference_number}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span
                        className={`font-medium capitalize ${
                          job.status === 'printed'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {job.status}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                      {job.printer_name || 'Printer'} · {job.paper_width_mm}mm · {job.job_type.toUpperCase()}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => setPreviewJob(job)}
                      className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      Inspect
                    </button>
                    <button
                      onClick={() => retryPrintJob(job.id)}
                      className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      Reprint
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>

      <ThermalPreviewModal
        job={previewJob}
        onClose={() => setPreviewJob(null)}
        onRetry={(id) => {
          retryPrintJob(id);
          setPreviewJob(null);
        }}
      />
    </div>
  );
}
