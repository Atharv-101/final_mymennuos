import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Shell } from './components/Shell.tsx';
import { apiFetch, setAuthToken } from './lib/api.ts';
import { getSocket } from './lib/socket.ts';
import { LoginPanel } from './panels/LoginPanel.tsx';
import type { Branch, LangCode, PanelKey, StaffUser } from './types/index.ts';

const CaptainPanel = lazy(() => import('./panels/CaptainPanel.tsx').then((m) => ({ default: m.CaptainPanel })));
const CashierPOSPanel = lazy(() => import('./panels/CashierPOSPanel.tsx').then((m) => ({ default: m.CashierPOSPanel })));
const CustomerQRPanel = lazy(() => import('./panels/CustomerQRPanel.tsx').then((m) => ({ default: m.CustomerQRPanel })));
const InventoryPanel = lazy(() => import('./panels/InventoryPanel.tsx').then((m) => ({ default: m.InventoryPanel })));
const KitchenKDSPanel = lazy(() => import('./panels/KitchenKDSPanel.tsx').then((m) => ({ default: m.KitchenKDSPanel })));
const OwnerAdminPanel = lazy(() => import('./panels/OwnerAdminPanel.tsx').then((m) => ({ default: m.OwnerAdminPanel })));
const ReportsPanel = lazy(() => import('./panels/ReportsPanel.tsx').then((m) => ({ default: m.ReportsPanel })));
const SuperAdminPanel = lazy(() => import('./panels/SuperAdminPanel.tsx').then((m) => ({ default: m.SuperAdminPanel })));

interface QrTarget {
  tableCode: string;
  sessionToken?: string;
}

interface NavEntry {
  view: 'login' | 'panel' | 'qr';
  panel?: PanelKey;
  qrMode?: QrTarget | null;
}

interface HistoryPayload {
  __mymenuos?: boolean;
  __mymenuosGuard?: boolean;
  depth?: number;
  entry?: NavEntry;
}

function defaultPanelForRole(role: StaffUser['role']): PanelKey {
  if (role === 'super_admin') return 'super_admin';
  if (role === 'captain') return 'captain';
  if (role === 'kitchen') return 'kitchen';
  return 'cashier';
}

function urlForEntry(entry: NavEntry): string {
  if (entry.view === 'qr' && entry.qrMode) {
    const qs = new URLSearchParams({ qr: entry.qrMode.tableCode });
    if (entry.qrMode.sessionToken) qs.set('session', entry.qrMode.sessionToken);
    return `/?${qs.toString()}`;
  }
  if (entry.view === 'panel' && entry.panel) {
    return `/#/${entry.panel}`;
  }
  return '/#/login';
}

function PanelLoader() {
  return (
    <div className="flex min-h-[260px] items-center justify-center text-sm text-slate-500 dark:text-slate-400">
      Loading workspace...
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState<StaffUser | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [activeBranchId, setActiveBranchId] = useState<string>('br_pune_kp');
  const [activePanel, setActivePanel] = useState<PanelKey>('cashier');
  const [lang, setLang] = useState<LangCode>('en');
  const [dark, setDark] = useState<boolean>(false);
  const [socketConnected, setSocketConnected] = useState(false);
  const [exitToast, setExitToast] = useState(false);

  // Check if launched directly via scanned Table QR code (?qr=T1&session=...)
  const [qrMode, setQrMode] = useState<QrTarget | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const qr = params.get('qr');
    if (qr) {
      return { tableCode: qr, sessionToken: params.get('session') || undefined };
    }
    return null;
  });

  // Track internal page history so hardware/browser Back navigates step-by-step instead of closing the app
  const [navStack, setNavStack] = useState<NavEntry[]>(() => {
    const params = new URLSearchParams(window.location.search);
    const qr = params.get('qr');
    if (qr) {
      return [
        { view: 'login' },
        { view: 'qr', qrMode: { tableCode: qr, sessionToken: params.get('session') || undefined } },
      ];
    }
    return [{ view: 'login' }];
  });

  const navStackRef = useRef<NavEntry[]>(navStack);
  navStackRef.current = navStack;

  const userRef = useRef<StaffUser | null>(user);
  userRef.current = user;

  const lastBackPressRef = useRef<number>(0);
  const allowingExitRef = useRef<boolean>(false);

  const pushNavEntry = useCallback((entry: NavEntry) => {
    const cur = navStackRef.current;
    const top = cur[cur.length - 1];
    // Avoid pushing duplicate consecutive entries for the exact same view/panel
    if (
      top &&
      top.view === entry.view &&
      top.panel === entry.panel &&
      top.qrMode?.tableCode === entry.qrMode?.tableCode &&
      top.qrMode?.sessionToken === entry.qrMode?.sessionToken
    ) {
      return;
    }
    const nextStack = [...cur, entry];
    navStackRef.current = nextStack;
    setNavStack(nextStack);
    const payload: HistoryPayload = { __mymenuos: true, depth: nextStack.length - 1, entry };
    window.history.pushState(payload, '', urlForEntry(entry));
  }, []);

  // Initialize root history guard & listen to browser/mobile Back button (popstate)
  useEffect(() => {
    const initialStack = navStackRef.current;
    // Place an exit-guard state beneath depth 0 so a single accidental Back never closes the PWA
    window.history.replaceState({ __mymenuosGuard: true } as HistoryPayload, '', '/#/login');
    initialStack.forEach((entry, idx) => {
      window.history.pushState(
        { __mymenuos: true, depth: idx, entry } as HistoryPayload,
        '',
        urlForEntry(entry)
      );
    });

    const onPopState = (event: PopStateEvent) => {
      if (allowingExitRef.current) return;
      const state = (event.state || {}) as HistoryPayload;

      // User pressed Back past the very first page (root guard)
      if (state.__mymenuosGuard || !state.__mymenuos) {
        const now = Date.now();
        if (now - lastBackPressRef.current < 2000) {
          // Confirmed double-back within 2s -> allow leaving the app
          allowingExitRef.current = true;
          window.history.back();
          return;
        }
        lastBackPressRef.current = now;
        setExitToast(true);
        setTimeout(() => setExitToast(false), 2000);
        // Re-push current root entry so app stays open
        const rootEntry = navStackRef.current[0] || { view: 'login' as const };
        navStackRef.current = [rootEntry];
        setNavStack([rootEntry]);
        window.history.pushState(
          { __mymenuos: true, depth: 0, entry: rootEntry } as HistoryPayload,
          '',
          urlForEntry(rootEntry)
        );
        return;
      }

      const targetDepth = typeof state.depth === 'number' ? state.depth : 0;
      const targetEntry = state.entry || navStackRef.current[targetDepth] || { view: 'login' as const };
      const trimmed = navStackRef.current.slice(0, Math.max(1, targetDepth + 1));
      trimmed[trimmed.length - 1] = targetEntry;
      navStackRef.current = trimmed;
      setNavStack(trimmed);

      if (targetEntry.view === 'qr' && targetEntry.qrMode) {
        setQrMode(targetEntry.qrMode);
      } else if (targetEntry.view === 'panel' && targetEntry.panel && userRef.current) {
        setQrMode(null);
        setActivePanel(targetEntry.panel);
      } else {
        // Navigated back to Login screen
        setQrMode(null);
        if (userRef.current) {
          setAuthToken(null);
          setUser(null);
        }
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  useEffect(() => {
    const socket = getSocket();
    const onConnect = () => setSocketConnected(true);
    const onDisconnect = () => setSocketConnected(false);
    const onRestaurantUpdated = () => {
      apiFetch<{ user: StaffUser; branches: Branch[] }>('/api/auth/me')
        .then((me) => {
          if (me.user) setUser(me.user);
          if (me.branches) setBranches(me.branches);
        })
        .catch(() => {});
    };
    setSocketConnected(socket.connected);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('restaurant:updated', onRestaurantUpdated);
    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('restaurant:updated', onRestaurantUpdated);
    };
  }, []);

  const handlePanelChange = useCallback(
    (panel: PanelKey) => {
      setQrMode(null);
      setActivePanel(panel);
      pushNavEntry({ view: 'panel', panel });
    },
    [pushNavEntry]
  );

  const handleOpenCustomerQr = useCallback(
    (tableCode: string, sessionToken?: string) => {
      const target: QrTarget = { tableCode, sessionToken };
      setQrMode(target);
      pushNavEntry({ view: 'qr', qrMode: target, panel: activePanel });
    },
    [activePanel, pushNavEntry]
  );

  const handleGoBack = useCallback(() => {
    if (navStackRef.current.length > 1) {
      window.history.back();
    } else if (qrMode) {
      setQrMode(null);
      window.history.replaceState({ __mymenuos: true, depth: 0, entry: { view: 'login' } }, '', '/#/login');
    }
  }, [qrMode]);

  const handleLogin = async (token: string, loggedUser: StaffUser) => {
    const initialPanel = defaultPanelForRole(loggedUser.role);
    setAuthToken(token);
    setUser(loggedUser);
    setQrMode(null);
    setActivePanel(initialPanel);
    pushNavEntry({ view: 'panel', panel: initialPanel });
    try {
      const me = await apiFetch<{ branches: Branch[] }>('/api/auth/me');
      setBranches(me.branches || []);
      if (loggedUser.branch_id) {
        setActiveBranchId(loggedUser.branch_id);
      } else if (me.branches?.[0]) {
        setActiveBranchId(me.branches[0].id);
      }
    } catch {
      // Keep default branch
    }
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore logout network error
    }
    setAuthToken(null);
    setUser(null);
    setQrMode(null);
    const loginStack: NavEntry[] = [{ view: 'login' }];
    navStackRef.current = loginStack;
    setNavStack(loginStack);
    window.history.replaceState({ __mymenuos: true, depth: 0, entry: { view: 'login' } } as HistoryPayload, '', '/#/login');
  };

  const exitHintToast = exitToast ? (
    <div className="fixed bottom-6 left-1/2 z-[100] -translate-x-1/2 rounded-full bg-slate-900/95 px-4 py-2 text-xs font-medium text-white shadow-lg dark:bg-slate-800">
      Press Back again to exit MyMenuOS
    </div>
  ) : null;

  if (qrMode) {
    return (
      <>
        <Suspense fallback={<PanelLoader />}>
          <CustomerQRPanel
            tableCode={qrMode.tableCode}
            sessionToken={qrMode.sessionToken}
            lang={lang}
            onLangChange={setLang}
            onExit={handleGoBack}
          />
        </Suspense>
        {exitHintToast}
      </>
    );
  }

  if (!user) {
    return (
      <>
        <LoginPanel onLogin={handleLogin} onOpenCustomerQr={handleOpenCustomerQr} />
        {exitHintToast}
      </>
    );
  }

  const canGoBack = navStack.length > 1;

  return (
    <>
      <Shell
        user={user}
        branches={branches}
        activeBranchId={activeBranchId}
        onBranchChange={setActiveBranchId}
        activePanel={activePanel}
        onPanelChange={handlePanelChange}
        canGoBack={canGoBack}
        onGoBack={handleGoBack}
        lang={lang}
        onLangChange={setLang}
        dark={dark}
        onToggleDark={() => setDark((d) => !d)}
        socketConnected={socketConnected}
        onOpenCustomerQr={() => handleOpenCustomerQr('T1', 'SES-T1-LIVE')}
        onLogout={handleLogout}
      >
        <Suspense fallback={<PanelLoader />}>
          {activePanel === 'cashier' && <CashierPOSPanel user={user} branchId={activeBranchId} lang={lang} />}
          {activePanel === 'captain' && <CaptainPanel user={user} branchId={activeBranchId} lang={lang} />}
          {activePanel === 'kitchen' && <KitchenKDSPanel branchId={activeBranchId} />}
          {activePanel === 'inventory' && <InventoryPanel branchId={activeBranchId} />}
          {activePanel === 'reports' && <ReportsPanel branchId={activeBranchId} />}
          {activePanel === 'admin' && (
            <OwnerAdminPanel
              branchId={activeBranchId}
              onOpenCustomerQr={handleOpenCustomerQr}
            />
          )}
          {activePanel === 'super_admin' && <SuperAdminPanel />}
        </Suspense>
      </Shell>
      {exitHintToast}
    </>
  );
}
