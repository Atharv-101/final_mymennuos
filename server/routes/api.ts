import crypto from 'crypto';
import express, { type Router } from 'express';
import QRCode from 'qrcode';
import type { Server as SocketIOServer } from 'socket.io';
import { z } from 'zod';
import {
  type AuthedRequest,
  createSession,
  requireAuth,
  requireRole,
  revokeSession,
  verifyManagerPin,
  verifySecret,
  writeAuditLog,
} from '../auth/auth.ts';
import { db } from '../db/database.ts';
import { deductInventoryForItems } from '../services/inventoryService.ts';
import {
  dispatchPrintJob,
  enqueueAndPrintInvoice,
  enqueueAndPrintKot,
} from '../services/printerService.ts';
import { queueSyncEvent } from '../services/syncService.ts';

function nextSequence(prefix: string, table: 'orders' | 'kots' | 'invoices'): string {
  const row = db.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as { c: number };
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `${prefix}-${datePart}-${String((row?.c || 0) + 1).padStart(3, '0')}`;
}

function getEffectiveTenant(req: AuthedRequest): { restaurantId: string; branchId: string } {
  const qRest = typeof req.query.restaurantId === 'string' ? req.query.restaurantId : undefined;
  const qBranch = typeof req.query.branchId === 'string' ? req.query.branchId : undefined;

  if (req.user?.role === 'super_admin') {
    const firstRest = (db.prepare(`SELECT id FROM restaurants LIMIT 1`).get() as { id: string } | undefined)?.id || 'rest_spiceroute';
    const restaurantId = qRest || firstRest;
    const firstBranch = (db.prepare(`SELECT id FROM branches WHERE restaurant_id = ? LIMIT 1`).get(restaurantId) as { id: string } | undefined)?.id || 'br_pune_kp';
    return { restaurantId, branchId: qBranch || firstBranch };
  }

  const restaurantId = req.user?.restaurant_id || 'rest_spiceroute';
  let branchId = req.user?.branch_id || '';
  if (qBranch) {
    const valid = db.prepare(`SELECT id FROM branches WHERE id = ? AND restaurant_id = ?`).get(qBranch, restaurantId) as { id: string } | undefined;
    if (valid) branchId = valid.id;
  }
  if (!branchId) {
    const b = db.prepare(`SELECT id FROM branches WHERE restaurant_id = ? LIMIT 1`).get(restaurantId) as { id: string } | undefined;
    branchId = b?.id || 'br_pune_kp';
  }
  return { restaurantId, branchId };
}

function recomputeTableStatus(tableId: string): void {
  const table = db.prepare(`SELECT status FROM dining_tables WHERE id = ?`).get(tableId) as { status: string } | undefined;
  if (!table || table.status === 'bill_requested') return;

  const activeOrder = db
    .prepare(`SELECT id FROM orders WHERE table_id = ? AND status = 'active' LIMIT 1`)
    .get(tableId) as { id: string } | undefined;

  if (!activeOrder) return;

  const kots = db
    .prepare(`SELECT status FROM kots WHERE order_id = ? AND kot_type = 'regular' AND status != 'cancelled'`)
    .all(activeOrder.id) as { status: string }[];

  if (kots.some((k) => k.status === 'ready')) {
    db.prepare(`UPDATE dining_tables SET status = 'ready' WHERE id = ?`).run(tableId);
  } else if (kots.some((k) => k.status === 'preparing' || k.status === 'received')) {
    db.prepare(`UPDATE dining_tables SET status = 'preparing' WHERE id = ?`).run(tableId);
  } else {
    db.prepare(`UPDATE dining_tables SET status = 'occupied' WHERE id = ?`).run(tableId);
  }
}

const orderItemInputSchema = z.object({
  menuItemId: z.string().min(1),
  quantity: z.number().int().min(1).max(50),
  variantName: z.string().max(80).optional().default(''),
  addons: z.array(z.object({ name: z.string(), price: z.number().min(0) })).optional().default([]),
  instructions: z.string().max(240).optional().default(''),
});

export function createCoreApiRouter(io: SocketIOServer): Router {
  const router = express.Router();

  // ==================== AUTHENTICATION ====================
  router.get('/auth/demo-accounts', (_req, res) => {
    const accounts = db
      .prepare(
        `SELECT u.name, u.email, u.role, r.name as restaurant_name
         FROM users u
         LEFT JOIN restaurants r ON r.id = u.restaurant_id
         WHERE u.is_active = 1
         ORDER BY CASE u.role
           WHEN 'owner' THEN 1
           WHEN 'cashier' THEN 2
           WHEN 'captain' THEN 3
           WHEN 'kitchen' THEN 4
           WHEN 'manager' THEN 5
           WHEN 'super_admin' THEN 6
           ELSE 7 END`
      )
      .all();
    res.json({ accounts, demoPasswordHint: 'Demo@123', managerPinHint: '1234' });
  });

  router.post('/auth/login', (req, res) => {
    const parsed = z
      .object({
        email: z.string().email(),
        password: z.string().min(4),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid email and password are required' });
      return;
    }

    const row = db
      .prepare(
        `SELECT u.*, r.name as restaurant_name, r.status as restaurant_status, b.name as branch_name
         FROM users u
         LEFT JOIN restaurants r ON r.id = u.restaurant_id
         LEFT JOIN branches b ON b.id = u.branch_id
         WHERE LOWER(u.email) = LOWER(?) AND u.is_active = 1`
      )
      .get(parsed.data.email) as
      | {
          id: string;
          restaurant_id: string | null;
          branch_id: string | null;
          name: string;
          email: string;
          role: string;
          password_hash: string;
          permissions_json: string;
          restaurant_name?: string;
          restaurant_status?: string;
          branch_name?: string;
        }
      | undefined;

    if (!row || !verifySecret(parsed.data.password, row.password_hash)) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    if (row.role !== 'super_admin' && row.restaurant_status === 'suspended') {
      res.status(403).json({ error: 'Restaurant subscription is suspended. Contact ATH Innovations support.' });
      return;
    }

    const token = createSession(row.id);
    writeAuditLog({
      restaurantId: row.restaurant_id,
      branchId: row.branch_id,
      userId: row.id,
      userName: row.name,
      action: 'USER_LOGIN',
      entityType: 'user',
      entityId: row.id,
    });

    res.json({
      token,
      user: {
        id: row.id,
        restaurant_id: row.restaurant_id,
        branch_id: row.branch_id,
        name: row.name,
        email: row.email,
        role: row.role,
        restaurant_name: row.restaurant_name || 'ATH Innovations SaaS',
        branch_name: row.branch_name || 'Global Control',
        permissions: JSON.parse(row.permissions_json || '{}'),
      },
    });
  });

  router.post('/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    if (req.authToken) revokeSession(req.authToken);
    res.json({ ok: true });
  });

  router.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const rest = req.user?.restaurant_id
      ? db.prepare(`SELECT id, name, gstin, gst_rate, service_charge_rate, auto_round, plan, status FROM restaurants WHERE id = ?`).get(req.user.restaurant_id)
      : null;
    const branches = req.user?.restaurant_id
      ? db.prepare(`SELECT * FROM branches WHERE restaurant_id = ? AND is_active = 1`).all(req.user.restaurant_id)
      : db.prepare(`SELECT * FROM branches WHERE is_active = 1`).all();
    res.json({ user: req.user, restaurant: rest, branches });
  });

  // ==================== PUBLIC CUSTOMER QR PANEL ====================
  router.get('/qr/tables-public', (_req, res) => {
    const tables = db
      .prepare(
        `SELECT t.id, t.code, t.name, t.floor_zone, t.status, t.active_session_token, b.name as branch_name
         FROM dining_tables t
         JOIN branches b ON b.id = t.branch_id
         WHERE t.branch_id = 'br_pune_kp'
         ORDER BY t.code ASC`
      )
      .all();
    res.json({ tables });
  });

  router.get('/qr/table/:tableCode', (req, res) => {
    const tableCode = req.params.tableCode.toUpperCase();
    const sessionToken = typeof req.query.session === 'string' ? req.query.session : '';

    const table = db
      .prepare(
        `SELECT t.*, r.name as restaurant_name, r.address as restaurant_address, r.gst_rate, r.service_charge_rate, b.name as branch_name, u.name as captain_name
         FROM dining_tables t
         JOIN restaurants r ON r.id = t.restaurant_id
         JOIN branches b ON b.id = t.branch_id
         LEFT JOIN users u ON u.id = t.captain_id
         WHERE UPPER(t.code) = ?
         LIMIT 1`
      )
      .get(tableCode) as
      | {
          id: string;
          restaurant_id: string;
          branch_id: string;
          code: string;
          name: string;
          floor_zone: string;
          status: string;
          active_session_token: string | null;
          restaurant_name: string;
          restaurant_address: string;
          gst_rate: number;
          service_charge_rate: number;
          branch_name: string;
          captain_name: string | null;
        }
      | undefined;

    if (!table) {
      res.status(404).json({ error: 'Table not found' });
      return;
    }

    const sessionActive =
      Boolean(table.active_session_token) &&
      table.status !== 'available' &&
      table.status !== 'reserved' &&
      (!sessionToken || sessionToken === table.active_session_token);

    const categories = db
      .prepare(`SELECT * FROM categories WHERE restaurant_id = ? AND is_active = 1 ORDER BY sort_order ASC`)
      .all(table.restaurant_id);
    const items = db
      .prepare(`SELECT * FROM menu_items WHERE restaurant_id = ? ORDER BY name ASC`)
      .all(table.restaurant_id);

    const activeOrder = db
      .prepare(`SELECT * FROM orders WHERE table_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1`)
      .get(table.id) as { id: string; order_number: string } | undefined;

    const orderItems = activeOrder
      ? db.prepare(`SELECT * FROM order_items WHERE order_id = ? ORDER BY created_at ASC`).all(activeOrder.id)
      : [];

    const kots = activeOrder
      ? db.prepare(`SELECT * FROM kots WHERE order_id = ? ORDER BY created_at DESC`).all(activeOrder.id)
      : [];

    const pendingRequests = db
      .prepare(`SELECT * FROM service_requests WHERE table_id = ? AND status = 'pending' ORDER BY created_at DESC`)
      .all(table.id);

    res.json({
      table: {
        id: table.id,
        code: table.code,
        name: table.name,
        floor_zone: table.floor_zone,
        status: table.status,
        captain_name: table.captain_name,
        restaurant_name: table.restaurant_name,
        restaurant_address: table.restaurant_address,
        branch_name: table.branch_name,
        gst_rate: table.gst_rate,
        service_charge_rate: table.service_charge_rate,
        session_active: sessionActive,
        session_token: sessionActive ? table.active_session_token : null,
      },
      categories,
      items,
      activeOrder: activeOrder || null,
      orderItems,
      kots,
      pendingRequests,
    });
  });

  router.post('/qr/order', async (req, res) => {
    const parsed = z
      .object({
        tableCode: z.string().min(1),
        sessionToken: z.string().min(1),
        customerName: z.string().max(80).optional().default('QR Guest'),
        customerPhone: z.string().max(24).optional().default(''),
        idempotencyKey: z.string().max(80).optional(),
        items: z.array(orderItemInputSchema).min(1),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid order payload', details: parsed.error.flatten() });
      return;
    }

    const { tableCode, sessionToken, customerName, customerPhone, idempotencyKey, items } = parsed.data;

    if (idempotencyKey) {
      const dup = db.prepare(`SELECT id, order_number FROM orders WHERE idempotency_key = ?`).get(idempotencyKey) as
        | { id: string; order_number: string }
        | undefined;
      if (dup) {
        res.json({ orderId: dup.id, orderNumber: dup.order_number, duplicate: true });
        return;
      }
    }

    const table = db
      .prepare(
        `SELECT t.*, r.name as restaurant_name, b.name as branch_name
         FROM dining_tables t
         JOIN restaurants r ON r.id = t.restaurant_id
         JOIN branches b ON b.id = t.branch_id
         WHERE UPPER(t.code) = ?`
      )
      .get(tableCode.toUpperCase()) as
      | {
          id: string;
          restaurant_id: string;
          branch_id: string;
          code: string;
          name: string;
          status: string;
          captain_id: string | null;
          active_session_token: string | null;
          restaurant_name: string;
          branch_name: string;
        }
      | undefined;

    if (!table) {
      res.status(404).json({ error: 'Table not found' });
      return;
    }

    // Security check: Prevent unauthorized orders from inactive table sessions
    if (!table.active_session_token || table.active_session_token !== sessionToken || table.status === 'available' || table.status === 'reserved') {
      res.status(403).json({
        error: 'This table session is not active. Please ask your captain to activate the table before ordering.',
      });
      return;
    }

    try {
      const result = await placeOrderAndGenerateKots({
        restaurantId: table.restaurant_id,
        branchId: table.branch_id,
        restaurantName: table.restaurant_name,
        branchName: table.branch_name,
        tableId: table.id,
        tableName: table.name,
        orderType: 'dine_in',
        source: 'qr',
        sourceLabel: `QR (${table.code})`,
        captainId: table.captain_id,
        customerName,
        customerPhone,
        idempotencyKey,
        items,
        io,
      });
      res.status(201).json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to place order' });
    }
  });

  router.post('/qr/service-request', (req, res) => {
    const parsed = z
      .object({
        tableCode: z.string().min(1),
        sessionToken: z.string().min(1),
        requestType: z.enum(['call_captain', 'request_bill', 'water', 'cutlery', 'other']),
        message: z.string().max(200).optional().default(''),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid service request' });
      return;
    }

    const table = db
      .prepare(`SELECT * FROM dining_tables WHERE UPPER(code) = ?`)
      .get(parsed.data.tableCode.toUpperCase()) as
      | {
          id: string;
          restaurant_id: string;
          branch_id: string;
          code: string;
          name: string;
          active_session_token: string | null;
          status: string;
        }
      | undefined;

    if (!table || !table.active_session_token || table.active_session_token !== parsed.data.sessionToken) {
      res.status(403).json({ error: 'Table session is not active' });
      return;
    }

    const id = `sr_${crypto.randomUUID().slice(0, 10)}`;
    const defaultMsg =
      parsed.data.requestType === 'request_bill'
        ? `Guest at ${table.name} requested the final bill`
        : parsed.data.requestType === 'call_captain'
          ? `Guest at ${table.name} called for Captain`
          : parsed.data.message || `Service request at ${table.name}`;

    db.prepare(
      `INSERT INTO service_requests (id, restaurant_id, branch_id, table_id, request_type, message, status)
       VALUES (?, ?, ?, ?, ?, ?, 'pending')`
    ).run(id, table.restaurant_id, table.branch_id, table.id, parsed.data.requestType, parsed.data.message || defaultMsg);

    if (parsed.data.requestType === 'request_bill') {
      db.prepare(`UPDATE dining_tables SET status = 'bill_requested' WHERE id = ?`).run(table.id);
    }

    io.to(`branch:${table.branch_id}`).emit('service:request', {
      id,
      tableId: table.id,
      tableCode: table.code,
      tableName: table.name,
      requestType: parsed.data.requestType,
      message: parsed.data.message || defaultMsg,
    });
    io.to(`branch:${table.branch_id}`).emit('tables:updated');
    io.to(`table:${table.code}`).emit('table:updated');

    res.status(201).json({ id, status: 'pending' });
  });

  // ==================== TABLES & FLOOR MANAGEMENT ====================
  router.get('/tables', requireAuth, (req: AuthedRequest, res) => {
    const { restaurantId, branchId } = getEffectiveTenant(req);
    const tables = db
      .prepare(
        `SELECT t.*, u.name as captain_name
         FROM dining_tables t
         LEFT JOIN users u ON u.id = t.captain_id
         WHERE t.restaurant_id = ? AND t.branch_id = ?
         ORDER BY t.floor_zone ASC, t.code ASC`
      )
      .all(restaurantId, branchId) as Record<string, unknown>[];

    const enriched = tables.map((t) => {
      const order = db
        .prepare(`SELECT id, order_number, customer_name, created_at FROM orders WHERE table_id = ? AND status = 'active' LIMIT 1`)
        .get(t.id) as { id: string; order_number: string; customer_name: string; created_at: string } | undefined;

      let itemCount = 0;
      let runningSubtotal = 0;
      let orderItems: unknown[] = [];
      let activeKots: unknown[] = [];

      if (order) {
        orderItems = db
          .prepare(`SELECT * FROM order_items WHERE order_id = ? AND status != 'cancelled' ORDER BY created_at ASC`)
          .all(order.id);
        for (const oi of orderItems as { quantity: number; unit_price: number; addons_total: number }[]) {
          itemCount += oi.quantity;
          runningSubtotal += oi.quantity * (oi.unit_price + (oi.addons_total || 0));
        }
        activeKots = db.prepare(`SELECT * FROM kots WHERE order_id = ? ORDER BY created_at DESC`).all(order.id);
      }

      const pendingRequests = db
        .prepare(`SELECT * FROM service_requests WHERE table_id = ? AND status = 'pending'`)
        .all(t.id);

      const occupiedMinutes = t.occupied_at
        ? Math.max(0, Math.floor((Date.now() - new Date(String(t.occupied_at)).getTime()) / 60_000))
        : 0;

      return {
        ...t,
        occupied_minutes: occupiedMinutes,
        active_order: order || null,
        item_count: itemCount,
        running_subtotal: Number(runningSubtotal.toFixed(2)),
        order_items: orderItems,
        kots: activeKots,
        pending_requests: pendingRequests,
      };
    });

    res.json({ tables: enriched });
  });

  router.post('/tables/:id/open-session', requireAuth, (req: AuthedRequest, res) => {
    const { restaurantId, branchId } = getEffectiveTenant(req);
    const table = db
      .prepare(`SELECT * FROM dining_tables WHERE id = ? AND restaurant_id = ?`)
      .get(req.params.id, restaurantId) as { id: string; code: string; name: string; branch_id: string } | undefined;

    if (!table) {
      res.status(404).json({ error: 'Table not found' });
      return;
    }

    const sessionToken = `SES-${table.code}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const captainId = req.body?.captainId || req.user?.id || null;

    db.prepare(
      `UPDATE dining_tables
       SET status = 'occupied', captain_id = ?, active_session_token = ?, occupied_at = COALESCE(occupied_at, datetime('now'))
       WHERE id = ?`
    ).run(captainId, sessionToken, table.id);

    writeAuditLog({
      restaurantId,
      branchId,
      userId: req.user?.id,
      userName: req.user?.name,
      action: 'TABLE_SESSION_OPENED',
      entityType: 'table',
      entityId: table.id,
      details: { code: table.code, sessionToken },
    });

    io.to(`branch:${table.branch_id}`).emit('tables:updated');
    io.to(`table:${table.code}`).emit('table:updated');
    res.json({ tableId: table.id, sessionToken, status: 'occupied' });
  });

  router.post('/tables/:id/request-bill', requireAuth, (req: AuthedRequest, res) => {
    const { restaurantId } = getEffectiveTenant(req);
    const table = db
      .prepare(`SELECT * FROM dining_tables WHERE id = ? AND restaurant_id = ?`)
      .get(req.params.id, restaurantId) as { id: string; code: string; name: string; branch_id: string } | undefined;
    if (!table) {
      res.status(404).json({ error: 'Table not found' });
      return;
    }
    db.prepare(`UPDATE dining_tables SET status = 'bill_requested' WHERE id = ?`).run(table.id);
    io.to(`branch:${table.branch_id}`).emit('tables:updated');
    io.to(`table:${table.code}`).emit('table:updated');
    res.json({ ok: true });
  });

  router.post('/tables/:id/transfer', requireAuth, (req: AuthedRequest, res) => {
    const parsed = z.object({ targetTableId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'targetTableId required' });
      return;
    }
    const { restaurantId, branchId } = getEffectiveTenant(req);
    const src = db.prepare(`SELECT * FROM dining_tables WHERE id = ? AND restaurant_id = ?`).get(req.params.id, restaurantId) as
      | { id: string; code: string; status: string; captain_id: string | null; active_session_token: string | null; occupied_at: string | null; branch_id: string }
      | undefined;
    const dst = db.prepare(`SELECT * FROM dining_tables WHERE id = ? AND restaurant_id = ?`).get(parsed.data.targetTableId, restaurantId) as
      | { id: string; code: string; status: string }
      | undefined;

    if (!src || !dst) {
      res.status(404).json({ error: 'Source or target table not found' });
      return;
    }
    if (dst.status !== 'available') {
      res.status(400).json({ error: 'Target table must be available for transfer' });
      return;
    }

    const tx = db.transaction(() => {
      db.prepare(`UPDATE orders SET table_id = ?, updated_at = datetime('now') WHERE table_id = ? AND status = 'active'`).run(dst.id, src.id);
      db.prepare(`UPDATE kots SET table_id = ? WHERE table_id = ? AND status != 'served'`).run(dst.id, src.id);
      db.prepare(`UPDATE service_requests SET table_id = ? WHERE table_id = ? AND status = 'pending'`).run(dst.id, src.id);
      db.prepare(
        `UPDATE dining_tables SET status = ?, captain_id = ?, active_session_token = ?, occupied_at = ? WHERE id = ?`
      ).run(src.status, src.captain_id, src.active_session_token, src.occupied_at, dst.id);
      db.prepare(
        `UPDATE dining_tables SET status = 'available', captain_id = NULL, active_session_token = NULL, occupied_at = NULL WHERE id = ?`
      ).run(src.id);
    });
    tx();

    writeAuditLog({
      restaurantId,
      branchId,
      userId: req.user?.id,
      userName: req.user?.name,
      action: 'TABLE_TRANSFERRED',
      entityType: 'table',
      entityId: src.id,
      details: { from: src.code, to: dst.code },
    });

    io.to(`branch:${src.branch_id}`).emit('tables:updated');
    io.to(`branch:${src.branch_id}`).emit('kds:updated');
    res.json({ ok: true });
  });

  router.post('/tables/:id/merge', requireAuth, (req: AuthedRequest, res) => {
    const parsed = z.object({ sourceTableId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'sourceTableId required' });
      return;
    }
    const { restaurantId, branchId } = getEffectiveTenant(req);
    const dst = db.prepare(`SELECT * FROM dining_tables WHERE id = ? AND restaurant_id = ?`).get(req.params.id, restaurantId) as
      | { id: string; code: string; branch_id: string }
      | undefined;
    const src = db.prepare(`SELECT * FROM dining_tables WHERE id = ? AND restaurant_id = ?`).get(parsed.data.sourceTableId, restaurantId) as
      | { id: string; code: string }
      | undefined;

    if (!dst || !src || dst.id === src.id) {
      res.status(400).json({ error: 'Select two different valid tables to merge' });
      return;
    }

    const dstOrder = db.prepare(`SELECT id FROM orders WHERE table_id = ? AND status = 'active' LIMIT 1`).get(dst.id) as { id: string } | undefined;
    const srcOrder = db.prepare(`SELECT id FROM orders WHERE table_id = ? AND status = 'active' LIMIT 1`).get(src.id) as { id: string } | undefined;

    const tx = db.transaction(() => {
      if (srcOrder && dstOrder) {
        db.prepare(`UPDATE order_items SET order_id = ? WHERE order_id = ?`).run(dstOrder.id, srcOrder.id);
        db.prepare(`UPDATE kots SET order_id = ?, table_id = ? WHERE order_id = ?`).run(dstOrder.id, dst.id, srcOrder.id);
        db.prepare(`UPDATE orders SET status = 'cancelled', notes = 'Merged into ' || ? WHERE id = ?`).run(dst.code, srcOrder.id);
      } else if (srcOrder) {
        db.prepare(`UPDATE orders SET table_id = ? WHERE id = ?`).run(dst.id, srcOrder.id);
        db.prepare(`UPDATE kots SET table_id = ? WHERE order_id = ?`).run(dst.id, srcOrder.id);
      }
      db.prepare(
        `UPDATE dining_tables SET status = 'available', captain_id = NULL, active_session_token = NULL, occupied_at = NULL WHERE id = ?`
      ).run(src.id);
      recomputeTableStatus(dst.id);
    });
    tx();

    writeAuditLog({
      restaurantId,
      branchId,
      userId: req.user?.id,
      userName: req.user?.name,
      action: 'TABLE_MERGED',
      entityType: 'table',
      entityId: dst.id,
      details: { mergedFrom: src.code, into: dst.code },
    });

    io.to(`branch:${dst.branch_id}`).emit('tables:updated');
    io.to(`branch:${dst.branch_id}`).emit('kds:updated');
    res.json({ ok: true });
  });

  router.post('/tables/:id/split', requireAuth, (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        targetTableId: z.string().min(1),
        orderItemIds: z.array(z.string().min(1)).min(1),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'targetTableId and orderItemIds required' });
      return;
    }

    const { restaurantId, branchId } = getEffectiveTenant(req);
    const src = db.prepare(`SELECT * FROM dining_tables WHERE id = ? AND restaurant_id = ?`).get(req.params.id, restaurantId) as
      | { id: string; code: string; branch_id: string; captain_id: string | null }
      | undefined;
    const dst = db.prepare(`SELECT * FROM dining_tables WHERE id = ? AND restaurant_id = ?`).get(parsed.data.targetTableId, restaurantId) as
      | { id: string; code: string; status: string }
      | undefined;

    if (!src || !dst || src.id === dst.id) {
      res.status(400).json({ error: 'Invalid tables for split' });
      return;
    }

    const tx = db.transaction(() => {
      let dstOrder = db.prepare(`SELECT id FROM orders WHERE table_id = ? AND status = 'active' LIMIT 1`).get(dst.id) as { id: string } | undefined;
      if (!dstOrder) {
        const newOrdId = `ord_${crypto.randomUUID().slice(0, 10)}`;
        db.prepare(
          `INSERT INTO orders (id, order_number, restaurant_id, branch_id, table_id, order_type, source, captain_id, customer_name, status)
           VALUES (?, ?, ?, ?, ?, 'dine_in', 'captain', ?, ?, 'active')`
        ).run(newOrdId, nextSequence('ORD', 'orders'), restaurantId, branchId, dst.id, src.captain_id, `Split from ${src.code}`);
        dstOrder = { id: newOrdId };
        const sessionToken = `SES-${dst.code}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        db.prepare(
          `UPDATE dining_tables SET status = 'occupied', captain_id = ?, active_session_token = COALESCE(active_session_token, ?), occupied_at = COALESCE(occupied_at, datetime('now')) WHERE id = ?`
        ).run(src.captain_id, sessionToken, dst.id);
      }

      const moveItem = db.prepare(`UPDATE order_items SET order_id = ? WHERE id = ?`);
      for (const itemId of parsed.data.orderItemIds) {
        moveItem.run(dstOrder.id, itemId);
      }
      recomputeTableStatus(src.id);
      recomputeTableStatus(dst.id);
    });
    tx();

    io.to(`branch:${src.branch_id}`).emit('tables:updated');
    res.json({ ok: true });
  });

  router.get('/tables/:id/qr', requireAuth, async (req: AuthedRequest, res) => {
    const { restaurantId } = getEffectiveTenant(req);
    const table = db
      .prepare(`SELECT * FROM dining_tables WHERE id = ? AND restaurant_id = ?`)
      .get(req.params.id, restaurantId) as { id: string; code: string; name: string; active_session_token: string | null } | undefined;

    if (!table) {
      res.status(404).json({ error: 'Table not found' });
      return;
    }

    const baseUrl =
      process.env.APP_URL ||
      `${req.protocol}://${req.get('host')}`;
    const qrUrl = `${baseUrl}/?qr=${encodeURIComponent(table.code)}${table.active_session_token ? `&session=${encodeURIComponent(table.active_session_token)}` : ''}`;
    const dataUrl = await QRCode.toDataURL(qrUrl, { width: 320, margin: 2 });

    res.json({ tableCode: table.code, tableName: table.name, qrUrl, dataUrl });
  });

  // ==================== ORDERS & AUTOMATIC KOT PRINTING ====================
  router.post('/orders', requireAuth, async (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        tableId: z.string().nullable().optional(),
        orderType: z.enum(['dine_in', 'takeaway', 'parcel']).default('dine_in'),
        customerName: z.string().max(80).optional().default(''),
        customerPhone: z.string().max(24).optional().default(''),
        notes: z.string().max(240).optional().default(''),
        idempotencyKey: z.string().max(80).optional(),
        items: z.array(orderItemInputSchema).min(1),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid order request', details: parsed.error.flatten() });
      return;
    }

    const { restaurantId, branchId } = getEffectiveTenant(req);

    if (parsed.data.idempotencyKey) {
      const dup = db.prepare(`SELECT id, order_number FROM orders WHERE idempotency_key = ?`).get(parsed.data.idempotencyKey) as
        | { id: string; order_number: string }
        | undefined;
      if (dup) {
        res.json({ orderId: dup.id, orderNumber: dup.order_number, duplicate: true });
        return;
      }
    }

    const rest = db.prepare(`SELECT name FROM restaurants WHERE id = ?`).get(restaurantId) as { name: string } | undefined;
    const branch = db.prepare(`SELECT name FROM branches WHERE id = ?`).get(branchId) as { name: string } | undefined;

    let tableName = parsed.data.orderType.toUpperCase();
    if (parsed.data.tableId) {
      const tbl = db.prepare(`SELECT id, code, name, active_session_token FROM dining_tables WHERE id = ? AND restaurant_id = ?`).get(
        parsed.data.tableId,
        restaurantId
      ) as { id: string; code: string; name: string; active_session_token: string | null } | undefined;
      if (!tbl) {
        res.status(404).json({ error: 'Selected table not found' });
        return;
      }
      tableName = tbl.name;
      if (!tbl.active_session_token) {
        const sessionToken = `SES-${tbl.code}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        db.prepare(
          `UPDATE dining_tables SET status = 'occupied', captain_id = COALESCE(captain_id, ?), active_session_token = ?, occupied_at = COALESCE(occupied_at, datetime('now')) WHERE id = ?`
        ).run(req.user?.id || null, sessionToken, tbl.id);
      }
    }

    try {
      const result = await placeOrderAndGenerateKots({
        restaurantId,
        branchId,
        restaurantName: rest?.name || 'MyMenuOS Restaurant',
        branchName: branch?.name || 'Main Branch',
        tableId: parsed.data.tableId || null,
        tableName,
        orderType: parsed.data.orderType,
        source: req.user?.role === 'cashier' ? 'cashier' : 'captain',
        sourceLabel: `${req.user?.role === 'cashier' ? 'POS' : 'Capt.'} ${req.user?.name || ''}`.trim(),
        captainId: req.user?.id || null,
        customerName: parsed.data.customerName || (parsed.data.tableId ? `${tableName} Guest` : 'Takeaway Guest'),
        customerPhone: parsed.data.customerPhone,
        notes: parsed.data.notes,
        idempotencyKey: parsed.data.idempotencyKey,
        items: parsed.data.items,
        userId: req.user?.id,
        userName: req.user?.name,
        io,
      });

      res.status(201).json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create order' });
    }
  });

  router.get('/orders/active', requireAuth, (req: AuthedRequest, res) => {
    const { restaurantId, branchId } = getEffectiveTenant(req);
    const orders = db
      .prepare(
        `SELECT o.*, t.code as table_code, t.name as table_name, u.name as captain_name
         FROM orders o
         LEFT JOIN dining_tables t ON t.id = o.table_id
         LEFT JOIN users u ON u.id = o.captain_id
         WHERE o.restaurant_id = ? AND o.branch_id = ? AND o.status = 'active'
         ORDER BY o.created_at DESC`
      )
      .all(restaurantId, branchId) as Record<string, unknown>[];

    const withItems = orders.map((o) => ({
      ...o,
      items: db.prepare(`SELECT * FROM order_items WHERE order_id = ? ORDER BY created_at ASC`).all(o.id),
    }));
    res.json({ orders: withItems });
  });

  router.post('/orders/:id/cancel-item', requireAuth, async (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        orderItemId: z.string().min(1),
        reason: z.string().min(2).max(200),
        managerPin: z.string().optional(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'orderItemId and cancellation reason required' });
      return;
    }

    const { restaurantId, branchId } = getEffectiveTenant(req);
    // Require manager PIN if caller is not owner/manager/super_admin
    let approverName = req.user?.name || 'Manager';
    if (!['owner', 'manager', 'super_admin'].includes(req.user?.role || '')) {
      const check = verifyManagerPin(restaurantId, parsed.data.managerPin || '');
      if (!check.valid) {
        res.status(403).json({ error: 'Manager approval PIN required to cancel kitchen items (Demo PIN: 1234)' });
        return;
      }
      approverName = check.approverName || approverName;
    }

    const item = db
      .prepare(
        `SELECT oi.*, o.table_id, o.branch_id, t.name as table_name, r.name as restaurant_name, b.name as branch_name
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         LEFT JOIN dining_tables t ON t.id = o.table_id
         JOIN restaurants r ON r.id = o.restaurant_id
         JOIN branches b ON b.id = o.branch_id
         WHERE oi.id = ? AND oi.order_id = ? AND o.restaurant_id = ?`
      )
      .get(parsed.data.orderItemId, req.params.id, restaurantId) as
      | {
          id: string;
          item_name: string;
          department: string;
          quantity: number;
          variant_name: string;
          status: string;
          table_id: string | null;
          branch_id: string;
          table_name: string | null;
          restaurant_name: string;
          branch_name: string;
        }
      | undefined;

    if (!item || item.status === 'cancelled') {
      res.status(404).json({ error: 'Active order item not found' });
      return;
    }

    const cancelKotId = `kot_${crypto.randomUUID().slice(0, 10)}`;
    const cancelKotNumber = nextSequence('CKOT', 'kots');

    db.prepare(`UPDATE order_items SET status = 'cancelled', cancel_reason = ?, cancelled_by = ? WHERE id = ?`).run(
      parsed.data.reason,
      req.user?.name || approverName,
      item.id
    );

    db.prepare(
      `INSERT INTO kots (id, kot_number, order_id, restaurant_id, branch_id, table_id, department, kot_type, source_label, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'cancellation', ?, 'received')`
    ).run(
      cancelKotId,
      cancelKotNumber,
      req.params.id,
      restaurantId,
      item.branch_id,
      item.table_id,
      item.department,
      `Void by ${req.user?.name} (Approved: ${approverName})`
    );

    const printResult = await enqueueAndPrintKot({
      restaurantId,
      branchId: item.branch_id,
      kotId: cancelKotId,
      data: {
        restaurantName: item.restaurant_name,
        branchName: item.branch_name,
        kotNumber: cancelKotNumber,
        tableName: item.table_name || 'Takeaway',
        sourceLabel: `VOID (${req.user?.name})`,
        department: item.department,
        kotType: 'cancellation',
        createdAt: new Date().toISOString(),
        items: [
          {
            name: item.item_name,
            quantity: item.quantity,
            variant: item.variant_name,
            cancelReason: parsed.data.reason,
          },
        ],
      },
      io,
    });

    writeAuditLog({
      restaurantId,
      branchId,
      userId: req.user?.id,
      userName: req.user?.name,
      action: 'ITEM_CANCELLED_KOT',
      entityType: 'order_item',
      entityId: item.id,
      details: { itemName: item.item_name, reason: parsed.data.reason, approverName, cancelKotNumber },
    });

    io.to(`branch:${item.branch_id}`).emit('kds:updated');
    io.to(`branch:${item.branch_id}`).emit('tables:updated');
    res.json({ ok: true, cancelKotNumber, printResult });
  });

  // ==================== KITCHEN DISPLAY SYSTEM (KDS) ====================
  router.get('/kots', requireAuth, (req: AuthedRequest, res) => {
    const { restaurantId, branchId } = getEffectiveTenant(req);
    const includeServed = req.query.includeServed === 'true';

    const kots = db
      .prepare(
        `SELECT k.*, t.code as table_code, t.name as table_name, o.order_type, o.order_number
         FROM kots k
         JOIN orders o ON o.id = k.order_id
         LEFT JOIN dining_tables t ON t.id = k.table_id
         WHERE k.restaurant_id = ? AND k.branch_id = ? ${includeServed ? '' : "AND k.status IN ('received','preparing','ready')"}
         ORDER BY CASE k.status WHEN 'received' THEN 1 WHEN 'preparing' THEN 2 WHEN 'ready' THEN 3 ELSE 4 END, k.created_at ASC`
      )
      .all(restaurantId, branchId) as Record<string, unknown>[];

    const enriched = kots.map((k) => {
      const items =
        k.kot_type === 'cancellation'
          ? db.prepare(`SELECT * FROM order_items WHERE order_id = ? AND status = 'cancelled'`).all(k.order_id)
          : db.prepare(`SELECT * FROM order_items WHERE kot_id = ?`).all(k.id);
      const printJob = db
        .prepare(`SELECT id, status, attempts, last_error, paper_width_mm FROM print_jobs WHERE reference_id = ? ORDER BY created_at DESC LIMIT 1`)
        .get(k.id);
      return {
        ...k,
        items,
        print_job: printJob || null,
        elapsed_seconds: Math.max(0, Math.floor((Date.now() - new Date(String(k.created_at)).getTime()) / 1000)),
      };
    });

    res.json({ kots: enriched });
  });

  router.patch('/kots/:id/status', requireAuth, (req: AuthedRequest, res) => {
    const parsed = z.object({ status: z.enum(['received', 'preparing', 'ready', 'served', 'cancelled']) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid KOT status' });
      return;
    }

    const { restaurantId } = getEffectiveTenant(req);
    const kot = db
      .prepare(`SELECT * FROM kots WHERE id = ? AND restaurant_id = ?`)
      .get(req.params.id, restaurantId) as { id: string; table_id: string | null; branch_id: string; kot_number: string } | undefined;

    if (!kot) {
      res.status(404).json({ error: 'KOT not found' });
      return;
    }

    db.prepare(`UPDATE kots SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(parsed.data.status, kot.id);
    db.prepare(`UPDATE order_items SET status = ? WHERE kot_id = ? AND status != 'cancelled'`).run(parsed.data.status, kot.id);

    if (kot.table_id) {
      recomputeTableStatus(kot.table_id);
      const tbl = db.prepare(`SELECT code FROM dining_tables WHERE id = ?`).get(kot.table_id) as { code: string } | undefined;
      if (tbl) io.to(`table:${tbl.code}`).emit('table:updated');
    }

    io.to(`branch:${kot.branch_id}`).emit('kds:updated', { kotId: kot.id, status: parsed.data.status, kotNumber: kot.kot_number });
    io.to(`branch:${kot.branch_id}`).emit('tables:updated');
    res.json({ ok: true, status: parsed.data.status });
  });

  // ==================== SERVICE REQUESTS ====================
  router.get('/service-requests', requireAuth, (req: AuthedRequest, res) => {
    const { restaurantId, branchId } = getEffectiveTenant(req);
    const requests = db
      .prepare(
        `SELECT sr.*, t.code as table_code, t.name as table_name
         FROM service_requests sr
         JOIN dining_tables t ON t.id = sr.table_id
         WHERE sr.restaurant_id = ? AND sr.branch_id = ? AND sr.status = 'pending'
         ORDER BY sr.created_at DESC`
      )
      .all(restaurantId, branchId);
    res.json({ requests });
  });

  router.patch('/service-requests/:id/resolve', requireAuth, (req: AuthedRequest, res) => {
    const { restaurantId, branchId } = getEffectiveTenant(req);
    db.prepare(
      `UPDATE service_requests SET status = 'resolved', resolved_by = ?, resolved_at = datetime('now') WHERE id = ? AND restaurant_id = ?`
    ).run(req.user?.id, req.params.id, restaurantId);
    io.to(`branch:${branchId}`).emit('tables:updated');
    io.to(`branch:${branchId}`).emit('service:resolved', { id: req.params.id });
    res.json({ ok: true });
  });

  // ==================== BILLING, INVOICES & CASHIER SHIFTS ====================
  router.post('/invoices/settle', requireAuth, requireRole(['cashier', 'manager', 'owner', 'super_admin']), async (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        orderId: z.string().min(1),
        customerName: z.string().max(80).optional().default('Walk-in Guest'),
        customerPhone: z.string().max(24).optional().default(''),
        discountType: z.enum(['none', 'percent', 'fixed']).default('none'),
        discountValue: z.number().min(0).default(0),
        managerPin: z.string().optional(),
        gstRate: z.number().min(0).max(28).optional(),
        serviceChargeRate: z.number().min(0).max(20).optional(),
        autoRound: z.boolean().optional().default(true),
        payments: z.array(z.object({ method: z.enum(['cash', 'upi', 'card', 'credit']), amount: z.number().min(0) })).min(1),
        splitLabel: z.string().max(60).optional().default(''),
        splitItemIds: z.array(z.string()).optional(),
        releaseTable: z.boolean().optional().default(true),
        idempotencyKey: z.string().max(80).optional(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid billing payload', details: parsed.error.flatten() });
      return;
    }

    const { restaurantId, branchId } = getEffectiveTenant(req);
    const data = parsed.data;

    if (data.idempotencyKey) {
      const existingInvoice = db
        .prepare(`SELECT * FROM invoices WHERE idempotency_key = ? AND restaurant_id = ?`)
        .get(data.idempotencyKey, restaurantId);
      if (existingInvoice) {
        res.status(200).json({ invoice: existingInvoice, deduplicated: true });
        return;
      }
    }

    const order = db
      .prepare(
        `SELECT o.*, t.code as table_code, t.name as table_name
         FROM orders o
         LEFT JOIN dining_tables t ON t.id = o.table_id
         WHERE o.id = ? AND o.restaurant_id = ?`
      )
      .get(data.orderId, restaurantId) as
      | {
          id: string;
          order_number: string;
          branch_id: string;
          table_id: string | null;
          table_code: string | null;
          table_name: string | null;
          status: string;
        }
      | undefined;

    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    const rest = db.prepare(`SELECT * FROM restaurants WHERE id = ?`).get(restaurantId) as {
      name: string;
      legal_name: string;
      address: string;
      phone: string;
      gstin: string;
      fssai: string;
      gst_rate: number;
      service_charge_rate: number;
    };

    const allItems = db
      .prepare(`SELECT * FROM order_items WHERE order_id = ? AND status != 'cancelled'`)
      .all(order.id) as {
      id: string;
      item_name: string;
      quantity: number;
      unit_price: number;
      addons_total: number;
      menu_item_id: string;
    }[];

    const billedItems =
      data.splitItemIds && data.splitItemIds.length > 0
        ? allItems.filter((i) => data.splitItemIds!.includes(i.id))
        : allItems;

    if (billedItems.length === 0) {
      res.status(400).json({ error: 'No billable items found on this order' });
      return;
    }

    const subtotal = Number(
      billedItems.reduce((sum, i) => sum + i.quantity * (i.unit_price + (i.addons_total || 0)), 0).toFixed(2)
    );

    let discountAmount = 0;
    if (data.discountType === 'percent') {
      if (data.discountValue > 15 && !['owner', 'manager', 'super_admin'].includes(req.user?.role || '')) {
        const pinCheck = verifyManagerPin(restaurantId, data.managerPin || '');
        if (!pinCheck.valid) {
          res.status(403).json({ error: 'Discounts above 15% require Manager Approval PIN (Demo PIN: 1234)' });
          return;
        }
      }
      discountAmount = Number(((subtotal * Math.min(100, data.discountValue)) / 100).toFixed(2));
    } else if (data.discountType === 'fixed') {
      if (subtotal > 0 && (data.discountValue / subtotal) * 100 > 15 && !['owner', 'manager', 'super_admin'].includes(req.user?.role || '')) {
        const pinCheck = verifyManagerPin(restaurantId, data.managerPin || '');
        if (!pinCheck.valid) {
          res.status(403).json({ error: 'High fixed discounts (>15%) require Manager Approval PIN (Demo PIN: 1234)' });
          return;
        }
      }
      discountAmount = Number(Math.min(subtotal, data.discountValue).toFixed(2));
    }

    const taxable = Math.max(0, subtotal - discountAmount);
    const gstRate = data.gstRate ?? rest.gst_rate ?? 5.0;
    const scRate = data.serviceChargeRate ?? rest.service_charge_rate ?? 0.0;
    const serviceCharge = Number(((taxable * scRate) / 100).toFixed(2));
    const totalGst = Number(((taxable * gstRate) / 100).toFixed(2));
    const cgstAmount = Number((totalGst / 2).toFixed(2));
    const sgstAmount = Number((totalGst - cgstAmount).toFixed(2));
    const preRoundTotal = taxable + totalGst + serviceCharge;
    const grandTotal = data.autoRound ? Math.round(preRoundTotal) : Number(preRoundTotal.toFixed(2));
    const roundOff = Number((grandTotal - preRoundTotal).toFixed(2));

    const paidAmount = Number(
      data.payments.filter((p) => p.method !== 'credit').reduce((sum, p) => sum + p.amount, 0).toFixed(2)
    );
    const balanceDue = Number(Math.max(0, grandTotal - paidAmount).toFixed(2));
    const paymentStatus = balanceDue <= 0.01 ? 'paid' : paidAmount > 0 ? 'partial' : 'pending';

    const invoiceId = `inv_${crypto.randomUUID().slice(0, 10)}`;
    const invoiceNumber = nextSequence('INV', 'invoices');
    const itemsSnapshot = billedItems.map((i) => ({
      name: i.item_name,
      qty: i.quantity,
      price: i.unit_price + (i.addons_total || 0),
      total: Number((i.quantity * (i.unit_price + (i.addons_total || 0))).toFixed(2)),
    }));

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO invoices (
          id, invoice_number, order_id, restaurant_id, branch_id, table_id, cashier_id,
          customer_name, customer_phone, subtotal, discount_type, discount_value, discount_amount,
          cgst_amount, sgst_amount, gst_rate, service_charge, round_off, grand_total,
          paid_amount, balance_due, payment_status, payment_breakdown_json, split_label, items_snapshot_json, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        invoiceId,
        invoiceNumber,
        order.id,
        restaurantId,
        order.branch_id,
        order.table_id,
        req.user?.id || null,
        data.customerName,
        data.customerPhone,
        subtotal,
        data.discountType,
        data.discountValue,
        discountAmount,
        cgstAmount,
        sgstAmount,
        gstRate,
        serviceCharge,
        roundOff,
        grandTotal,
        paidAmount,
        balanceDue,
        paymentStatus,
        JSON.stringify(data.payments),
        data.splitLabel,
        JSON.stringify(itemsSnapshot),
        data.idempotencyKey || null
      );

      // Update open cashier shift collections
      const shift = db
        .prepare(`SELECT id FROM cashier_shifts WHERE branch_id = ? AND status = 'open' ORDER BY opened_at DESC LIMIT 1`)
        .get(order.branch_id) as { id: string } | undefined;

      if (shift) {
        const cashAdd = data.payments.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amount, 0);
        const upiAdd = data.payments.filter((p) => p.method === 'upi').reduce((s, p) => s + p.amount, 0);
        const cardAdd = data.payments.filter((p) => p.method === 'card').reduce((s, p) => s + p.amount, 0);
        db.prepare(
          `UPDATE cashier_shifts
           SET cash_sales = cash_sales + ?, upi_sales = upi_sales + ?, card_sales = card_sales + ?, total_sales = total_sales + ?
           WHERE id = ?`
        ).run(cashAdd, upiAdd, cardAdd, paidAmount, shift.id);
      }

      // Upsert customer CRM record if phone provided
      if (data.customerPhone && data.customerPhone.trim().length >= 8) {
        const existingCust = db
          .prepare(`SELECT id FROM customers WHERE restaurant_id = ? AND phone = ?`)
          .get(restaurantId, data.customerPhone.trim()) as { id: string } | undefined;
        const pts = Math.floor(grandTotal / 20);
        if (existingCust) {
          db.prepare(
            `UPDATE customers SET name = ?, visits = visits + 1, total_spent = total_spent + ?, loyalty_points = loyalty_points + ?, last_visit_at = datetime('now') WHERE id = ?`
          ).run(data.customerName, grandTotal, pts, existingCust.id);
        } else {
          db.prepare(
            `INSERT INTO customers (id, restaurant_id, name, phone, visits, total_spent, loyalty_points) VALUES (?, ?, ?, ?, 1, ?, ?)`
          ).run(`cust_${crypto.randomUUID().slice(0, 8)}`, restaurantId, data.customerName, data.customerPhone.trim(), grandTotal, pts);
        }
      }

      // If full settlement & releaseTable requested, mark order billed & automatically release table!
      if (data.releaseTable && (!data.splitItemIds || data.splitItemIds.length === 0)) {
        db.prepare(`UPDATE orders SET status = 'billed', updated_at = datetime('now') WHERE id = ?`).run(order.id);
        db.prepare(`UPDATE kots SET status = 'served', updated_at = datetime('now') WHERE order_id = ? AND status != 'cancelled'`).run(order.id);
        if (order.table_id) {
          db.prepare(
            `UPDATE dining_tables SET status = 'available', captain_id = NULL, active_session_token = NULL, occupied_at = NULL WHERE id = ?`
          ).run(order.table_id);
          db.prepare(`UPDATE service_requests SET status = 'resolved', resolved_at = datetime('now') WHERE table_id = ? AND status = 'pending'`).run(
            order.table_id
          );
        }
      }

      queueSyncEvent({
        restaurantId,
        entityType: 'invoice',
        entityId: invoiceId,
        operation: 'create',
        payload: { invoiceNumber, grandTotal, paymentStatus },
      });
    });

    tx();

    // Auto-dispatch GST invoice to Cashier Thermal Bill Printer
    const printResult = await enqueueAndPrintInvoice({
      restaurantId,
      branchId: order.branch_id,
      invoiceId,
      data: {
        restaurantName: rest.name,
        legalName: rest.legal_name,
        address: rest.address,
        phone: rest.phone,
        gstin: rest.gstin,
        fssai: rest.fssai,
        invoiceNumber,
        tableName: order.table_name || 'Takeaway',
        customerName: data.customerName,
        createdAt: new Date().toISOString(),
        items: itemsSnapshot.map((i) => ({ name: i.name, quantity: i.qty, unitPrice: i.price, total: i.total })),
        subtotal,
        discountAmount,
        cgstAmount,
        sgstAmount,
        gstRate,
        serviceCharge,
        roundOff,
        grandTotal,
        payments: data.payments,
      },
      io,
    });

    writeAuditLog({
      restaurantId,
      branchId,
      userId: req.user?.id,
      userName: req.user?.name,
      action: 'INVOICE_SETTLED',
      entityType: 'invoice',
      entityId: invoiceId,
      details: { invoiceNumber, grandTotal, paymentStatus, table: order.table_code || 'Takeaway' },
    });

    io.to(`branch:${order.branch_id}`).emit('tables:updated');
    io.to(`branch:${order.branch_id}`).emit('kds:updated');
    io.to(`branch:${order.branch_id}`).emit('invoice:created', { invoiceId, invoiceNumber, grandTotal });
    if (order.table_code) io.to(`table:${order.table_code}`).emit('table:updated');

    const invoice = db.prepare(`SELECT * FROM invoices WHERE id = ?`).get(invoiceId);
    res.status(201).json({ invoice, printResult });
  });

  router.get('/invoices', requireAuth, (req: AuthedRequest, res) => {
    const { restaurantId, branchId } = getEffectiveTenant(req);
    const invoices = db
      .prepare(
        `SELECT i.*, t.code as table_code, t.name as table_name, u.name as cashier_name
         FROM invoices i
         LEFT JOIN dining_tables t ON t.id = i.table_id
         LEFT JOIN users u ON u.id = i.cashier_id
         WHERE i.restaurant_id = ? AND i.branch_id = ?
         ORDER BY i.created_at DESC
         LIMIT 100`
      )
      .all(restaurantId, branchId);
    res.json({ invoices });
  });

  router.post('/invoices/:id/reprint', requireAuth, async (req: AuthedRequest, res) => {
    const { restaurantId } = getEffectiveTenant(req);
    const inv = db
      .prepare(
        `SELECT i.*, t.name as table_name, r.name as restaurant_name, r.legal_name, r.address, r.phone, r.gstin, r.fssai
         FROM invoices i
         JOIN restaurants r ON r.id = i.restaurant_id
         LEFT JOIN dining_tables t ON t.id = i.table_id
         WHERE i.id = ? AND i.restaurant_id = ?`
      )
      .get(req.params.id, restaurantId) as Record<string, unknown> | undefined;

    if (!inv) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }

    const items = JSON.parse(String(inv.items_snapshot_json || '[]')) as { name: string; qty: number; price: number; total?: number }[];
    const payments = JSON.parse(String(inv.payment_breakdown_json || '[]')) as { method: string; amount: number }[];

    const printResult = await enqueueAndPrintInvoice({
      restaurantId,
      branchId: String(inv.branch_id),
      invoiceId: String(inv.id),
      isReprint: true,
      data: {
        restaurantName: String(inv.restaurant_name),
        legalName: String(inv.legal_name),
        address: String(inv.address),
        phone: String(inv.phone),
        gstin: String(inv.gstin),
        fssai: String(inv.fssai),
        invoiceNumber: `${String(inv.invoice_number)} (REPRINT)`,
        tableName: String(inv.table_name || 'Takeaway'),
        customerName: String(inv.customer_name || 'Guest'),
        createdAt: String(inv.created_at),
        items: items.map((i) => ({ name: i.name, quantity: i.qty, unitPrice: i.price, total: i.total ?? i.qty * i.price })),
        subtotal: Number(inv.subtotal),
        discountAmount: Number(inv.discount_amount),
        cgstAmount: Number(inv.cgst_amount),
        sgstAmount: Number(inv.sgst_amount),
        gstRate: Number(inv.gst_rate),
        serviceCharge: Number(inv.service_charge),
        roundOff: Number(inv.round_off),
        grandTotal: Number(inv.grand_total),
        payments,
      },
      io,
    });

    res.json({ ok: true, printResult });
  });

  router.post('/invoices/:id/refund', requireAuth, async (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        amount: z.number().positive(),
        reason: z.string().min(3).max(200),
        managerPin: z.string().optional(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Refund amount and reason required' });
      return;
    }

    const { restaurantId, branchId } = getEffectiveTenant(req);
    if (!['owner', 'manager', 'super_admin'].includes(req.user?.role || '')) {
      const check = verifyManagerPin(restaurantId, parsed.data.managerPin || '');
      if (!check.valid) {
        res.status(403).json({ error: 'Manager PIN required for refunds (Demo PIN: 1234)' });
        return;
      }
    }

    const inv = db.prepare(`SELECT * FROM invoices WHERE id = ? AND restaurant_id = ?`).get(req.params.id, restaurantId) as
      | { id: string; invoice_number: string; grand_total: number }
      | undefined;

    if (!inv) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }

    const refundAmt = Math.min(inv.grand_total, parsed.data.amount);
    db.prepare(
      `UPDATE invoices SET payment_status = 'refunded', refund_amount = ?, refund_reason = ? WHERE id = ?`
    ).run(refundAmt, parsed.data.reason, inv.id);

    writeAuditLog({
      restaurantId,
      branchId,
      userId: req.user?.id,
      userName: req.user?.name,
      action: 'INVOICE_REFUNDED',
      entityType: 'invoice',
      entityId: inv.id,
      details: { invoiceNumber: inv.invoice_number, refundAmt, reason: parsed.data.reason },
    });

    res.json({ ok: true, refundAmount: refundAmt });
  });

  // ==================== CASHIER SHIFTS ====================
  router.get('/shifts/current', requireAuth, (req: AuthedRequest, res) => {
    const { restaurantId, branchId } = getEffectiveTenant(req);
    const shift = db
      .prepare(
        `SELECT s.*, u.name as cashier_name
         FROM cashier_shifts s
         JOIN users u ON u.id = s.cashier_id
         WHERE s.restaurant_id = ? AND s.branch_id = ? AND s.status = 'open'
         ORDER BY s.opened_at DESC LIMIT 1`
      )
      .get(restaurantId, branchId);
    const history = db
      .prepare(
        `SELECT s.*, u.name as cashier_name
         FROM cashier_shifts s
         JOIN users u ON u.id = s.cashier_id
         WHERE s.restaurant_id = ? AND s.branch_id = ?
         ORDER BY s.opened_at DESC LIMIT 15`
      )
      .all(restaurantId, branchId);
    res.json({ currentShift: shift || null, history });
  });

  router.post('/shifts/open', requireAuth, requireRole(['cashier', 'manager', 'owner', 'super_admin']), (req: AuthedRequest, res) => {
    const parsed = z.object({ openingCash: z.number().min(0) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid openingCash required' });
      return;
    }
    const { restaurantId, branchId } = getEffectiveTenant(req);
    const id = `shf_${crypto.randomUUID().slice(0, 10)}`;
    db.prepare(
      `INSERT INTO cashier_shifts (id, restaurant_id, branch_id, cashier_id, opening_cash, status)
       VALUES (?, ?, ?, ?, ?, 'open')`
    ).run(id, restaurantId, branchId, req.user!.id, parsed.data.openingCash);
    res.status(201).json({ id, openingCash: parsed.data.openingCash });
  });

  router.post('/shifts/close', requireAuth, requireRole(['cashier', 'manager', 'owner', 'super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        shiftId: z.string().min(1),
        closingCash: z.number().min(0),
        notes: z.string().max(300).optional().default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'shiftId and closingCash required' });
      return;
    }
    const { restaurantId, branchId } = getEffectiveTenant(req);
    const shift = db
      .prepare(`SELECT * FROM cashier_shifts WHERE id = ? AND restaurant_id = ? AND status = 'open'`)
      .get(parsed.data.shiftId, restaurantId) as { id: string; opening_cash: number; cash_sales: number } | undefined;

    if (!shift) {
      res.status(404).json({ error: 'Open shift not found' });
      return;
    }
    const expectedCash = Number((shift.opening_cash + shift.cash_sales).toFixed(2));
    const variance = Number((parsed.data.closingCash - expectedCash).toFixed(2));
    db.prepare(
      `UPDATE cashier_shifts SET closing_cash = ?, expected_cash = ?, status = 'closed', notes = ?, closed_at = datetime('now') WHERE id = ?`
    ).run(parsed.data.closingCash, expectedCash, parsed.data.notes, shift.id);

    // Permanently archive Shift EOD Settlement Report
    const today = new Date().toISOString().slice(0, 10);
    const fullShift = db.prepare(`SELECT * FROM cashier_shifts WHERE id = ?`).get(shift.id) as Record<string, unknown>;
    const reportId = `rep_${crypto.randomUUID().slice(0, 10)}`;
    const eodSummary = {
      openingCash: shift.opening_cash,
      cashSales: shift.cash_sales,
      upiSales: Number(fullShift?.upi_sales || 0),
      cardSales: Number(fullShift?.card_sales || 0),
      totalSales: Number(fullShift?.total_sales || 0),
      expectedCash,
      closingCash: parsed.data.closingCash,
      variance,
    };
    db.prepare(
      `INSERT INTO saved_reports (id, restaurant_id, branch_id, title, report_type, date_from, date_to, all_branches, summary_json, payload_json, created_by, created_by_name)
       VALUES (?, ?, ?, ?, 'shift_eod', ?, ?, 0, ?, ?, ?, ?)`
    ).run(
      reportId,
      restaurantId,
      branchId,
      `Shift EOD Settlement (${today})`,
      today,
      today,
      JSON.stringify(eodSummary),
      JSON.stringify({ shift: fullShift, summary: eodSummary }),
      req.user?.id || null,
      req.user?.name || 'Cashier'
    );
    queueSyncEvent({
      restaurantId,
      entityType: 'saved_report',
      entityId: reportId,
      operation: 'create',
      payload: { id: reportId, reportType: 'shift_eod' },
    });

    writeAuditLog({
      restaurantId,
      branchId,
      userId: req.user?.id,
      userName: req.user?.name,
      action: 'SHIFT_CLOSED',
      entityType: 'cashier_shift',
      entityId: shift.id,
      details: { expectedCash, closingCash: parsed.data.closingCash, variance, savedReportId: reportId },
    });

    res.json({ ok: true, expectedCash, variance, savedReportId: reportId });
  });

  // ==================== PRINTERS & PRINT QUEUE ====================
  router.get('/printers', requireAuth, (req: AuthedRequest, res) => {
    const { restaurantId, branchId } = getEffectiveTenant(req);
    const printers = db
      .prepare(`SELECT * FROM printers WHERE restaurant_id = ? AND branch_id = ? ORDER BY role ASC, department ASC`)
      .all(restaurantId, branchId);
    res.json({ printers });
  });

  router.post('/printers', requireAuth, requireRole(['owner', 'manager', 'super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(80),
        department: z.string().min(2).max(60),
        role: z.enum(['kot', 'bill']),
        connectionType: z.enum(['lan', 'usb', 'bluetooth', 'spooler']),
        host: z.string().max(64).optional().default(''),
        port: z.number().int().min(1).max(65535).default(9100),
        paperWidthMm: z.union([z.literal(58), z.literal(80)]).default(80),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid printer configuration' });
      return;
    }

    const { restaurantId, branchId } = getEffectiveTenant(req);
    const id = `prt_${crypto.randomUUID().slice(0, 10)}`;
    db.prepare(
      `INSERT INTO printers (id, restaurant_id, branch_id, name, department, role, connection_type, host, port, paper_width_mm, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready')`
    ).run(
      id,
      restaurantId,
      branchId,
      parsed.data.name,
      parsed.data.department,
      parsed.data.role,
      parsed.data.connectionType,
      parsed.data.host,
      parsed.data.port,
      parsed.data.paperWidthMm
    );

    res.status(201).json({ id });
  });

  router.patch('/printers/:id', requireAuth, requireRole(['owner', 'manager', 'super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(80).optional(),
        department: z.string().min(2).max(60).optional(),
        connectionType: z.enum(['lan', 'usb', 'bluetooth', 'spooler']).optional(),
        host: z.string().max(64).optional(),
        port: z.number().int().min(1).max(65535).optional(),
        paperWidthMm: z.union([z.literal(58), z.literal(80)]).optional(),
        isActive: z.boolean().optional(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid printer update' });
      return;
    }

    const { restaurantId } = getEffectiveTenant(req);
    const existing = db.prepare(`SELECT * FROM printers WHERE id = ? AND restaurant_id = ?`).get(req.params.id, restaurantId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Printer not found' });
      return;
    }

    db.prepare(
      `UPDATE printers SET name = ?, department = ?, connection_type = ?, host = ?, port = ?, paper_width_mm = ?, is_active = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(
      parsed.data.name ?? existing.name,
      parsed.data.department ?? existing.department,
      parsed.data.connectionType ?? existing.connection_type,
      parsed.data.host ?? existing.host,
      parsed.data.port ?? existing.port,
      parsed.data.paperWidthMm ?? existing.paper_width_mm,
      parsed.data.isActive !== undefined ? (parsed.data.isActive ? 1 : 0) : existing.is_active,
      req.params.id
    );
    res.json({ ok: true });
  });

  router.post('/printers/:id/test', requireAuth, async (req: AuthedRequest, res) => {
    const { restaurantId, branchId } = getEffectiveTenant(req);
    const printer = db
      .prepare(`SELECT * FROM printers WHERE id = ? AND restaurant_id = ?`)
      .get(req.params.id, restaurantId) as
      | { id: string; name: string; department: string; paper_width_mm: number }
      | undefined;

    if (!printer) {
      res.status(404).json({ error: 'Printer not found' });
      return;
    }

    const jobId = `pj_${crypto.randomUUID().slice(0, 10)}`;
    const plainText = [
      'MYMENUOS THERMAL TEST TICKET',
      '================================',
      `Printer: ${printer.name}`,
      `Dept: ${printer.department}`,
      `Width: ${printer.paper_width_mm}mm ESC/POS`,
      `Time: ${new Date().toLocaleString('en-IN')}`,
      '--------------------------------',
      'Test Status: ESC/POS Payload OK',
      'ATH Innovations · MyMenuOS',
    ].join('\n');

    const buf = Buffer.concat([Buffer.from([0x1b, 0x40]), Buffer.from(`${plainText}\n\n\n`, 'ascii'), Buffer.from([0x1d, 0x56, 0x01])]);
    db.prepare(
      `INSERT INTO print_jobs (id, idempotency_key, restaurant_id, branch_id, printer_id, job_type, reference_id, reference_number, paper_width_mm, plain_text, escpos_base64, status)
       VALUES (?, ?, ?, ?, ?, 'test', ?, ?, ?, ?, ?, 'queued')`
    ).run(jobId, `test-${Date.now()}`, restaurantId, branchId, printer.id, printer.id, 'TEST-PRINT', printer.paper_width_mm, plainText, buf.toString('base64'));

    const result = await dispatchPrintJob(jobId, io);
    res.json({ jobId, ...result, plainText });
  });

  router.get('/print-jobs', requireAuth, (req: AuthedRequest, res) => {
    const { restaurantId, branchId } = getEffectiveTenant(req);
    const jobs = db
      .prepare(
        `SELECT j.*, p.name as printer_name, p.department, p.connection_type
         FROM print_jobs j
         LEFT JOIN printers p ON p.id = j.printer_id
         WHERE j.restaurant_id = ? AND j.branch_id = ?
         ORDER BY j.created_at DESC
         LIMIT 60`
      )
      .all(restaurantId, branchId);
    res.json({ jobs });
  });

  router.post('/print-jobs/:id/retry', requireAuth, async (req: AuthedRequest, res) => {
    const result = await dispatchPrintJob(req.params.id, io);
    res.json(result);
  });

  return router;
}

async function placeOrderAndGenerateKots(params: {
  restaurantId: string;
  branchId: string;
  restaurantName: string;
  branchName: string;
  tableId: string | null;
  tableName: string;
  orderType: 'dine_in' | 'takeaway' | 'parcel';
  source: 'qr' | 'captain' | 'cashier';
  sourceLabel: string;
  captainId: string | null;
  customerName: string;
  customerPhone: string;
  notes?: string;
  idempotencyKey?: string;
  items: z.infer<typeof orderItemInputSchema>[];
  userId?: string | null;
  userName?: string | null;
  io: SocketIOServer;
}) {
  // Validate every item exists and is available
  const resolvedItems: {
    menuItemId: string;
    name: string;
    department: string;
    quantity: number;
    unitPrice: number;
    variantName: string;
    addons: { name: string; price: number }[];
    addonsTotal: number;
    instructions: string;
  }[] = [];

  for (const input of params.items) {
    const menuItem = db
      .prepare(`SELECT * FROM menu_items WHERE id = ? AND restaurant_id = ?`)
      .get(input.menuItemId, params.restaurantId) as
      | {
          id: string;
          name: string;
          department: string;
          price: number;
          is_available: number;
          variants_json: string;
        }
      | undefined;

    if (!menuItem) {
      throw new Error(`Menu item not found: ${input.menuItemId}`);
    }
    if (!menuItem.is_available) {
      throw new Error(`"${menuItem.name}" is currently unavailable (out of stock)`);
    }

    let priceDelta = 0;
    if (input.variantName) {
      try {
        const variants = JSON.parse(menuItem.variants_json || '[]') as { name: string; priceDelta: number }[];
        const found = variants.find((v) => v.name === input.variantName);
        if (found) priceDelta = Number(found.priceDelta || 0);
      } catch {
        priceDelta = 0;
      }
    }

    const addonsTotal = input.addons.reduce((s, a) => s + Number(a.price || 0), 0);
    resolvedItems.push({
      menuItemId: menuItem.id,
      name: menuItem.name,
      department: menuItem.department || 'Main Kitchen',
      quantity: input.quantity,
      unitPrice: Math.max(0, menuItem.price + priceDelta),
      variantName: input.variantName,
      addons: input.addons,
      addonsTotal,
      instructions: input.instructions,
    });
  }

  // Group ONLY the newly submitted items by Kitchen Department so each station gets its own KOT
  const deptGroups = new Map<string, typeof resolvedItems>();
  for (const item of resolvedItems) {
    const list = deptGroups.get(item.department) || [];
    list.push(item);
    deptGroups.set(item.department, list);
  }

  let orderId = '';
  let orderNumber = '';
  const createdKots: { id: string; kotNumber: string; department: string; items: typeof resolvedItems }[] = [];

  const tx = db.transaction(() => {
    // Reuse active dine-in order for the same table (multiple orders in the same dining session!)
    if (params.tableId && params.orderType === 'dine_in') {
      const active = db
        .prepare(`SELECT id, order_number FROM orders WHERE table_id = ? AND status = 'active' LIMIT 1`)
        .get(params.tableId) as { id: string; order_number: string } | undefined;
      if (active) {
        orderId = active.id;
        orderNumber = active.order_number;
        db.prepare(`UPDATE orders SET updated_at = datetime('now') WHERE id = ?`).run(orderId);
      }
    }

    if (!orderId) {
      orderId = `ord_${crypto.randomUUID().slice(0, 10)}`;
      orderNumber = nextSequence('ORD', 'orders');
      db.prepare(
        `INSERT INTO orders (id, order_number, restaurant_id, branch_id, table_id, order_type, source, captain_id, customer_name, customer_phone, status, notes, idempotency_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
      ).run(
        orderId,
        orderNumber,
        params.restaurantId,
        params.branchId,
        params.tableId,
        params.orderType,
        params.source,
        params.captainId,
        params.customerName,
        params.customerPhone,
        params.notes || '',
        params.idempotencyKey || null
      );
    }

    const insertKot = db.prepare(
      `INSERT INTO kots (id, kot_number, order_id, restaurant_id, branch_id, table_id, department, kot_type, source_label, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'regular', ?, 'received')`
    );
    const insertOrderItem = db.prepare(
      `INSERT INTO order_items (id, order_id, kot_id, menu_item_id, item_name, department, quantity, unit_price, variant_name, addons_json, addons_total, instructions, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'received')`
    );

    for (const [dept, deptItems] of deptGroups.entries()) {
      const kotId = `kot_${crypto.randomUUID().slice(0, 10)}`;
      const kotNumber = nextSequence('KOT', 'kots');
      insertKot.run(
        kotId,
        kotNumber,
        orderId,
        params.restaurantId,
        params.branchId,
        params.tableId,
        dept,
        params.sourceLabel
      );

      for (const item of deptItems) {
        insertOrderItem.run(
          `oi_${crypto.randomUUID().slice(0, 10)}`,
          orderId,
          kotId,
          item.menuItemId,
          item.name,
          item.department,
          item.quantity,
          item.unitPrice,
          item.variantName,
          JSON.stringify(item.addons),
          item.addonsTotal,
          item.instructions
        );
      }
      createdKots.push({ id: kotId, kotNumber, department: dept, items: deptItems });
    }

    if (params.tableId) {
      recomputeTableStatus(params.tableId);
    }

    // Recipe-based automatic inventory deduction
    deductInventoryForItems({
      restaurantId: params.restaurantId,
      branchId: params.branchId,
      orderId,
      userId: params.userId,
      items: resolvedItems.map((i) => ({ menuItemId: i.menuItemId, quantity: i.quantity })),
    });

    queueSyncEvent({
      restaurantId: params.restaurantId,
      entityType: 'order',
      entityId: orderId,
      operation: 'create',
      payload: { orderNumber, kots: createdKots.map((k) => k.kotNumber), itemCount: resolvedItems.length },
    });
  });

  tx();

  // Automatic ESC/POS KOT printing per department (prints ONLY newly added items)
  const printResults = [];
  for (const k of createdKots) {
    const pr = await enqueueAndPrintKot({
      restaurantId: params.restaurantId,
      branchId: params.branchId,
      kotId: k.id,
      data: {
        restaurantName: params.restaurantName,
        branchName: params.branchName,
        kotNumber: k.kotNumber,
        tableName: params.tableName,
        sourceLabel: params.sourceLabel,
        department: k.department,
        kotType: 'regular',
        createdAt: new Date().toISOString(),
        items: k.items.map((i) => ({
          name: i.name,
          quantity: i.quantity,
          variant: i.variantName,
          addons: i.addons.map((a) => a.name),
          instructions: i.instructions,
        })),
      },
      io: params.io,
    });
    printResults.push({ kotNumber: k.kotNumber, department: k.department, ...pr });
  }

  writeAuditLog({
    restaurantId: params.restaurantId,
    branchId: params.branchId,
    userId: params.userId,
    userName: params.userName || params.sourceLabel,
    action: 'ORDER_PLACED',
    entityType: 'order',
    entityId: orderId,
    details: { orderNumber, kots: createdKots.map((k) => k.kotNumber), items: resolvedItems.length },
  });

  // Real-time broadcasts to Kitchen KDS, Captain, Cashier POS & Customer Table
  params.io.to(`branch:${params.branchId}`).emit('kds:new-kot', {
    orderId,
    orderNumber,
    tableName: params.tableName,
    kots: createdKots.map((k) => ({ id: k.id, kotNumber: k.kotNumber, department: k.department })),
  });
  params.io.to(`branch:${params.branchId}`).emit('tables:updated');
  params.io.to(`branch:${params.branchId}`).emit('inventory:updated');

  if (params.tableId) {
    const tbl = db.prepare(`SELECT code FROM dining_tables WHERE id = ?`).get(params.tableId) as { code: string } | undefined;
    if (tbl) params.io.to(`table:${tbl.code}`).emit('table:updated');
  }

  return {
    orderId,
    orderNumber,
    kots: createdKots.map((k) => ({ id: k.id, kotNumber: k.kotNumber, department: k.department })),
    printResults,
  };
}
