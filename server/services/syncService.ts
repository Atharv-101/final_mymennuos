import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Pool } from 'pg';
import { BACKUP_DIR, db, getDbPath } from '../db/database.ts';

let pgPool: Pool | null = null;
let pgSchemaInitialized = false;
let syncInFlight = false;
let syncTimer: ReturnType<typeof setInterval> | null = null;

function getPostgresConfig(): { enabled: boolean; connectionString?: string; host?: string; port?: number; database?: string; user?: string; password?: string; ssl?: boolean | { rejectUnauthorized: boolean } } {
  const url = (process.env.DATABASE_URL || process.env.CLOUD_POSTGRES_URL || '').trim();
  const sslEnabled = process.env.CLOUD_POSTGRES_SSL === 'true';
  const ssl = sslEnabled ? { rejectUnauthorized: false } : undefined;

  if (url && /^postgres(ql)?:\/\//i.test(url)) {
    return { enabled: true, connectionString: url, ssl };
  }

  const host = (process.env.CLOUD_POSTGRES_HOST || '').trim();
  const database = (process.env.CLOUD_POSTGRES_DB || '').trim();
  const user = (process.env.CLOUD_POSTGRES_USER || '').trim();
  const password = process.env.CLOUD_POSTGRES_PASSWORD || '';
  const port = Number(process.env.CLOUD_POSTGRES_PORT || 5432);

  if (host && database && user) {
    return { enabled: true, host, port, database, user, password, ssl };
  }

  return { enabled: false };
}

function getHttpSyncUrl(): string {
  return (process.env.CLOUD_SYNC_URL || '').trim();
}

function isCloudSyncConfigured(): { configured: boolean; mode: 'postgres' | 'http' | 'offline_only' } {
  if (getPostgresConfig().enabled) {
    return { configured: true, mode: 'postgres' };
  }
  if (getHttpSyncUrl().length > 0) {
    return { configured: true, mode: 'http' };
  }
  return { configured: false, mode: 'offline_only' };
}

function getOrCreatePgPool(): Pool | null {
  const cfg = getPostgresConfig();
  if (!cfg.enabled) return null;
  if (!pgPool) {
    pgPool = new Pool({
      connectionString: cfg.connectionString,
      host: cfg.host,
      port: cfg.port,
      database: cfg.database,
      user: cfg.user,
      password: cfg.password,
      ssl: cfg.ssl,
      max: 5,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
    });
    // Never crash local restaurant server if cloud PostgreSQL drops mid-idle
    pgPool.on('error', () => {
      pgSchemaInitialized = false;
    });
  }
  return pgPool;
}

async function ensurePostgresSchema(pool: Pool): Promise<void> {
  if (pgSchemaInitialized) return;
  const schemaPath = path.resolve(process.cwd(), 'migrations', 'postgres_schema.sql');
  if (fs.existsSync(schemaPath)) {
    const sql = fs.readFileSync(schemaPath, 'utf8');
    await pool.query(sql);
  }
  pgSchemaInitialized = true;
}

export function getLocalNetworkUrls(port: number): string[] {
  const urls: string[] = [];
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    for (const net of entries || []) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${port}`);
      }
    }
  }
  return urls;
}

/**
 * Enqueues a local change into SQLite sync_outbox with idempotency protection
 * so retries never create duplicate sync records, duplicate orders, duplicate bills,
 * or duplicate KOT prints.
 */
export function queueSyncEvent(params: {
  restaurantId: string | null;
  entityType: string;
  entityId: string;
  operation: 'create' | 'update' | 'delete';
  payload: Record<string, unknown>;
  idempotencyKey?: string;
}): void {
  const dedupeKey =
    params.idempotencyKey ||
    (params.operation === 'create' ? `${params.entityType}:${params.entityId}:create` : undefined);

  if (dedupeKey) {
    const existing = db
      .prepare(`SELECT id FROM sync_outbox WHERE idempotency_key = ?`)
      .get(dedupeKey) as { id: string } | undefined;
    if (existing) {
      return;
    }
  }

  const id = `syn_${crypto.randomUUID().slice(0, 12)}`;
  db.prepare(
    `INSERT INTO sync_outbox (id, restaurant_id, entity_type, entity_id, operation, payload_json, idempotency_key, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`
  ).run(
    id,
    params.restaurantId,
    params.entityType,
    params.entityId,
    params.operation,
    JSON.stringify(params.payload),
    dedupeKey || null
  );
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

  const target = isCloudSyncConfigured();
  const walMode = db.pragma('journal_mode', { simple: true });
  const port = Number(process.env.PORT || 3000);

  return {
    localServerStatus: 'online',
    sqliteMode: String(walMode).toUpperCase(),
    cloudConfigured: target.configured,
    syncMode: target.mode,
    cloudTarget:
      target.mode === 'postgres'
        ? 'PostgreSQL Cloud Sync (Server-Side Credentials)'
        : target.mode === 'http'
          ? 'Configured Cloud Sync Endpoint'
          : 'Offline-First Local Mode (Optional PostgreSQL vars not configured)',
    localNetworkUrls: getLocalNetworkUrls(port),
    pendingCount: counts?.pending || 0,
    syncedCount: counts?.synced || 0,
    failedCount: counts?.failed || 0,
    lastSyncedAt: counts?.last_synced_at || null,
  };
}

/**
 * Synchronizes local SQLite WAL outbox events to PostgreSQL (if configured) or HTTP webhook.
 * Strictly idempotent: uses ON CONFLICT guards so orders, bills, and reports are never duplicated,
 * and never triggers local KOT re-printing during synchronization.
 */
async function syncBatchToPostgres(
  rows: {
    id: string;
    restaurant_id: string | null;
    entity_type: string;
    entity_id: string;
    operation: string;
    payload_json: string;
  }[]
): Promise<{ syncedIds: string[]; failedIds: string[]; error?: string }> {
  const pool = getOrCreatePgPool();
  if (!pool) {
    return { syncedIds: [], failedIds: [], error: 'PostgreSQL not configured' };
  }

  const syncedIds: string[] = [];
  const failedIds: string[] = [];

  try {
    await ensurePostgresSchema(pool);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'PostgreSQL unreachable';
    return { syncedIds: [], failedIds: rows.map((r) => r.id), error: msg };
  }

  const client = await pool.connect();
  try {
    // 1. Ensure referenced restaurants & branches exist idempotently in PostgreSQL
    const restaurants = db.prepare(`SELECT * FROM restaurants`).all() as Record<string, unknown>[];
    for (const r of restaurants) {
      await client.query(
        `INSERT INTO restaurants (id, name, legal_name, gstin, fssai, phone, email, address, plan, status, monthly_fee, gst_rate, service_charge_rate)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           legal_name = EXCLUDED.legal_name,
           gstin = EXCLUDED.gstin,
           fssai = EXCLUDED.fssai,
           phone = EXCLUDED.phone,
           email = EXCLUDED.email,
           address = EXCLUDED.address,
           plan = EXCLUDED.plan,
           status = EXCLUDED.status,
           monthly_fee = EXCLUDED.monthly_fee,
           gst_rate = EXCLUDED.gst_rate,
           service_charge_rate = EXCLUDED.service_charge_rate`,
        [
          r.id,
          r.name,
          r.legal_name,
          r.gstin || '',
          r.fssai || '',
          r.phone || '',
          r.email || '',
          r.address || '',
          r.plan || 'pro_yearly',
          r.status || 'active',
          Number(r.monthly_fee || 0),
          Number(r.gst_rate || 5),
          Number(r.service_charge_rate || 0),
        ]
      );
    }

    const branches = db.prepare(`SELECT * FROM branches`).all() as Record<string, unknown>[];
    for (const b of branches) {
      await client.query(
        `INSERT INTO branches (id, restaurant_id, name, code, address, phone, is_active)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           code = EXCLUDED.code,
           address = EXCLUDED.address,
           phone = EXCLUDED.phone,
           is_active = EXCLUDED.is_active`,
        [b.id, b.restaurant_id, b.name, b.code, b.address || '', b.phone || '', Boolean(b.is_active)]
      );
    }

    // 2. Replicate each outbox event idempotently (no duplicate orders, bills, or reports)
    for (const row of rows) {
      try {
        await client.query('BEGIN');

        await client.query(
          `INSERT INTO sync_events (id, restaurant_id, entity_type, entity_id, operation, payload)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)
           ON CONFLICT (id) DO NOTHING`,
          [row.id, row.restaurant_id, row.entity_type, row.entity_id, row.operation, row.payload_json]
        );

        if (row.entity_type === 'order') {
          const ord = db.prepare(`SELECT * FROM orders WHERE id = ?`).get(row.entity_id) as Record<string, unknown> | undefined;
          if (ord) {
            const items = db.prepare(`SELECT * FROM order_items WHERE order_id = ?`).all(row.entity_id);
            await client.query(
              `INSERT INTO orders_cloud (id, order_number, restaurant_id, branch_id, order_type, source, customer_name, customer_phone, status, items_json)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
               ON CONFLICT (order_number) DO UPDATE SET
                 status = EXCLUDED.status,
                 customer_name = EXCLUDED.customer_name,
                 customer_phone = EXCLUDED.customer_phone,
                 items_json = EXCLUDED.items_json`,
              [
                ord.id,
                ord.order_number,
                ord.restaurant_id,
                ord.branch_id,
                ord.order_type,
                ord.source,
                ord.customer_name || '',
                ord.customer_phone || '',
                ord.status,
                JSON.stringify(items),
              ]
            );
          }
        } else if (row.entity_type === 'invoice') {
          const inv = db.prepare(`SELECT * FROM invoices WHERE id = ?`).get(row.entity_id) as Record<string, unknown> | undefined;
          if (inv) {
            await client.query(
              `INSERT INTO invoices_cloud (id, invoice_number, restaurant_id, branch_id, subtotal, discount_amount, cgst_amount, sgst_amount, grand_total, payment_status, payment_breakdown)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
               ON CONFLICT (invoice_number) DO UPDATE SET
                 payment_status = EXCLUDED.payment_status,
                 payment_breakdown = EXCLUDED.payment_breakdown`,
              [
                inv.id,
                inv.invoice_number,
                inv.restaurant_id,
                inv.branch_id,
                Number(inv.subtotal || 0),
                Number(inv.discount_amount || 0),
                Number(inv.cgst_amount || 0),
                Number(inv.sgst_amount || 0),
                Number(inv.grand_total || 0),
                inv.payment_status,
                String(inv.payment_breakdown_json || '[]'),
              ]
            );
          }
        } else if (row.entity_type === 'saved_report') {
          const rep = db.prepare(`SELECT * FROM saved_reports WHERE id = ?`).get(row.entity_id) as Record<string, unknown> | undefined;
          if (rep) {
            await client.query(
              `INSERT INTO saved_reports_cloud (id, restaurant_id, branch_id, title, report_type, date_from, date_to, summary_json, payload_json, created_by_name)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10)
               ON CONFLICT (id) DO NOTHING`,
              [
                rep.id,
                rep.restaurant_id,
                rep.branch_id || null,
                rep.title,
                rep.report_type,
                rep.date_from,
                rep.date_to,
                String(rep.summary_json || '{}'),
                String(rep.payload_json || '{}'),
                rep.created_by_name || 'System',
              ]
            );
          }
        }

        await client.query('COMMIT');
        syncedIds.push(row.id);
      } catch {
        await client.query('ROLLBACK').catch(() => {});
        failedIds.push(row.id);
      }
    }
    return { syncedIds, failedIds };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'PostgreSQL sync error';
    return { syncedIds, failedIds: rows.filter((r) => !syncedIds.includes(r.id)).map((r) => r.id), error: msg };
  } finally {
    client.release();
  }
}

export async function runCloudSync(restaurantId?: string | null): Promise<{
  synced: number;
  failed: number;
  message: string;
}> {
  if (syncInFlight) {
    return { synced: 0, failed: 0, message: 'Cloud synchronization already in progress.' };
  }

  const target = isCloudSyncConfigured();
  if (!target.configured) {
    return {
      synced: 0,
      failed: 0,
      message: 'Running in Offline-First Local Mode (no cloud PostgreSQL credentials configured). All orders, bills, KOTs, and reports remain safely persisted in local SQLite WAL.',
    };
  }

  const rows = (restaurantId
    ? db.prepare(`SELECT * FROM sync_outbox WHERE status IN ('pending','failed') AND restaurant_id = ? ORDER BY created_at ASC LIMIT 50`).all(restaurantId)
    : db.prepare(`SELECT * FROM sync_outbox WHERE status IN ('pending','failed') ORDER BY created_at ASC LIMIT 50`).all()) as {
    id: string;
    restaurant_id: string | null;
    entity_type: string;
    entity_id: string;
    operation: string;
    payload_json: string;
  }[];

  if (rows.length === 0) {
    return { synced: 0, failed: 0, message: 'All local transactions are already synchronized.' };
  }

  syncInFlight = true;
  try {
    if (target.mode === 'postgres') {
      const result = await syncBatchToPostgres(rows);
      const markSynced = db.prepare(`UPDATE sync_outbox SET status = 'synced', attempts = attempts + 1, synced_at = datetime('now') WHERE id = ?`);
      const markFailed = db.prepare(`UPDATE sync_outbox SET status = 'failed', attempts = attempts + 1 WHERE id = ?`);
      const tx = db.transaction(() => {
        for (const id of result.syncedIds) markSynced.run(id);
        for (const id of result.failedIds) markFailed.run(id);
      });
      tx();

      if (result.error && result.syncedIds.length === 0) {
        return {
          synced: 0,
          failed: result.failedIds.length,
          message: `Cloud PostgreSQL unreachable (${result.error}). Deferred safely; local POS continues offline.`,
        };
      }
      return {
        synced: result.syncedIds.length,
        failed: result.failedIds.length,
        message: `Synchronized ${result.syncedIds.length} records to PostgreSQL (${result.failedIds.length} deferred).`,
      };
    }

    // Fallback: Optional HTTP Cloud Sync Webhook
    const cloudUrl = getHttpSyncUrl();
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
  } finally {
    syncInFlight = false;
  }
}

/**
 * Starts a non-blocking background sync loop that automatically synchronizes
 * pending SQLite outbox records with PostgreSQL whenever internet connectivity returns.
 * Does nothing when cloud credentials are not configured.
 */
export function startBackgroundSyncWorker(): void {
  if (syncTimer) return;
  const intervalMs = Math.max(10_000, Number(process.env.CLOUD_SYNC_INTERVAL_MS || 30_000));
  syncTimer = setInterval(() => {
    if (!isCloudSyncConfigured().configured) return;
    runCloudSync(null).catch(() => {
      // Silently stay in offline mode; retry on next interval
    });
  }, intervalMs);
  if (typeof syncTimer.unref === 'function') {
    syncTimer.unref();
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
