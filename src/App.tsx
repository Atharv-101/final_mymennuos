import { useEffect, useState } from 'react';
import { Shell } from './components/Shell.tsx';
import { apiFetch, setAuthToken } from './lib/api.ts';
import { getSocket } from './lib/socket.ts';
import { CaptainPanel } from './panels/CaptainPanel.tsx';
import { CashierPOSPanel } from './panels/CashierPOSPanel.tsx';
import { CustomerQRPanel } from './panels/CustomerQRPanel.tsx';
import { InventoryPanel } from './panels/InventoryPanel.tsx';
import { KitchenKDSPanel } from './panels/KitchenKDSPanel.tsx';
import { LoginPanel } from './panels/LoginPanel.tsx';
import { OwnerAdminPanel } from './panels/OwnerAdminPanel.tsx';
import { ReportsPanel } from './panels/ReportsPanel.tsx';
import { SuperAdminPanel } from './panels/SuperAdminPanel.tsx';
import type { Branch, LangCode, PanelKey, StaffUser } from './types/index.ts';

function defaultPanelForRole(role: StaffUser['role']): PanelKey {
  if (role === 'super_admin') return 'super_admin';
  if (role === 'captain') return 'captain';
  if (role === 'kitchen') return 'kitchen';
  return 'cashier';
}

export default function App() {
  const [user, setUser] = useState<StaffUser | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [activeBranchId, setActiveBranchId] = useState<string>('br_pune_kp');
  const [activePanel, setActivePanel] = useState<PanelKey>('cashier');
  const [lang, setLang] = useState<LangCode>('en');
  const [dark, setDark] = useState<boolean>(false);
  const [socketConnected, setSocketConnected] = useState(false);

  // Check if launched directly via scanned Table QR code (?qr=T1&session=...)
  const [qrMode, setQrMode] = useState<{ tableCode: string; sessionToken?: string } | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const qr = params.get('qr');
    if (qr) {
      return { tableCode: qr, sessionToken: params.get('session') || undefined };
    }
    return null;
  });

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

  const handleLogin = async (token: string, loggedUser: StaffUser) => {
    setAuthToken(token);
    setUser(loggedUser);
    setActivePanel(defaultPanelForRole(loggedUser.role));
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
  };

  if (qrMode) {
    return (
      <CustomerQRPanel
        tableCode={qrMode.tableCode}
        sessionToken={qrMode.sessionToken}
        lang={lang}
        onLangChange={setLang}
        onExit={() => {
          setQrMode(null);
          window.history.replaceState({}, '', '/');
        }}
      />
    );
  }

  if (!user) {
    return (
      <LoginPanel
        onLogin={handleLogin}
        onOpenCustomerQr={(tableCode, sessionToken) => setQrMode({ tableCode, sessionToken })}
      />
    );
  }

  return (
    <Shell
      user={user}
      branches={branches}
      activeBranchId={activeBranchId}
      onBranchChange={setActiveBranchId}
      activePanel={activePanel}
      onPanelChange={setActivePanel}
      lang={lang}
      onLangChange={setLang}
      dark={dark}
      onToggleDark={() => setDark((d) => !d)}
      socketConnected={socketConnected}
      onOpenCustomerQr={() => setQrMode({ tableCode: 'T1', sessionToken: 'SES-T1-LIVE' })}
      onLogout={handleLogout}
    >
      {activePanel === 'cashier' && <CashierPOSPanel user={user} branchId={activeBranchId} lang={lang} />}
      {activePanel === 'captain' && <CaptainPanel user={user} branchId={activeBranchId} lang={lang} />}
      {activePanel === 'kitchen' && <KitchenKDSPanel branchId={activeBranchId} />}
      {activePanel === 'inventory' && <InventoryPanel branchId={activeBranchId} />}
      {activePanel === 'reports' && <ReportsPanel branchId={activeBranchId} />}
      {activePanel === 'admin' && (
        <OwnerAdminPanel
          branchId={activeBranchId}
          onOpenCustomerQr={(code, token) => setQrMode({ tableCode: code, sessionToken: token })}
        />
      )}
      {activePanel === 'super_admin' && <SuperAdminPanel />}
    </Shell>
  );
}
