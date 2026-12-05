import { ArrowRight, KeyRound, QrCode, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PoweredByFooter } from '../components/PoweredByFooter.tsx';
import { apiFetch } from '../lib/api.ts';
import type { StaffUser } from '../types/index.ts';

interface DemoAccount {
  name: string;
  email: string;
  role: string;
  restaurant_name: string | null;
}

interface Props {
  onLogin: (token: string, user: StaffUser) => void;
  onOpenCustomerQr: (tableCode: string, sessionToken?: string) => void;
}

const ROLE_LABELS: Record<string, string> = {
  owner: 'Restaurant Owner',
  cashier: 'Cashier / POS',
  captain: 'Floor Captain',
  kitchen: 'Kitchen KDS',
  manager: 'Branch Manager',
  super_admin: 'ATH Super Admin',
};

export function LoginPanel({ onLogin, onOpenCustomerQr }: Props) {
  const [email, setEmail] = useState('owner@spiceroute.in');
  const [password, setPassword] = useState('Demo@123');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>([]);
  const [qrTables, setQrTables] = useState<{ code: string; name: string; status: string; active_session_token: string | null }[]>([]);

  useEffect(() => {
    apiFetch<{ accounts?: DemoAccount[] }>('/api/auth/demo-accounts')
      .then((res) => setDemoAccounts(Array.isArray(res?.accounts) ? res.accounts : []))
      .catch(() => setDemoAccounts([]));
    apiFetch<{ tables?: { code: string; name: string; status: string; active_session_token: string | null }[] }>('/api/qr/tables-public')
      .then((res) => setQrTables(Array.isArray(res?.tables) ? res.tables : []))
      .catch(() => setQrTables([]));
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: StaffUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      onLogin(res.token, res.user);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  const quickLogin = async (acctEmail: string) => {
    setEmail(acctEmail);
    setPassword('Demo@123');
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: StaffUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: acctEmail, password: 'Demo@123' }),
      });
      onLogin(res.token, res.user);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col">
      <header className="border-b border-slate-200 bg-white px-6 py-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8">
          <div className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
            MyMenuOS
          </div>
          <nav className="hidden md:flex items-center gap-6 text-sm text-slate-600 dark:text-slate-400">
            <span className="whitespace-nowrap">Offline-First SQLite POS</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">ESC/POS KOT Engine</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">GST Billing & Inventory</span>
            <span aria-hidden="true">·</span>
            <a
              href="https://athinnovations.in"
              target="_blank"
              rel="noopener noreferrer"
              className="whitespace-nowrap font-medium text-emerald-700 hover:underline dark:text-emerald-400"
            >
              Powered by ATH Innovations
            </a>
          </nav>
          <button
            onClick={() => onOpenCustomerQr('T1', 'SES-T1-LIVE')}
            className="flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 whitespace-nowrap shrink-0"
          >
            <QrCode className="h-3.5 w-3.5" />
            Launch Table QR Menu
          </button>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 gap-8 px-6 py-10 lg:grid-cols-12 lg:items-start">
        {/* Left: Staff Sign-In Form */}
        <section className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-7 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            ATH Innovations · Restaurant Operating System
          </p>
          <h1 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Staff & POS Terminal Sign In
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            Sign in with your assigned restaurant role to open Cashier POS, Captain Floor, Kitchen Display, Owner Admin, or Super Admin.
          </p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Work Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:focus:border-emerald-500"
                placeholder="cashier@spiceroute.in"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:focus:border-emerald-500"
              />
            </div>

            {error && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full min-h-[44px] items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-slate-800 disabled:opacity-50 dark:bg-emerald-600 dark:hover:bg-emerald-500"
            >
              <KeyRound className="h-4 w-4" />
              {loading ? 'Authenticating...' : 'Sign In to Terminal'}
            </button>
          </form>

          <div className="mt-6 border-t border-slate-200 pt-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-medium">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Role-Based Access & Manager PIN
            </div>
            <p className="mt-1">
              Demo password: <span className="font-mono font-semibold text-slate-900 dark:text-slate-200">Demo@123</span> · Manager approval PIN for cancellations, refunds & high discounts:{' '}
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-200">1234</span>
            </p>
          </div>
        </section>

        {/* Right: Instant Role Switcher & Guest QR Table Access */}
        <section className="lg:col-span-7 space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Quick Access — Pre-Configured Demo Terminals
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Spice Route Kitchen (Pune Flagship & Baner Branch) · Click any role to sign in directly.
            </p>

            <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {demoAccounts.map((acct) => (
                <button
                  key={acct.email}
                  onClick={() => quickLogin(acct.email)}
                  disabled={loading}
                  className="group flex items-center justify-between rounded-lg border border-slate-200 px-4 py-3 text-left transition hover:border-slate-900 hover:bg-slate-50 dark:border-slate-800 dark:hover:border-emerald-500 dark:hover:bg-slate-800/60"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {ROLE_LABELS[acct.role] || acct.role}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                      {acct.name} · {acct.email}
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-slate-900 dark:group-hover:text-emerald-400" />
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Customer QR Ordering (Zero Registration)
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Simulate scanning a table QR code. Active tables allow live ordering; inactive tables block unauthorized orders.
                </p>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {qrTables.slice(0, 8).map((tbl) => {
                const active = Boolean(tbl.active_session_token) && tbl.status !== 'available' && tbl.status !== 'reserved';
                return (
                  <button
                    key={tbl.code}
                    onClick={() => onOpenCustomerQr(tbl.code, tbl.active_session_token || undefined)}
                    className="flex flex-col items-start rounded-lg border border-slate-200 px-3.5 py-2.5 text-left transition hover:border-slate-900 dark:border-slate-800 dark:hover:border-emerald-500"
                  >
                    <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">{tbl.code}</span>
                    <span className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate w-full">
                      {active ? 'Active Session' : 'Inactive (Locked)'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      </main>
      <PoweredByFooter />
    </div>
  );
}
