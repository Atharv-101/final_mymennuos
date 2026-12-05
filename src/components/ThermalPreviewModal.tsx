import { Printer, RefreshCw, X } from 'lucide-react';
import type { PrintJob } from '../types/index.ts';

interface Props {
  job: PrintJob | null;
  onClose: () => void;
  onRetry?: (jobId: string) => void;
}

export function ThermalPreviewModal({ job, onClose, onRetry }: Props) {
  if (!job) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              ESC/POS Thermal Payload · {job.reference_number}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {job.paper_width_mm}mm roll · {job.printer_name || 'Assigned Printer'} · Status: {job.status.toUpperCase()}
            </p>
          </div>
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[65vh] overflow-y-auto p-5">
          {job.last_error && (
            <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
              Hardware Error: {job.last_error}
            </div>
          )}

          <div
            className={`mx-auto rounded-md border border-dashed border-slate-300 bg-amber-50/40 p-4 font-mono text-[11px] leading-relaxed text-slate-900 shadow-inner dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 ${
              job.paper_width_mm === 58 ? 'max-w-[260px]' : 'max-w-[380px]'
            }`}
          >
            <pre className="whitespace-pre-wrap break-words">{job.plain_text}</pre>
          </div>

          <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
            Attempts: <span className="font-mono tabular-nums">{job.attempts}</span> · Dispatched:{' '}
            <span className="font-mono tabular-nums">
              {job.printed_at ? new Date(job.printed_at).toLocaleTimeString('en-IN') : 'Pending'}
            </span>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
          {onRetry && (
            <button
              onClick={() => onRetry(job.id)}
              className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Re-dispatch ESC/POS
            </button>
          )}
          <button
            onClick={() => window.print()}
            className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
          >
            <Printer className="h-3.5 w-3.5" />
            Browser Fallback Print
          </button>
        </div>
      </div>
    </div>
  );
}
