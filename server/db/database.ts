import fs from 'fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import path from 'path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const BACKUP_DIR = path.resolve(DATA_DIR, 'backups');
const DB_PATH = path.resolve(process.cwd(), process.env.SQLITE_DB_PATH || './data/mymenuos.db');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

const rawDb = new DatabaseSync(DB_PATH);

function normalizeParams(args: unknown[]): SQLInputValue[] {
  return args.map((v) => {
    if (v === undefined || v === null) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'number' || typeof v === 'string' || typeof v === 'bigint' || v instanceof Uint8Array) {
      return v;
    }
    return String(v);
  });
}

function toPlainObject<T>(row: T): T {
  if (row && typeof row === 'object') {
    return { ...(row as Record<string, unknown>) } as T;
  }
  return row;
}

let txDepth = 0;

export const db = {
  exec(sql: string): void {
    rawDb.exec(sql);
  },
  prepare(sql: string) {
    const stmt = rawDb.prepare(sql);
    return {
      run(...args: unknown[]) {
        return stmt.run(...normalizeParams(args));
      },
      get(...args: unknown[]) {
        return toPlainObject(stmt.get(...normalizeParams(args)));
      },
      all(...args: unknown[]) {
        return stmt.all(...normalizeParams(args)).map((r) => toPlainObject(r));
      },
    };
  },
  pragma(sql: string, opts?: { simple?: boolean }): unknown {
    const rows = rawDb.prepare(`PRAGMA ${sql}`).all() as Record<string, unknown>[];
    if (opts?.simple) {
      const first = rows[0];
      return first ? Object.values(first)[0] : undefined;
    }
    return rows.map((r) => toPlainObject(r));
  },
  transaction<T extends (...args: never[]) => unknown>(fn: T): T {
    return ((...args: Parameters<T>): ReturnType<T> => {
      const isOuter = txDepth === 0;
      const sp = `sp_${txDepth}`;
      txDepth += 1;
      rawDb.exec(isOuter ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
      try {
        const result = fn(...args);
        rawDb.exec(isOuter ? 'COMMIT' : `RELEASE SAVEPOINT ${sp}`);
        return result as ReturnType<T>;
      } catch (err) {
        rawDb.exec(isOuter ? 'ROLLBACK' : `ROLLBACK TO SAVEPOINT ${sp}`);
        throw err;
      } finally {
        txDepth -= 1;
      }
    }) as T;
  },
  async backup(destPath: string): Promise<void> {
    const resolved = path.resolve(destPath);
    if (fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
    const escaped = resolved.replace(/'/g, "''");
    rawDb.exec(`VACUUM INTO '${escaped}'`);
  },
};

// Enable WAL mode and production SQLite pragmas for offline-first crash resilience
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS restaurants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      legal_name TEXT NOT NULL,
      gstin TEXT NOT NULL DEFAULT '',
      fssai TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      plan TEXT NOT NULL DEFAULT 'pro_yearly',
      status TEXT NOT NULL DEFAULT 'active',
      trial_ends_at TEXT,
      subscription_expires_at TEXT,
      monthly_fee REAL NOT NULL DEFAULT 2499,
      features_json TEXT NOT NULL DEFAULT '{"qr_ordering":true,"inventory":true,"multi_branch":true,"kds":true,"cloud_sync":true}',
      gst_rate REAL NOT NULL DEFAULT 5.0,
      service_charge_rate REAL NOT NULL DEFAULT 0.0,
      auto_round INTEGER NOT NULL DEFAULT 1,
      currency TEXT NOT NULL DEFAULT 'INR',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS branches (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT REFERENCES restaurants(id) ON DELETE CASCADE,
      branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL CHECK (role IN ('super_admin','owner','manager','cashier','captain','kitchen')),
      password_hash TEXT NOT NULL,
      pin_hash TEXT,
      permissions_json TEXT NOT NULL DEFAULT '{}',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dining_tables (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      floor_zone TEXT NOT NULL DEFAULT 'Main Hall',
      capacity INTEGER NOT NULL DEFAULT 4,
      status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','occupied','preparing','ready','bill_requested','reserved')),
      captain_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      active_session_token TEXT,
      occupied_at TEXT,
      merged_into_table_id TEXT REFERENCES dining_tables(id) ON DELETE SET NULL,
      pos_x INTEGER NOT NULL DEFAULT 0,
      pos_y INTEGER NOT NULL DEFAULT 0,
      UNIQUE(branch_id, code)
    );

    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      name_hi TEXT NOT NULL DEFAULT '',
      name_mr TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT 'Main Kitchen',
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS menu_items (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      name_hi TEXT NOT NULL DEFAULT '',
      name_mr TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      price REAL NOT NULL,
      cost_price REAL NOT NULL DEFAULT 0,
      is_veg INTEGER NOT NULL DEFAULT 1,
      department TEXT NOT NULL DEFAULT 'Main Kitchen',
      image_url TEXT NOT NULL DEFAULT '',
      variants_json TEXT NOT NULL DEFAULT '[]',
      addons_json TEXT NOT NULL DEFAULT '[]',
      is_available INTEGER NOT NULL DEFAULT 1,
      prep_time_mins INTEGER NOT NULL DEFAULT 15,
      gst_rate REAL NOT NULL DEFAULT 5.0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      order_number TEXT NOT NULL UNIQUE,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      table_id TEXT REFERENCES dining_tables(id) ON DELETE SET NULL,
      order_type TEXT NOT NULL DEFAULT 'dine_in' CHECK (order_type IN ('dine_in','takeaway','parcel')),
      source TEXT NOT NULL DEFAULT 'captain' CHECK (source IN ('qr','captain','cashier')),
      captain_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      customer_id TEXT,
      customer_name TEXT NOT NULL DEFAULT '',
      customer_phone TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','billed','cancelled')),
      notes TEXT NOT NULL DEFAULT '',
      idempotency_key TEXT UNIQUE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS kots (
      id TEXT PRIMARY KEY,
      kot_number TEXT NOT NULL UNIQUE,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      table_id TEXT REFERENCES dining_tables(id) ON DELETE SET NULL,
      department TEXT NOT NULL DEFAULT 'Main Kitchen',
      kot_type TEXT NOT NULL DEFAULT 'regular' CHECK (kot_type IN ('regular','cancellation')),
      source_label TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','preparing','ready','served','cancelled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      kot_id TEXT REFERENCES kots(id) ON DELETE SET NULL,
      menu_item_id TEXT NOT NULL REFERENCES menu_items(id),
      item_name TEXT NOT NULL,
      department TEXT NOT NULL DEFAULT 'Main Kitchen',
      quantity INTEGER NOT NULL,
      unit_price REAL NOT NULL,
      variant_name TEXT NOT NULL DEFAULT '',
      addons_json TEXT NOT NULL DEFAULT '[]',
      addons_total REAL NOT NULL DEFAULT 0,
      instructions TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','preparing','ready','served','cancelled')),
      cancel_reason TEXT NOT NULL DEFAULT '',
      cancelled_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS service_requests (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      table_id TEXT NOT NULL REFERENCES dining_tables(id) ON DELETE CASCADE,
      request_type TEXT NOT NULL CHECK (request_type IN ('call_captain','request_bill','water','cutlery','other')),
      message TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','resolved')),
      resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      invoice_number TEXT NOT NULL UNIQUE,
      order_id TEXT NOT NULL REFERENCES orders(id),
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      table_id TEXT REFERENCES dining_tables(id) ON DELETE SET NULL,
      cashier_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      customer_name TEXT NOT NULL DEFAULT 'Walk-in Guest',
      customer_phone TEXT NOT NULL DEFAULT '',
      subtotal REAL NOT NULL,
      discount_type TEXT NOT NULL DEFAULT 'none' CHECK (discount_type IN ('none','percent','fixed')),
      discount_value REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      cgst_amount REAL NOT NULL DEFAULT 0,
      sgst_amount REAL NOT NULL DEFAULT 0,
      gst_rate REAL NOT NULL DEFAULT 5.0,
      service_charge REAL NOT NULL DEFAULT 0,
      round_off REAL NOT NULL DEFAULT 0,
      grand_total REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      balance_due REAL NOT NULL DEFAULT 0,
      payment_status TEXT NOT NULL DEFAULT 'paid' CHECK (payment_status IN ('paid','partial','pending','refunded')),
      payment_breakdown_json TEXT NOT NULL DEFAULT '[]',
      split_label TEXT NOT NULL DEFAULT '',
      refund_amount REAL NOT NULL DEFAULT 0,
      refund_reason TEXT NOT NULL DEFAULT '',
      items_snapshot_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS cashier_shifts (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      cashier_id TEXT NOT NULL REFERENCES users(id),
      opening_cash REAL NOT NULL DEFAULT 0,
      closing_cash REAL,
      expected_cash REAL,
      cash_sales REAL NOT NULL DEFAULT 0,
      upi_sales REAL NOT NULL DEFAULT 0,
      card_sales REAL NOT NULL DEFAULT 0,
      total_sales REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
      notes TEXT NOT NULL DEFAULT '',
      opened_at TEXT NOT NULL DEFAULT (datetime('now')),
      closed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS printers (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      department TEXT NOT NULL DEFAULT 'Main Kitchen',
      role TEXT NOT NULL DEFAULT 'kot' CHECK (role IN ('kot','bill')),
      connection_type TEXT NOT NULL DEFAULT 'lan' CHECK (connection_type IN ('lan','usb','bluetooth','spooler')),
      host TEXT NOT NULL DEFAULT '',
      port INTEGER NOT NULL DEFAULT 9100,
      paper_width_mm INTEGER NOT NULL DEFAULT 80 CHECK (paper_width_mm IN (58, 80)),
      status TEXT NOT NULL DEFAULT 'ready',
      last_error TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS print_jobs (
      id TEXT PRIMARY KEY,
      idempotency_key TEXT UNIQUE,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      printer_id TEXT REFERENCES printers(id) ON DELETE SET NULL,
      job_type TEXT NOT NULL CHECK (job_type IN ('kot','cancel_kot','invoice','test')),
      reference_id TEXT NOT NULL,
      reference_number TEXT NOT NULL,
      paper_width_mm INTEGER NOT NULL DEFAULT 80,
      plain_text TEXT NOT NULL,
      escpos_base64 TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','printed','failed','retrying')),
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      printed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS ingredients (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      sku TEXT NOT NULL DEFAULT '',
      unit TEXT NOT NULL DEFAULT 'kg',
      current_stock REAL NOT NULL DEFAULT 0,
      min_stock REAL NOT NULL DEFAULT 5,
      unit_cost REAL NOT NULL DEFAULT 0,
      supplier_id TEXT,
      expiry_date TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS recipes (
      id TEXT PRIMARY KEY,
      menu_item_id TEXT NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
      ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
      qty_per_serving REAL NOT NULL,
      UNIQUE(menu_item_id, ingredient_id)
    );

    CREATE TABLE IF NOT EXISTS inventory_logs (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
      change_qty REAL NOT NULL,
      reason TEXT NOT NULL CHECK (reason IN ('order_deduction','purchase','adjustment','wastage','expiry','return')),
      notes TEXT NOT NULL DEFAULT '',
      reference_id TEXT NOT NULL DEFAULT '',
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      contact_person TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      gstin TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Produce & Groceries',
      balance_payable REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id TEXT PRIMARY KEY,
      po_number TEXT NOT NULL UNIQUE,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      supplier_id TEXT NOT NULL REFERENCES suppliers(id),
      items_json TEXT NOT NULL DEFAULT '[]',
      total_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered','received','cancelled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      received_at TEXT
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_mode TEXT NOT NULL DEFAULT 'cash',
      expense_date TEXT NOT NULL DEFAULT (date('now')),
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reservations (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      table_id TEXT REFERENCES dining_tables(id) ON DELETE SET NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      party_size INTEGER NOT NULL DEFAULT 2,
      reserved_for TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','seated','completed','cancelled')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      visits INTEGER NOT NULL DEFAULT 1,
      total_spent REAL NOT NULL DEFAULT 0,
      loyalty_points INTEGER NOT NULL DEFAULT 0,
      last_visit_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(restaurant_id, phone)
    );

    CREATE TABLE IF NOT EXISTS offers (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      title TEXT NOT NULL,
      discount_type TEXT NOT NULL CHECK (discount_type IN ('percent','fixed')),
      discount_value REAL NOT NULL,
      min_order_amount REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      valid_until TEXT
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT,
      branch_id TEXT,
      user_id TEXT,
      user_name TEXT NOT NULL DEFAULT 'System',
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT '',
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sync_outbox (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      operation TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','synced','failed')),
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      synced_at TEXT
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      subject TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','critical')),
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved')),
      message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS saved_reports (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      report_type TEXT NOT NULL DEFAULT 'comprehensive',
      date_from TEXT NOT NULL,
      date_to TEXT NOT NULL,
      all_branches INTEGER NOT NULL DEFAULT 0,
      summary_json TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_by TEXT,
      created_by_name TEXT NOT NULL DEFAULT 'System',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_orders_branch_status ON orders(branch_id, status);
    CREATE INDEX IF NOT EXISTS idx_orders_rest_created ON orders(restaurant_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_kots_branch_status ON kots(branch_id, status);
    CREATE INDEX IF NOT EXISTS idx_invoices_branch_created ON invoices(branch_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_saved_reports_rest_created ON saved_reports(restaurant_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_sync_outbox_status ON sync_outbox(status);
    CREATE INDEX IF NOT EXISTS idx_print_jobs_status ON print_jobs(status);
  `);

  // Non-destructive schema evolution for existing local SQLite databases
  const ensureColumn = (table: string, column: string, definition: string) => {
    const cols = db.pragma(`table_info(${table})`) as { name: string }[];
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };
  ensureColumn('sync_outbox', 'idempotency_key', 'TEXT');
  ensureColumn('invoices', 'idempotency_key', 'TEXT');
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_outbox_idempotency ON sync_outbox(idempotency_key) WHERE idempotency_key IS NOT NULL`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_idempotency ON invoices(idempotency_key) WHERE idempotency_key IS NOT NULL`);
}

export function getDbPath(): string {
  return DB_PATH;
}
