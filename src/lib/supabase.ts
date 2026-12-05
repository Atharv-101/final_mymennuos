import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Safe local Supabase defaults when environment variables are not explicitly provided
const DEFAULT_LOCAL_SUPABASE_URL = 'http://127.0.0.1:54321';
const DEFAULT_LOCAL_SUPABASE_ANON_KEY = 'local-offline-first-anon-key';

const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
const envUrl = (metaEnv?.VITE_SUPABASE_URL || '').trim();
const envAnonKey = (metaEnv?.VITE_SUPABASE_ANON_KEY || '').trim();

export const SUPABASE_URL =
  envUrl && /^https?:\/\//i.test(envUrl) ? envUrl : DEFAULT_LOCAL_SUPABASE_URL;

export const SUPABASE_ANON_KEY = envAnonKey || DEFAULT_LOCAL_SUPABASE_ANON_KEY;

// Tracks whether an explicit Supabase URL/key was provided via environment variables
export const hasExplicitSupabaseEnv = Boolean(
  envUrl && /^https?:\/\//i.test(envUrl) && envAnonKey
);

// Always-initialized Supabase client instance (uses local defaults when env vars are unset)
export const supabase: SupabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});

export function isSupabaseConfigured(): boolean {
  return hasExplicitSupabaseEnv;
}

export function getSupabaseClient(): SupabaseClient {
  return supabase;
}

const SNAPSHOT_TABLE = 'mymenuos_snapshots';
const SNAPSHOT_ID = 'primary_pos_state';
const PENDING_SYNC_KEY = 'mymenuos_supabase_pending_sync';

let unreachableUntil = 0;

function isSyncAllowedNow(): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  if (Date.now() < unreachableUntil) {
    return false;
  }
  // If using local default without explicit env, only attempt when running on localhost
  if (!hasExplicitSupabaseEnv && typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host !== 'localhost' && host !== '127.0.0.1') {
      return false;
    }
  }
  return true;
}

export async function loadSupabaseSnapshot<T>(): Promise<T | null> {
  if (!isSyncAllowedNow()) return null;
  try {
    const { data, error } = await supabase
      .from(SNAPSHOT_TABLE)
      .select('state')
      .eq('id', SNAPSHOT_ID)
      .maybeSingle();
    if (error || !data || !data.state) {
      if (error) unreachableUntil = Date.now() + 30_000;
      return null;
    }
    return data.state as T;
  } catch {
    unreachableUntil = Date.now() + 30_000;
    return null;
  }
}

export async function saveSupabaseSnapshot(
  state: unknown
): Promise<{ ok: boolean; error?: string; offlineQueued?: boolean }> {
  if (!isSyncAllowedNow()) {
    try {
      localStorage.setItem(PENDING_SYNC_KEY, '1');
    } catch {
      // Ignore storage quota errors
    }
    return { ok: false, offlineQueued: true, error: 'Offline — queued for automatic Supabase sync' };
  }

  try {
    const { error } = await supabase.from(SNAPSHOT_TABLE).upsert(
      {
        id: SNAPSHOT_ID,
        state,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
    if (error) {
      unreachableUntil = Date.now() + 30_000;
      try {
        localStorage.setItem(PENDING_SYNC_KEY, '1');
      } catch {
        // Ignore
      }
      return { ok: false, offlineQueued: true, error: error.message };
    }
    try {
      localStorage.removeItem(PENDING_SYNC_KEY);
    } catch {
      // Ignore
    }
    return { ok: true };
  } catch (err: unknown) {
    unreachableUntil = Date.now() + 30_000;
    try {
      localStorage.setItem(PENDING_SYNC_KEY, '1');
    } catch {
      // Ignore
    }
    return {
      ok: false,
      offlineQueued: true,
      error: err instanceof Error ? err.message : 'Supabase offline',
    };
  }
}

export function hasPendingSupabaseSync(): boolean {
  try {
    return localStorage.getItem(PENDING_SYNC_KEY) === '1';
  } catch {
    return false;
  }
}
