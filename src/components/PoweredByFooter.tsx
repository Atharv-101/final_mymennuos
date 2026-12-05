import { ExternalLink } from 'lucide-react';

interface Props {
  compact?: boolean;
}

export function PoweredByFooter({ compact = false }: Props) {
  return (
    <footer
      className={`border-t border-slate-200 bg-white/90 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-400 ${
        compact ? 'px-4 py-2.5' : 'px-6 py-3.5'
      }`}
    >
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-center gap-1.5">
        <span className="font-display font-semibold text-slate-800 dark:text-slate-200">MyMenuOS</span>
        <span>— Powered by</span>
        <a
          href="https://athinnovations.in"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-semibold text-emerald-700 underline-offset-2 hover:underline dark:text-emerald-400"
        >
          ATH Innovations
          <ExternalLink className="h-3 w-3" />
        </a>
        <span className="hidden sm:inline text-slate-300 dark:text-slate-700">·</span>
        <a
          href="https://athinnovations.in"
          target="_blank"
          rel="noopener noreferrer"
          className="hidden sm:inline font-mono text-[11px] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
        >
          athinnovations.in
        </a>
      </div>
    </footer>
  );
}
