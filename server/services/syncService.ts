import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { BACKUP_DIR, db, getDbPath } from '../db/database.ts';

export function queueSyncEvent(params: {
  restaurantId: string | null;
  entityType: string;
  entityId: string;
  operation: 'create' | 'update' | 'delete';
  payload: Record<string, unknown>;
}): void {
  const id = `syn_${crypto.randomUUID().slice(0, 12)}`;
  db.prepare(
    `INSERT INTO sync_outbox (id, restaurant_id, entity_type, entity_id, operation, payload_json, status)
     VALUES (?, ?, ?, ?, ?, ?, 'pending')`
  ).run(id, params.restaurantId, params.entityType, params.entityId, params.operation, JSON.stringify(params.payload));
}

export function getSyncStatus(restaurantId?: string | null) {
  const where = restaurantId ? `WHERE restaurant_id = ?` : '';
  const args = restaurantId ? [restaurantId] : [];
  const counts = db
    .prepare(
      `SELECT
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
        SUM(CASE WHEN status = 'synced' THEN 1 ELSE 0 END) as synced,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed,
        MAX(synced_at) as last_synced_at
       FROM sync_outbox ${where}`
    )
    .get(...args) as { pending: number | null; synced: number | null; failed: number | null; last_synced_at: string | null };

  const cloudConfigured = Boolean(process.env.CLOUD_SYNC_URL && process.env.CLOUD_SYNC_URL.trim().length > 0);
  const walMode = db.pragma('journal_mode', { simple: true });

  return {
    localServerStatus: 'online',
    sqliteMode: String(walMode).toUpperCase(),
    cloudConfigured,
    cloudTarget: cloudConfigured ? 'Configured Cloud Sync Endpoint' : 'Local-Only (Configure CLOUD_SYNC_URL for PostgreSQL Sync)',
    pendingCount: counts?.pending || 0,
    syncedCount: counts?.synced || 0,
    failedCount: counts?.failed || 0,
    lastSyncedAt: counts?.last_synced_at || null,
  };
}

export async function runCloudSync(restaurantId?: string | null): Promise<{
  synced: number;
  failed: number;
  message: string;
}> {
  const cloudUrl = process.env.CLOUD_SYNC_URL?.trim();
  if (!cloudUrl) {
    return {
      synced: 0,
      failed: 0,
      message: 'Cloud sync endpoint is not configured (CLOUD_SYNC_URL). All data remains safely persisted in local SQLite WAL storage.',
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(cloudUrl);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      throw new Error('Invalid sync protocol');
    }
    const host = parsedUrl.hostname.toLowerCase();
    if (host === '169.254.169.254' || host === 'localhost' || host === '127.0.0.1') {
      throw new Error('Disallowed sync host');
    }
  } catch {
    return { synced: 0, failed: 0, message: 'Invalid CLOUD_SYNC_URL configuration.' };
  }

  const rows = (restaurantId
    ? db.prepare(`SELECT * FROM sync_outbox WHERE status IN ('pending','failed') AND restaurant_id = ? ORDER BY created_at ASC LIMIT 50`).all(restaurantId)
    : db.prepare(`SELECT * FROM sync_outbox WHERE status IN ('pending','failed') ORDER BY created_at ASC LIMIT 50`).all()) as {
    id: string;
    entity_type: string;
    entity_id: string;
    operation: string;
    payload_json: string;
  }[];

  if (rows.length === 0) {
    return { synced: 0, failed: 0, message: 'All local transactions are already synchronized.' };
  }

  try {
    const resp = await fetch(parsedUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: rows }),
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const markSynced = db.prepare(`UPDATE sync_outbox SET status = 'synced', attempts = attempts + 1, synced_at = datetime('now') WHERE id = ?`);
    const tx = db.transaction(() => {
      for (const r of rows) markSynced.run(r.id);
    });
    tx();
    return { synced: rows.length, failed: 0, message: `Synchronized ${rows.length} events to cloud.` };
  } catch (err: unknown) {
    const markFailed = db.prepare(`UPDATE sync_outbox SET status = 'failed', attempts = attempts + 1 WHERE id = ?`);
    const tx = db.transaction(() => {
      for (const r of rows) markFailed.run(r.id);
    });
    tx();
    const msg = err instanceof Error ? err.message : 'Network unavailable';
    return { synced: 0, failed: rows.length, message: `Cloud sync deferred (${msg}). Local operations unaffected.` };
  }
}

export async function createDatabaseBackup(label = 'manual'): Promise<{ filename: string; sizeBytes: number; createdAt: string }> {
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'manual';
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `mymenuos_${safeLabel}_${ts}.db`;
  const target = path.resolve(BACKUP_DIR, filename);
  if (!target.startsWith(BACKUP_DIR + path.sep)) {
    throw new Error('Invalid backup path');
  }
  await db.backup(target);
  const stat = fs.statSync(target);
  return { filename, sizeBytes: stat.size, createdAt: stat.mtime.toISOString() };
}

export function listDatabaseBackups(): { filename: string; sizeBytes: number; createdAt: string }[] {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => f.endsWith('.db'))
    .map((filename) => {
      const full = path.resolve(BACKUP_DIR, filename);
      const stat = fs.statSync(full);
      return { filename, sizeBytes: stat.size, createdAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function verifyBackupFile(filename: string): string {
  const clean = path.basename(filename);
  const target = path.resolve(BACKUP_DIR, clean);
  if (!target.startsWith(BACKUP_DIR + path.sep) || !fs.existsSync(target) || !clean.endsWith('.db')) {
    throw new Error('Backup file not found');
  }
  return target;
}

export function getDatabaseFileInfo() {
  const p = getDbPath();
  const stat = fs.existsSync(p) ? fs.statSync(p) : null;
  return {
    path: p,
    sizeBytes: stat?.size || 0,
    walMode: String(db.pragma('journal_mode', { simple: true })).toUpperCase(),
  };
}
