import {
  ArrowLeft,
  BarChart3,
  ChefHat,
  Download,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  Package,
  QrCode,
  Settings,
  Shield,
  Sun,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { PoweredByFooter } from './PoweredByFooter.tsx';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall.ts';
import { t } from '../i18n/translations.ts';
import type { Branch, LangCode, PanelKey, StaffUser } from '../types/index.ts';

interface Props {
  user: StaffUser;
  branches: Branch[];
  activeBranchId: string;
  onBranchChange: (id: string) => void;
  activePanel: PanelKey;
  onPanelChange: (panel: PanelKey) => void;
  canGoBack?: boolean;
  onGoBack?: () => void;
  lang: LangCode;
  onLangChange: (lang: LangCode) => void;
  dark: boolean;
  onToggleDark: () => void;
  socketConnected: boolean;
  onOpenCustomerQr: () => void;
  onLogout: () => void;
  children: React.ReactNode;
}

const ROLE_ALLOWED_PANELS: Record<StaffUser['role'], PanelKey[]> = {
  super_admin: ['super_admin', 'cashier', 'captain', 'kitchen', 'inventory', 'reports', 'admin'],
  owner: ['cashier', 'captain', 'kitchen', 'inventory', 'reports', 'admin'],
  manager: ['cashier', 'captain', 'kitchen', 'inventory', 'reports', 'admin'],
  cashier: ['cashier', 'reports'],
  captain: ['captain'],
  kitchen: ['kitchen', 'inventory'],
};

export function Shell({
  user,
  branches,
  activeBranchId,
  onBranchChange,
  activePanel,
  onPanelChange,
  canGoBack,
  onGoBack,
  lang,
  onLangChange,
  dark,
  onToggleDark,
  socketConnected,
  onOpenCustomerQr,
  onLogout,
  children,
}: Props) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showIosInstall, setShowIosInstall] = useState(false);
  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const allowed = ROLE_ALLOWED_PANELS[user.role] || ['cashier'];

  const allNavItems: { key: PanelKey; label: string; icon: typeof LayoutGrid }[] = [
    { key: 'cashier', label: t(lang, 'cashierPos'), icon: LayoutGrid },
    { key: 'captain', label: t(lang, 'captainPanel'), icon: Users },
    { key: 'kitchen', label: t(lang, 'kitchenKds'), icon: ChefHat },
    { key: 'inventory', label: t(lang, 'inventory'), icon: Package },
    { key: 'reports', label: t(lang, 'reports'), icon: BarChart3 },
    { key: 'admin', label: t(lang, 'ownerAdmin'), icon: Settings },
    { key: 'super_admin', label: t(lang, 'superAdmin'), icon: Shield },
  ];
  const navItems = allNavItems.filter((item) => allowed.includes(item.key));

  const currentNav = navItems.find((n) => n.key === activePanel);

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 bg-slate-950/50 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Left Sidebar (248px) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-62 flex-col border-r border-slate-200 bg-white transition-transform duration-150 dark:border-slate-800 dark:bg-slate-900 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <div className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              MyMenuOS
            </div>
            <a
              href="https://athinnovations.in"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] text-emerald-700 hover:underline dark:text-emerald-400"
            >
              Powered by ATH Innovations
            </a>
          </div>
          <button onClick={() => setSidebarOpen(false)} className="lg:hidden p-1.5 text-slate-500">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Branch Selector */}
        {branches.length > 0 && (
          <div className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <label className="block text-[11px] font-medium text-slate-500">Active Branch</label>
            <select
              value={activeBranchId}
              onChange={(e) => onBranchChange(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Primary Panel Navigation */}
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = item.key === activePanel;
            return (
              <button
                key={item.key}
                onClick={() => {
                  onPanelChange(item.key);
                  setSidebarOpen(false);
                }}
                className={`flex w-full min-h-[42px] items-center gap-3 rounded-lg px-3 text-sm font-medium transition ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-emerald-600'
                    : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}

          <div className="pt-3 mt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              onClick={onOpenCustomerQr}
              className="flex w-full min-h-[40px] items-center gap-3 rounded-lg px-3 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <QrCode className="h-4 w-4 shrink-0" />
              <span>Preview Customer QR Menu</span>
            </button>
          </div>
        </nav>

        {/* Sidebar Footer: Live Connection Status + Staff Profile */}
        <div className="border-t border-slate-200 p-4 space-y-3 dark:border-slate-800">
          <div className="space-y-1 text-[11px] text-slate-500 dark:text-slate-400">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                {isOnline ? <Wifi className="h-3.5 w-3.5 text-emerald-600" /> : <WifiOff className="h-3.5 w-3.5 text-amber-500" />}
                {isOnline ? t(lang, 'onlineMode') : t(lang, 'offlineMode')}
              </span>
              <span className={socketConnected ? 'text-emerald-600 font-medium' : 'text-amber-600'}>
                {socketConnected ? 'Live Sync' : 'Reconnecting'}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">{user.name}</div>
              <div className="text-[11px] capitalize text-slate-500 truncate">{user.role.replace('_', ' ')}</div>
            </div>
            <button
              onClick={onLogout}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              title={t(lang, 'signOut')}
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Clean Single-Row Contextual Top Bar */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-5 py-3 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setSidebarOpen(true)}
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 lg:hidden dark:border-slate-700"
              aria-label="Open Menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            {canGoBack && onGoBack && (
              <button
                onClick={onGoBack}
                className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 shrink-0"
                aria-label="Go Back"
                title="Go back to previous page"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Back</span>
              </button>
            )}
            <div className="min-w-0">
              <h1 className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
                {currentNav?.label || 'MyMenuOS'}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {user.restaurant_name} · Offline-First SQLite WAL
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isInstalled && (isInstallable || isIOS) && (
              <button
                onClick={() => (isInstallable ? install() : setShowIosInstall(true))}
                className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Install App
              </button>
            )}

            <div className="flex items-center rounded-lg border border-slate-200 p-0.5 text-xs dark:border-slate-700">
              {(['en', 'hi', 'mr'] as LangCode[]).map((code) => (
                <button
                  key={code}
                  onClick={() => onLangChange(code)}
                  className={`rounded-md px-2 py-1 font-medium uppercase ${
                    lang === code ? 'bg-slate-900 text-white dark:bg-emerald-600' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {code}
                </button>
              ))}
            </div>

            <button
              onClick={onToggleDark}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Toggle Light/Dark Mode"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-5 max-w-[1440px] w-full mx-auto">{children}</main>
        <PoweredByFooter compact />
      </div>

      {/* Offline Banner */}
      {!isOnline && (
        <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-medium text-white shadow-lg">
          <WifiOff className="h-3.5 w-3.5" />
          Offline Mode — Operating on Local Restaurant Server & SQLite WAL
        </div>
      )}

      {/* iOS PWA Install Modal */}
      {showIosInstall && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-base font-bold">Install MyMenuOS on iOS</h3>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              1. Tap the <strong>Share</strong> icon in Safari.<br />
              2. Select <strong>Add to Home Screen</strong> for fullscreen Captain & POS access.
            </p>
            <button
              onClick={() => setShowIosInstall(false)}
              className="mt-4 w-full rounded-lg bg-slate-900 py-2 text-xs font-semibold text-white dark:bg-emerald-600"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
