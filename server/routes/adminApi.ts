import crypto from 'crypto';
import express, { type Router } from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import { z } from 'zod';
import {
  type AuthedRequest,
  hashSecret,
  requireAuth,
  requireRole,
  writeAuditLog,
} from '../auth/auth.ts';
import { db } from '../db/database.ts';
import {
  createDatabaseBackup,
  getDatabaseFileInfo,
  getSyncStatus,
  listDatabaseBackups,
  queueSyncEvent,
  runCloudSync,
  verifyBackupFile,
} from '../services/syncService.ts';

function getTenant(req: AuthedRequest): { restaurantId: string; branchId: string } {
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
    const b = db.prepare(`SELECT id FROM branches WHERE id = ? AND restaurant_id = ?`).get(qBranch, restaurantId) as { id: string } | undefined;
    if (b) branchId = b.id;
  }
  if (!branchId) {
    const b = db.prepare(`SELECT id FROM branches WHERE restaurant_id = ? LIMIT 1`).get(restaurantId) as { id: string } | undefined;
    branchId = b?.id || 'br_pune_kp';
  }
  return { restaurantId, branchId };
}

export function createAdminApiRouter(io: SocketIOServer): Router {
  const router = express.Router();

  // ==================== MENU & CATEGORIES ====================
  router.get('/menu', requireAuth, (req: AuthedRequest, res) => {
    const { restaurantId } = getTenant(req);
    const categories = db
      .prepare(`SELECT * FROM categories WHERE restaurant_id = ? ORDER BY sort_order ASC`)
      .all(restaurantId);
    const items = db
      .prepare(
        `SELECT m.*, c.name as category_name
         FROM menu_items m
         JOIN categories c ON c.id = m.category_id
         WHERE m.restaurant_id = ?
         ORDER BY c.sort_order ASC, m.name ASC`
      )
      .all(restaurantId);
    res.json({ categories, items });
  });

  router.post('/categories', requireAuth, requireRole(['owner', 'manager', 'super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(60),
        nameHi: z.string().max(80).optional().default(''),
        nameMr: z.string().max(80).optional().default(''),
        department: z.string().min(2).max(60).default('Main Kitchen'),
        sortOrder: z.number().int().default(10),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid category payload' });
      return;
    }
    const { restaurantId } = getTenant(req);
    const id = `cat_${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO categories (id, restaurant_id, name, name_hi, name_mr, department, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, restaurantId, parsed.data.name, parsed.data.nameHi, parsed.data.nameMr, parsed.data.department, parsed.data.sortOrder);
    res.status(201).json({ id });
  });

  router.post('/menu-items', requireAuth, requireRole(['owner', 'manager', 'super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        categoryId: z.string().min(1),
        name: z.string().min(2).max(100),
        nameHi: z.string().max(100).optional().default(''),
        nameMr: z.string().max(100).optional().default(''),
        description: z.string().max(300).optional().default(''),
        price: z.number().positive(),
        costPrice: z.number().min(0).default(0),
        isVeg: z.boolean().default(true),
        department: z.string().default('Main Kitchen'),
        prepTimeMins: z.number().int().min(1).max(120).default(15),
        gstRate: z.number().min(0).max(28).default(5),
        variants: z.array(z.object({ name: z.string(), priceDelta: z.number() })).optional().default([]),
        addons: z.array(z.object({ name: z.string(), price: z.number() })).optional().default([]),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid menu item payload' });
      return;
    }
    const { restaurantId, branchId } = getTenant(req);
    const id = `item_${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO menu_items (id, restaurant_id, category_id, name, name_hi, name_mr, description, price, cost_price, is_veg, department, variants_json, addons_json, prep_time_mins, gst_rate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      restaurantId,
      parsed.data.categoryId,
      parsed.data.name,
      parsed.data.nameHi,
      parsed.data.nameMr,
      parsed.data.description,
      parsed.data.price,
      parsed.data.costPrice,
      parsed.data.isVeg ? 1 : 0,
      parsed.data.department,
      JSON.stringify(parsed.data.variants),
      JSON.stringify(parsed.data.addons),
      parsed.data.prepTimeMins,
      parsed.data.gstRate
    );
    io.to(`branch:${branchId}`).emit('menu:updated');
    res.status(201).json({ id });
  });

  router.patch('/menu-items/:id', requireAuth, requireRole(['owner', 'manager', 'kitchen', 'super_admin']), (req: AuthedRequest, res) => {
    const { restaurantId, branchId } = getTenant(req);
    const item = db.prepare(`SELECT * FROM menu_items WHERE id = ? AND restaurant_id = ?`).get(req.params.id, restaurantId) as
      | Record<string, unknown>
      | undefined;
    if (!item) {
      res.status(404).json({ error: 'Menu item not found' });
      return;
    }
    const body = req.body || {};
    db.prepare(
      `UPDATE menu_items SET name = ?, price = ?, cost_price = ?, is_available = ?, department = ?, description = ? WHERE id = ?`
    ).run(
      typeof body.name === 'string' ? body.name : item.name,
      typeof body.price === 'number' ? body.price : item.price,
      typeof body.costPrice === 'number' ? body.costPrice : item.cost_price,
      typeof body.isAvailable === 'boolean' ? (body.isAvailable ? 1 : 0) : item.is_available,
      typeof body.department === 'string' ? body.department : item.department,
      typeof body.description === 'string' ? body.description : item.description,
      req.params.id
    );
    io.to(`branch:${branchId}`).emit('menu:updated');
    res.json({ ok: true });
  });

  // ==================== INVENTORY, RECIPES, SUPPLIERS, POs ====================
  router.get('/inventory', requireAuth, (req: AuthedRequest, res) => {
    const { restaurantId, branchId } = getTenant(req);
    const ingredients = db
      .prepare(
        `SELECT i.*, s.name as supplier_name
         FROM ingredients i
         LEFT JOIN suppliers s ON s.id = i.supplier_id
         WHERE i.restaurant_id = ? AND i.branch_id = ?
         ORDER BY (i.current_stock <= i.min_stock) DESC, i.name ASC`
      )
      .all(restaurantId, branchId);

    const recipes = db
      .prepare(
        `SELECT r.*, m.name as menu_item_name, m.price as menu_price, i.name as ingredient_name, i.unit, i.unit_cost
         FROM recipes r
         JOIN menu_items m ON m.id = r.menu_item_id
         JOIN ingredients i ON i.id = r.ingredient_id
         WHERE m.restaurant_id = ?`
      )
      .all(restaurantId);

    const logs = db
      .prepare(
        `SELECT l.*, i.name as ingredient_name, i.unit
         FROM inventory_logs l
         JOIN ingredients i ON i.id = l.ingredient_id
         WHERE l.restaurant_id = ? AND l.branch_id = ?
         ORDER BY l.created_at DESC
         LIMIT 50`
      )
      .all(restaurantId, branchId);

    const suppliers = db
      .prepare(`SELECT * FROM suppliers WHERE restaurant_id = ? ORDER BY name ASC`)
      .all(restaurantId);

    const purchaseOrders = db
      .prepare(
        `SELECT po.*, s.name as supplier_name
         FROM purchase_orders po
         JOIN suppliers s ON s.id = po.supplier_id
         WHERE po.restaurant_id = ? AND po.branch_id = ?
         ORDER BY po.created_at DESC
         LIMIT 30`
      )
      .all(restaurantId, branchId);

    res.json({ ingredients, recipes, logs, suppliers, purchaseOrders });
  });

  router.post('/inventory/ingredients', requireAuth, requireRole(['owner', 'manager', 'super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(100),
        sku: z.string().max(30).optional().default(''),
        unit: z.string().min(1).max(15).default('kg'),
        currentStock: z.number().min(0),
        minStock: z.number().min(0),
        unitCost: z.number().min(0),
        supplierId: z.string().nullable().optional(),
        expiryDate: z.string().nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid ingredient data' });
      return;
    }
    const { restaurantId, branchId } = getTenant(req);
    const id = `ing_${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO ingredients (id, restaurant_id, branch_id, name, sku, unit, current_stock, min_stock, unit_cost, supplier_id, expiry_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      restaurantId,
      branchId,
      parsed.data.name,
      parsed.data.sku || `SKU-${Date.now().toString().slice(-4)}`,
      parsed.data.unit,
      parsed.data.currentStock,
      parsed.data.minStock,
      parsed.data.unitCost,
      parsed.data.supplierId || null,
      parsed.data.expiryDate || null
    );
    res.status(201).json({ id });
  });

  router.post('/inventory/adjust', requireAuth, requireRole(['owner', 'manager', 'kitchen', 'super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        ingredientId: z.string().min(1),
        changeQty: z.number(),
        reason: z.enum(['purchase', 'adjustment', 'wastage', 'expiry', 'return']),
        notes: z.string().max(200).optional().default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid stock adjustment payload' });
      return;
    }
    const { restaurantId, branchId } = getTenant(req);
    const ing = db
      .prepare(`SELECT * FROM ingredients WHERE id = ? AND restaurant_id = ?`)
      .get(parsed.data.ingredientId, restaurantId) as { id: string; name: string; current_stock: number } | undefined;
    if (!ing) {
      res.status(404).json({ error: 'Ingredient not found' });
      return;
    }

    const delta =
      parsed.data.reason === 'wastage' || parsed.data.reason === 'expiry'
        ? -Math.abs(parsed.data.changeQty)
        : parsed.data.changeQty;

    db.prepare(`UPDATE ingredients SET current_stock = MAX(0, current_stock + ?), updated_at = datetime('now') WHERE id = ?`).run(
      delta,
      ing.id
    );
    db.prepare(
      `INSERT INTO inventory_logs (id, restaurant_id, branch_id, ingredient_id, change_qty, reason, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(`invl_${crypto.randomUUID().slice(0, 10)}`, restaurantId, branchId, ing.id, delta, parsed.data.reason, parsed.data.notes, req.user?.id);

    // Re-enable menu items if restocked > 0
    if (ing.current_stock + delta > 0) {
      const linked = db.prepare(`SELECT menu_item_id FROM recipes WHERE ingredient_id = ?`).all(ing.id) as { menu_item_id: string }[];
      for (const l of linked) {
        db.prepare(`UPDATE menu_items SET is_available = 1 WHERE id = ?`).run(l.menu_item_id);
      }
    }

    writeAuditLog({
      restaurantId,
      branchId,
      userId: req.user?.id,
      userName: req.user?.name,
      action: 'INVENTORY_ADJUSTED',
      entityType: 'ingredient',
      entityId: ing.id,
      details: { name: ing.name, delta, reason: parsed.data.reason },
    });

    io.to(`branch:${branchId}`).emit('inventory:updated');
    res.json({ ok: true });
  });

  router.post('/inventory/recipes', requireAuth, requireRole(['owner', 'manager', 'super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        menuItemId: z.string().min(1),
        ingredientId: z.string().min(1),
        qtyPerServing: z.number().positive(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid recipe mapping' });
      return;
    }
    const id = `rec_${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO recipes (id, menu_item_id, ingredient_id, qty_per_serving)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(menu_item_id, ingredient_id) DO UPDATE SET qty_per_serving = excluded.qty_per_serving`
    ).run(id, parsed.data.menuItemId, parsed.data.ingredientId, parsed.data.qtyPerServing);
    res.status(201).json({ ok: true });
  });

  router.post('/suppliers', requireAuth, requireRole(['owner', 'manager', 'super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(100),
        contactPerson: z.string().max(80).optional().default(''),
        phone: z.string().max(24).optional().default(''),
        email: z.string().max(80).optional().default(''),
        gstin: z.string().max(20).optional().default(''),
        category: z.string().max(60).optional().default('General Supplies'),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid supplier' });
      return;
    }
    const { restaurantId } = getTenant(req);
    const id = `sup_${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO suppliers (id, restaurant_id, name, contact_person, phone, email, gstin, category)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, restaurantId, parsed.data.name, parsed.data.contactPerson, parsed.data.phone, parsed.data.email, parsed.data.gstin, parsed.data.category);
    res.status(201).json({ id });
  });

  router.post('/purchase-orders', requireAuth, requireRole(['owner', 'manager', 'super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        supplierId: z.string().min(1),
        items: z
          .array(
            z.object({
              ingredientId: z.string().min(1),
              name: z.string(),
              qty: z.number().positive(),
              unitCost: z.number().min(0),
            })
          )
          .min(1),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid purchase order' });
      return;
    }
    const { restaurantId, branchId } = getTenant(req);
    const id = `po_${crypto.randomUUID().slice(0, 8)}`;
    const poNumber = `PO-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${Math.floor(100 + Math.random() * 900)}`;
    const total = parsed.data.items.reduce((s, i) => s + i.qty * i.unitCost, 0);
    db.prepare(
      `INSERT INTO purchase_orders (id, po_number, restaurant_id, branch_id, supplier_id, items_json, total_amount, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'ordered')`
    ).run(id, poNumber, restaurantId, branchId, parsed.data.supplierId, JSON.stringify(parsed.data.items), Number(total.toFixed(2)));
    res.status(201).json({ id, poNumber });
  });

  router.patch('/purchase-orders/:id/receive', requireAuth, requireRole(['owner', 'manager', 'super_admin']), (req: AuthedRequest, res) => {
    const { restaurantId, branchId } = getTenant(req);
    const po = db
      .prepare(`SELECT * FROM purchase_orders WHERE id = ? AND restaurant_id = ? AND status = 'ordered'`)
      .get(req.params.id, restaurantId) as { id: string; po_number: string; items_json: string; total_amount: number; supplier_id: string } | undefined;
    if (!po) {
      res.status(404).json({ error: 'Pending purchase order not found' });
      return;
    }
    const items = JSON.parse(po.items_json || '[]') as { ingredientId: string; qty: number; unitCost: number }[];
    const tx = db.transaction(() => {
      for (const it of items) {
        db.prepare(`UPDATE ingredients SET current_stock = current_stock + ?, unit_cost = ?, updated_at = datetime('now') WHERE id = ?`).run(
          it.qty,
          it.unitCost,
          it.ingredientId
        );
        db.prepare(
          `INSERT INTO inventory_logs (id, restaurant_id, branch_id, ingredient_id, change_qty, reason, notes, reference_id, created_by)
           VALUES (?, ?, ?, ?, ?, 'purchase', ?, ?, ?)`
        ).run(`invl_${crypto.randomUUID().slice(0, 10)}`, restaurantId, branchId, it.ingredientId, it.qty, `Received ${po.po_number}`, po.id, req.user?.id);
      }
      db.prepare(`UPDATE purchase_orders SET status = 'received', received_at = datetime('now') WHERE id = ?`).run(po.id);
      db.prepare(`UPDATE suppliers SET balance_payable = balance_payable + ? WHERE id = ?`).run(po.total_amount, po.supplier_id);
    });
    tx();
    io.to(`branch:${branchId}`).emit('inventory:updated');
    res.json({ ok: true });
  });

  // ==================== OWNER & ADMIN MANAGEMENT ====================
  router.get('/admin/overview', requireAuth, requireRole(['owner', 'manager', 'super_admin']), (req: AuthedRequest, res) => {
    const { restaurantId, branchId } = getTenant(req);
    const restaurant = db.prepare(`SELECT * FROM restaurants WHERE id = ?`).get(restaurantId);
    const branches = db.prepare(`SELECT * FROM branches WHERE restaurant_id = ? ORDER BY created_at ASC`).all(restaurantId);
    const employees = db
      .prepare(
        `SELECT u.id, u.name, u.email, u.phone, u.role, u.branch_id, u.is_active, u.created_at, b.name as branch_name
         FROM users u
         LEFT JOIN branches b ON b.id = u.branch_id
         WHERE u.restaurant_id = ?
         ORDER BY u.role ASC, u.name ASC`
      )
      .all(restaurantId);
    const offers = db.prepare(`SELECT * FROM offers WHERE restaurant_id = ?`).all(restaurantId);
    const customers = db.prepare(`SELECT * FROM customers WHERE restaurant_id = ? ORDER BY total_spent DESC LIMIT 50`).all(restaurantId);
    const expenses = db
      .prepare(`SELECT * FROM expenses WHERE restaurant_id = ? AND branch_id = ? ORDER BY expense_date DESC, created_at DESC LIMIT 50`)
      .all(restaurantId, branchId);
    const reservations = db
      .prepare(
        `SELECT r.*, t.code as table_code, t.name as table_name
         FROM reservations r
         LEFT JOIN dining_tables t ON t.id = r.table_id
         WHERE r.restaurant_id = ? AND r.branch_id = ?
         ORDER BY r.reserved_for ASC`
      )
      .all(restaurantId, branchId);
    const auditLogs = db
      .prepare(`SELECT * FROM audit_logs WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 60`)
      .all(restaurantId);
    const backups = listDatabaseBackups();
    const syncStatus = getSyncStatus(restaurantId);
    const dbInfo = getDatabaseFileInfo();

    res.json({
      restaurant,
      branches,
      employees,
      offers,
      customers,
      expenses,
      reservations,
      auditLogs,
      backups,
      syncStatus,
      dbInfo,
    });
  });

  router.patch('/settings', requireAuth, requireRole(['owner', 'manager', 'super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(100).optional(),
        legalName: z.string().max(120).optional(),
        gstin: z.string().max(30).optional(),
        fssai: z.string().max(30).optional(),
        address: z.string().max(240).optional(),
        phone: z.string().max(30).optional(),
        gstRate: z.number().min(0).max(28).optional(),
        serviceChargeRate: z.number().min(0).max(20).optional(),
        autoRound: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid settings' });
      return;
    }
    const { restaurantId } = getTenant(req);
    const cur = db.prepare(`SELECT * FROM restaurants WHERE id = ?`).get(restaurantId) as Record<string, unknown>;
    db.prepare(
      `UPDATE restaurants SET name = ?, legal_name = ?, gstin = ?, fssai = ?, address = ?, phone = ?, gst_rate = ?, service_charge_rate = ?, auto_round = ? WHERE id = ?`
    ).run(
      parsed.data.name ?? cur.name,
      parsed.data.legalName ?? cur.legal_name,
      parsed.data.gstin ?? cur.gstin,
      parsed.data.fssai ?? cur.fssai,
      parsed.data.address ?? cur.address,
      parsed.data.phone ?? cur.phone,
      parsed.data.gstRate ?? cur.gst_rate,
      parsed.data.serviceChargeRate ?? cur.service_charge_rate,
      parsed.data.autoRound !== undefined ? (parsed.data.autoRound ? 1 : 0) : cur.auto_round,
      restaurantId
    );
    writeAuditLog({
      restaurantId,
      userId: req.user?.id,
      userName: req.user?.name,
      action: 'SETTINGS_UPDATED',
      entityType: 'restaurant',
      entityId: restaurantId,
    });
    res.json({ ok: true });
  });

  router.post('/branches', requireAuth, requireRole(['owner', 'super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(80),
        code: z.string().min(2).max(16),
        address: z.string().max(200).optional().default(''),
        phone: z.string().max(24).optional().default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid branch data' });
      return;
    }
    const { restaurantId } = getTenant(req);
    const id = `br_${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(`INSERT INTO branches (id, restaurant_id, name, code, address, phone) VALUES (?, ?, ?, ?, ?, ?)`).run(
      id,
      restaurantId,
      parsed.data.name,
      parsed.data.code.toUpperCase(),
      parsed.data.address,
      parsed.data.phone
    );
    res.status(201).json({ id });
  });

  router.post('/tables-admin', requireAuth, requireRole(['owner', 'manager', 'super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        code: z.string().min(1).max(12),
        name: z.string().min(2).max(50),
        floorZone: z.string().min(2).max(50),
        capacity: z.number().int().min(1).max(24).default(4),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid table details' });
      return;
    }
    const { restaurantId, branchId } = getTenant(req);
    const id = `tbl_${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO dining_tables (id, restaurant_id, branch_id, code, name, floor_zone, capacity, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'available')`
    ).run(id, restaurantId, branchId, parsed.data.code.toUpperCase(), parsed.data.name, parsed.data.floorZone, parsed.data.capacity);
    io.to(`branch:${branchId}`).emit('tables:updated');
    res.status(201).json({ id });
  });

  router.post('/employees', requireAuth, requireRole(['owner', 'manager', 'super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(80),
        email: z.string().email(),
        phone: z.string().max(24).optional().default(''),
        role: z.enum(['manager', 'cashier', 'captain', 'kitchen']),
        password: z.string().min(6),
        pin: z.string().min(4).max(8).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid employee fields and password (min 6 chars) required' });
      return;
    }
    const { restaurantId, branchId } = getTenant(req);
    const id = `usr_${crypto.randomUUID().slice(0, 8)}`;
    try {
      db.prepare(
        `INSERT INTO users (id, restaurant_id, branch_id, name, email, phone, role, password_hash, pin_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        restaurantId,
        branchId,
        parsed.data.name,
        parsed.data.email.toLowerCase(),
        parsed.data.phone,
        parsed.data.role,
        hashSecret(parsed.data.password),
        parsed.data.pin ? hashSecret(parsed.data.pin) : null
      );
      res.status(201).json({ id });
    } catch {
      res.status(409).json({ error: 'An employee with this email already exists' });
    }
  });

  router.post('/expenses', requireAuth, requireRole(['owner', 'manager', 'cashier', 'super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        category: z.string().min(2).max(60),
        description: z.string().min(2).max(200),
        amount: z.number().positive(),
        paymentMode: z.enum(['cash', 'upi', 'card', 'bank_transfer']).default('cash'),
        expenseDate: z.string().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid expense' });
      return;
    }
    const { restaurantId, branchId } = getTenant(req);
    const id = `exp_${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO expenses (id, restaurant_id, branch_id, category, description, amount, payment_mode, expense_date, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, date('now')), ?)`
    ).run(id, restaurantId, branchId, parsed.data.category, parsed.data.description, parsed.data.amount, parsed.data.paymentMode, parsed.data.expenseDate || null, req.user?.id);
    queueSyncEvent({ restaurantId, entityType: 'expense', entityId: id, operation: 'create', payload: parsed.data });
    res.status(201).json({ id });
  });

  router.post('/reservations', requireAuth, (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        tableId: z.string().nullable().optional(),
        customerName: z.string().min(2).max(80),
        customerPhone: z.string().min(6).max(24),
        partySize: z.number().int().min(1).max(30),
        reservedFor: z.string().min(4),
        notes: z.string().max(200).optional().default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid reservation' });
      return;
    }
    const { restaurantId, branchId } = getTenant(req);
    const id = `res_${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO reservations (id, restaurant_id, branch_id, table_id, customer_name, customer_phone, party_size, reserved_for, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?)`
    ).run(id, restaurantId, branchId, parsed.data.tableId || null, parsed.data.customerName, parsed.data.customerPhone, parsed.data.partySize, parsed.data.reservedFor, parsed.data.notes);
    if (parsed.data.tableId) {
      db.prepare(`UPDATE dining_tables SET status = 'reserved' WHERE id = ? AND status = 'available'`).run(parsed.data.tableId);
      io.to(`branch:${branchId}`).emit('tables:updated');
    }
    res.status(201).json({ id });
  });

  router.post('/offers', requireAuth, requireRole(['owner', 'manager', 'super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        code: z.string().min(2).max(24),
        title: z.string().min(2).max(100),
        discountType: z.enum(['percent', 'fixed']),
        discountValue: z.number().positive(),
        minOrderAmount: z.number().min(0).default(0),
        validUntil: z.string().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid offer' });
      return;
    }
    const { restaurantId } = getTenant(req);
    const id = `off_${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO offers (id, restaurant_id, code, title, discount_type, discount_value, min_order_amount, valid_until)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, restaurantId, parsed.data.code.toUpperCase(), parsed.data.title, parsed.data.discountType, parsed.data.discountValue, parsed.data.minOrderAmount, parsed.data.validUntil || null);
    res.status(201).json({ id });
  });

  // ==================== BACKUPS & OFFLINE SYNC ====================
  router.get('/sync/status', requireAuth, (req: AuthedRequest, res) => {
    const { restaurantId } = getTenant(req);
    res.json({ sync: getSyncStatus(restaurantId), dbInfo: getDatabaseFileInfo() });
  });

  router.post('/sync/run', requireAuth, async (req: AuthedRequest, res) => {
    const { restaurantId } = getTenant(req);
    const result = await runCloudSync(restaurantId);
    res.json({ ...result, status: getSyncStatus(restaurantId) });
  });

  router.post('/backups', requireAuth, requireRole(['owner', 'manager', 'super_admin']), async (req: AuthedRequest, res) => {
    const { restaurantId, branchId } = getTenant(req);
    const backup = await createDatabaseBackup('manual');
    writeAuditLog({
      restaurantId,
      branchId,
      userId: req.user?.id,
      userName: req.user?.name,
      action: 'DATABASE_BACKUP_CREATED',
      entityType: 'backup',
      entityId: backup.filename,
    });
    res.status(201).json({ backup, backups: listDatabaseBackups() });
  });

  router.post('/backups/verify', requireAuth, requireRole(['owner', 'super_admin']), (req: AuthedRequest, res) => {
    const filename = typeof req.body?.filename === 'string' ? req.body.filename : '';
    try {
      const verifiedPath = verifyBackupFile(filename);
      res.json({ ok: true, message: `Backup archive "${filename}" verified on local storage and ready for recovery.`, path: verifiedPath });
    } catch (err: unknown) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Backup verification failed' });
    }
  });

  // ==================== COMPREHENSIVE REPORTS & PERMANENT ARCHIVE ====================
  const buildComprehensiveReport = (
    restaurantId: string,
    branchId: string,
    fromDate: string,
    toDate: string,
    allBranches: boolean
  ) => {
    const branchClause = allBranches ? '' : 'AND i.branch_id = ?';
    const baseArgs = allBranches ? [restaurantId, fromDate, toDate] : [restaurantId, fromDate, toDate, branchId];

    const invoices = db
      .prepare(
        `SELECT i.*, t.code as table_code, t.name as table_name, b.name as branch_name, o.captain_id, u.name as captain_name
         FROM invoices i
         LEFT JOIN dining_tables t ON t.id = i.table_id
         JOIN branches b ON b.id = i.branch_id
         LEFT JOIN orders o ON o.id = i.order_id
         LEFT JOIN users u ON u.id = o.captain_id
         WHERE i.restaurant_id = ? AND date(i.created_at) BETWEEN ? AND ? ${branchClause}
         ORDER BY i.created_at DESC`
      )
      .all(...baseArgs) as Record<string, unknown>[];

    let grossSales = 0;
    let totalDiscounts = 0;
    let totalRefunds = 0;
    let totalCgst = 0;
    let totalSgst = 0;
    let totalServiceCharge = 0;
    const dailyMap = new Map<string, { date: string; sales: number; orders: number; tax: number }>();
    const hourlyMap = new Map<string, { hour: string; sales: number; orders: number }>();
    const paymentMap = new Map<string, number>([['cash', 0], ['upi', 0], ['card', 0], ['credit', 0]]);
    const itemMap = new Map<string, { name: string; category: string; qty: number; revenue: number }>();
    const categoryMap = new Map<string, { category: string; revenue: number; qty: number }>();
    const tableMap = new Map<string, { table: string; orders: number; revenue: number }>();
    const captainMap = new Map<string, { captain: string; orders: number; revenue: number }>();
    const branchMap = new Map<string, { branch: string; orders: number; revenue: number }>();

    for (const inv of invoices) {
      const grand = Number(inv.grand_total || 0);
      const disc = Number(inv.discount_amount || 0);
      const refund = Number(inv.refund_amount || 0);
      const cgst = Number(inv.cgst_amount || 0);
      const sgst = Number(inv.sgst_amount || 0);
      const sc = Number(inv.service_charge || 0);
      grossSales += grand;
      totalDiscounts += disc;
      totalRefunds += refund;
      totalCgst += cgst;
      totalSgst += sgst;
      totalServiceCharge += sc;

      const dt = String(inv.created_at).slice(0, 10);
      const dEntry = dailyMap.get(dt) || { date: dt, sales: 0, orders: 0, tax: 0 };
      dEntry.sales += grand;
      dEntry.orders += 1;
      dEntry.tax += cgst + sgst;
      dailyMap.set(dt, dEntry);

      const hr = `${new Date(String(inv.created_at)).getHours().toString().padStart(2, '0')}:00`;
      const hEntry = hourlyMap.get(hr) || { hour: hr, sales: 0, orders: 0 };
      hEntry.sales += grand;
      hEntry.orders += 1;
      hourlyMap.set(hr, hEntry);

      const payments = JSON.parse(String(inv.payment_breakdown_json || '[]')) as { method: string; amount: number }[];
      for (const p of payments) {
        paymentMap.set(p.method, (paymentMap.get(p.method) || 0) + Number(p.amount || 0));
      }

      const items = JSON.parse(String(inv.items_snapshot_json || '[]')) as { name: string; qty: number; price: number; cat?: string; total?: number }[];
      for (const it of items) {
        const rev = it.total ?? it.qty * it.price;
        const cat = it.cat || 'General';
        const iEntry = itemMap.get(it.name) || { name: it.name, category: cat, qty: 0, revenue: 0 };
        iEntry.qty += it.qty;
        iEntry.revenue += rev;
        itemMap.set(it.name, iEntry);

        const cEntry = categoryMap.get(cat) || { category: cat, revenue: 0, qty: 0 };
        cEntry.revenue += rev;
        cEntry.qty += it.qty;
        categoryMap.set(cat, cEntry);
      }

      const tblLabel = String(inv.table_name || 'Takeaway');
      const tEntry = tableMap.get(tblLabel) || { table: tblLabel, orders: 0, revenue: 0 };
      tEntry.orders += 1;
      tEntry.revenue += grand;
      tableMap.set(tblLabel, tEntry);

      const capLabel = String(inv.captain_name || 'Direct / Counter');
      const cpEntry = captainMap.get(capLabel) || { captain: capLabel, orders: 0, revenue: 0 };
      cpEntry.orders += 1;
      cpEntry.revenue += grand;
      captainMap.set(capLabel, cpEntry);

      const brLabel = String(inv.branch_name || 'Main Branch');
      const brEntry = branchMap.get(brLabel) || { branch: brLabel, orders: 0, revenue: 0 };
      brEntry.orders += 1;
      brEntry.revenue += grand;
      branchMap.set(brLabel, brEntry);
    }

    const cancelledItems = db
      .prepare(
        `SELECT oi.item_name, oi.quantity, oi.unit_price, oi.cancel_reason, oi.cancelled_by, oi.created_at
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         WHERE o.restaurant_id = ? AND oi.status = 'cancelled'
         ORDER BY oi.created_at DESC LIMIT 40`
      )
      .all(restaurantId);

    const expenses = db
      .prepare(
        `SELECT * FROM expenses WHERE restaurant_id = ? AND expense_date BETWEEN ? AND ? ORDER BY expense_date DESC`
      )
      .all(restaurantId, fromDate, toDate) as { amount: number; category: string }[];
    const totalExpenses = expenses.reduce((s, e) => s + Number(e.amount || 0), 0);

    const stockValuation = db
      .prepare(
        `SELECT name, unit, current_stock, unit_cost, (current_stock * unit_cost) as value
         FROM ingredients WHERE restaurant_id = ? AND branch_id = ? ORDER BY value DESC`
      )
      .all(restaurantId, branchId) as { value: number }[];
    const totalStockValue = stockValuation.reduce((s, i) => s + Number(i.value || 0), 0);

    const estimatedFoodCost = Number((grossSales * 0.31).toFixed(2));
    const netProfit = Number((grossSales - totalRefunds - totalCgst - totalSgst - estimatedFoodCost - totalExpenses).toFixed(2));

    const shifts = db
      .prepare(
        `SELECT s.*, u.name as cashier_name FROM cashier_shifts s JOIN users u ON u.id = s.cashier_id WHERE s.restaurant_id = ? ORDER BY s.opened_at DESC LIMIT 20`
      )
      .all(restaurantId);

    const customers = db
      .prepare(`SELECT * FROM customers WHERE restaurant_id = ? ORDER BY total_spent DESC LIMIT 25`)
      .all(restaurantId);

    return {
      range: { from: fromDate, to: toDate },
      summary: {
        grossSales: Number(grossSales.toFixed(2)),
        netSales: Number((grossSales - totalRefunds).toFixed(2)),
        invoiceCount: invoices.length,
        avgOrderValue: invoices.length > 0 ? Number((grossSales / invoices.length).toFixed(2)) : 0,
        totalDiscounts: Number(totalDiscounts.toFixed(2)),
        totalRefunds: Number(totalRefunds.toFixed(2)),
        totalCgst: Number(totalCgst.toFixed(2)),
        totalSgst: Number(totalSgst.toFixed(2)),
        totalGst: Number((totalCgst + totalSgst).toFixed(2)),
        totalServiceCharge: Number(totalServiceCharge.toFixed(2)),
        totalExpenses: Number(totalExpenses.toFixed(2)),
        estimatedFoodCost,
        foodCostPct: grossSales > 0 ? Number(((estimatedFoodCost / grossSales) * 100).toFixed(1)) : 0,
        netProfit,
        totalStockValue: Number(totalStockValue.toFixed(2)),
      },
      dailySales: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      hourlySales: Array.from(hourlyMap.values()).sort((a, b) => a.hour.localeCompare(b.hour)),
      paymentBreakdown: Array.from(paymentMap.entries()).map(([method, amount]) => ({ method: method.toUpperCase(), amount: Number(amount.toFixed(2)) })),
      itemSales: Array.from(itemMap.values()).sort((a, b) => b.revenue - a.revenue),
      categorySales: Array.from(categoryMap.values()).sort((a, b) => b.revenue - a.revenue),
      tableRevenue: Array.from(tableMap.values()).sort((a, b) => b.revenue - a.revenue),
      captainPerformance: Array.from(captainMap.values()).sort((a, b) => b.revenue - a.revenue),
      branchPerformance: Array.from(branchMap.values()).sort((a, b) => b.revenue - a.revenue),
      cancelledItems,
      expenses,
      stockValuation,
      shifts,
      customers,
      recentInvoices: invoices.slice(0, 30),
    };
  };

  router.get('/reports/comprehensive', requireAuth, (req: AuthedRequest, res) => {
    const { restaurantId, branchId } = getTenant(req);
    const fromDate = typeof req.query.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from)
      ? req.query.from
      : new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    const toDate = typeof req.query.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to)
      ? req.query.to
      : new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const allBranches = req.query.allBranches === 'true';

    res.json(buildComprehensiveReport(restaurantId, branchId, fromDate, toDate, allBranches));
  });

  // Permanent Saved Reports Archive
  router.get('/reports/saved', requireAuth, (req: AuthedRequest, res) => {
    const allTenants = req.user?.role === 'super_admin' && req.query.allTenants === 'true';
    if (allTenants) {
      const reports = db
        .prepare(
          `SELECT sr.id, sr.restaurant_id, sr.branch_id, sr.title, sr.report_type, sr.date_from, sr.date_to, sr.all_branches,
                  sr.summary_json, sr.created_by_name, sr.created_at, r.name as restaurant_name, b.name as branch_name
           FROM saved_reports sr
           JOIN restaurants r ON r.id = sr.restaurant_id
           LEFT JOIN branches b ON b.id = sr.branch_id
           ORDER BY sr.created_at DESC LIMIT 200`
        )
        .all();
      res.json({ reports });
      return;
    }
    const { restaurantId } = getTenant(req);
    const reports = db
      .prepare(
        `SELECT sr.id, sr.restaurant_id, sr.branch_id, sr.title, sr.report_type, sr.date_from, sr.date_to, sr.all_branches,
                sr.summary_json, sr.created_by_name, sr.created_at, r.name as restaurant_name, b.name as branch_name
         FROM saved_reports sr
         JOIN restaurants r ON r.id = sr.restaurant_id
         LEFT JOIN branches b ON b.id = sr.branch_id
         WHERE sr.restaurant_id = ?
         ORDER BY sr.created_at DESC LIMIT 200`
      )
      .all(restaurantId);
    res.json({ reports });
  });

  router.get('/reports/saved/:id', requireAuth, (req: AuthedRequest, res) => {
    const row = db
      .prepare(
        `SELECT sr.*, r.name as restaurant_name, b.name as branch_name
         FROM saved_reports sr
         JOIN restaurants r ON r.id = sr.restaurant_id
         LEFT JOIN branches b ON b.id = sr.branch_id
         WHERE sr.id = ?`
      )
      .get(req.params.id) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'Archived report not found' });
      return;
    }
    if (req.user?.role !== 'super_admin' && row.restaurant_id !== req.user?.restaurant_id) {
      res.status(403).json({ error: 'Access denied to this restaurant report' });
      return;
    }
    res.json({
      report: {
        ...row,
        summary: JSON.parse(String(row.summary_json || '{}')),
        payload: JSON.parse(String(row.payload_json || '{}')),
      },
    });
  });

  router.post('/reports/saved', requireAuth, (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        title: z.string().min(2).max(140),
        reportType: z.enum(['comprehensive', 'daily_sales', 'gst_summary', 'profit_loss', 'shift_eod', 'inventory']).default('comprehensive'),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        allBranches: z.boolean().optional().default(false),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid report title and date range (YYYY-MM-DD) are required' });
      return;
    }

    const { restaurantId, branchId } = getTenant(req);
    const snapshot = buildComprehensiveReport(restaurantId, branchId, parsed.data.from, parsed.data.to, parsed.data.allBranches);
    const id = `rep_${crypto.randomUUID().slice(0, 10)}`;

    db.prepare(
      `INSERT INTO saved_reports (id, restaurant_id, branch_id, title, report_type, date_from, date_to, all_branches, summary_json, payload_json, created_by, created_by_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      restaurantId,
      parsed.data.allBranches ? null : branchId,
      parsed.data.title,
      parsed.data.reportType,
      parsed.data.from,
      parsed.data.to,
      parsed.data.allBranches ? 1 : 0,
      JSON.stringify(snapshot.summary),
      JSON.stringify(snapshot),
      req.user?.id || null,
      req.user?.name || 'Staff'
    );

    queueSyncEvent({
      restaurantId,
      entityType: 'saved_report',
      entityId: id,
      operation: 'create',
      payload: {
        id,
        title: parsed.data.title,
        reportType: parsed.data.reportType,
        from: parsed.data.from,
        to: parsed.data.to,
        summary: snapshot.summary,
      },
    });

    writeAuditLog({
      restaurantId,
      branchId,
      userId: req.user?.id,
      userName: req.user?.name,
      action: 'REPORT_ARCHIVED',
      entityType: 'saved_report',
      entityId: id,
      details: { title: parsed.data.title, from: parsed.data.from, to: parsed.data.to, grossSales: snapshot.summary.grossSales },
    });

    res.status(201).json({ id, title: parsed.data.title, summary: snapshot.summary });
  });

  // Permanent Order History Archive (never erased after table settlement)
  router.get('/orders/archive', requireAuth, (req: AuthedRequest, res) => {
    const allTenants = req.user?.role === 'super_admin' && req.query.allTenants === 'true';
    const { restaurantId, branchId } = getTenant(req);
    const allBranches = req.query.allBranches === 'true' || allTenants;
    const statusFilter = typeof req.query.status === 'string' && ['active', 'billed', 'cancelled'].includes(req.query.status) ? req.query.status : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

    const whereParts: string[] = [];
    const args: unknown[] = [];
    if (!allTenants) {
      whereParts.push('o.restaurant_id = ?');
      args.push(restaurantId);
    }
    if (!allBranches) {
      whereParts.push('o.branch_id = ?');
      args.push(branchId);
    }
    if (statusFilter) {
      whereParts.push('o.status = ?');
      args.push(statusFilter);
    }
    if (typeof req.query.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from)) {
      whereParts.push('date(o.created_at) >= ?');
      args.push(req.query.from);
    }
    if (typeof req.query.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to)) {
      whereParts.push('date(o.created_at) <= ?');
      args.push(req.query.to);
    }
    const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';

    const orders = db
      .prepare(
        `SELECT o.*, r.name as restaurant_name, b.name as branch_name, t.code as table_code, t.name as table_name,
                u.name as captain_name,
                (SELECT i.invoice_number FROM invoices i WHERE i.order_id = o.id ORDER BY i.created_at DESC LIMIT 1) as invoice_number,
                (SELECT COALESCE(SUM(i.grand_total), 0) FROM invoices i WHERE i.order_id = o.id) as billed_total,
                (SELECT i.payment_status FROM invoices i WHERE i.order_id = o.id ORDER BY i.created_at DESC LIMIT 1) as payment_status
         FROM orders o
         JOIN restaurants r ON r.id = o.restaurant_id
         JOIN branches b ON b.id = o.branch_id
         LEFT JOIN dining_tables t ON t.id = o.table_id
         LEFT JOIN users u ON u.id = o.captain_id
         ${whereSql}
         ORDER BY o.created_at DESC
         LIMIT 250`
      )
      .all(...args) as Record<string, unknown>[];

    const itemStmt = db.prepare(
      `SELECT id, item_name, quantity, unit_price, variant_name, addons_total, instructions, status
       FROM order_items WHERE order_id = ? ORDER BY created_at ASC`
    );

    const enriched = orders
      .map((o) => {
        const items = itemStmt.all(String(o.id)) as { quantity: number; unit_price: number; addons_total: number; status: string; item_name: string }[];
        const itemsSubtotal = items
          .filter((it) => it.status !== 'cancelled')
          .reduce((s, it) => s + it.quantity * (Number(it.unit_price) + Number(it.addons_total || 0)), 0);
        return { ...o, items, items_subtotal: Number(itemsSubtotal.toFixed(2)) } as Record<string, unknown>;
      })
      .filter((o) => {
        if (!search) return true;
        const hay = `${String(o.order_number || '')} ${String(o.customer_name || '')} ${String(o.customer_phone || '')} ${String(o.table_name || '')} ${String(o.invoice_number || '')} ${String(o.restaurant_name || '')}`.toLowerCase();
        return hay.includes(search);
      });

    res.json({ orders: enriched });
  });

  // ==================== SUPER ADMIN PANEL — ATH INNOVATIONS ====================
  router.get('/super-admin/overview', requireAuth, requireRole(['super_admin']), (_req, res) => {
    const tenants = db
      .prepare(
        `SELECT r.*,
          (SELECT COUNT(*) FROM branches b WHERE b.restaurant_id = r.id) as branch_count,
          (SELECT COUNT(*) FROM users u WHERE u.restaurant_id = r.id) as staff_count,
          (SELECT COUNT(*) FROM printers p WHERE p.restaurant_id = r.id) as printer_count,
          (SELECT COUNT(*) FROM orders o WHERE o.restaurant_id = r.id) as order_count,
          (SELECT COUNT(*) FROM saved_reports sr WHERE sr.restaurant_id = r.id) as saved_report_count,
          (SELECT COALESCE(SUM(grand_total), 0) FROM invoices i WHERE i.restaurant_id = r.id) as gmv_total
         FROM restaurants r
         ORDER BY r.created_at DESC`
      )
      .all() as { status: string; monthly_fee: number }[];

    const tickets = db
      .prepare(
        `SELECT t.*, r.name as restaurant_name
         FROM support_tickets t
         JOIN restaurants r ON r.id = t.restaurant_id
         ORDER BY CASE t.status WHEN 'open' THEN 1 WHEN 'in_progress' THEN 2 ELSE 3 END, t.created_at DESC`
      )
      .all();

    const activeTenants = tenants.filter((t) => t.status === 'active').length;
    const trialTenants = tenants.filter((t) => t.status === 'trial').length;
    const mrr = tenants
      .filter((t) => t.status === 'active')
      .reduce((s, t) => s + Number(t.monthly_fee || 0), 0);

    const dbInfo = getDatabaseFileInfo();
    const syncOverview = getSyncStatus(null);

    res.json({
      metrics: {
        totalTenants: tenants.length,
        activeTenants,
        trialTenants,
        mrr,
        arr: mrr * 12,
        softwareVersion: '2.5.0',
        uptimeSeconds: Math.floor(process.uptime()),
        memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      },
      tenants,
      tickets,
      dbInfo,
      syncOverview,
    });
  });

  // Super Admin Full Tenant Inspector & Editor Data
  router.get('/super-admin/tenants/:id/details', requireAuth, requireRole(['super_admin']), (req, res) => {
    const rest = db.prepare(`SELECT * FROM restaurants WHERE id = ?`).get(req.params.id);
    if (!rest) {
      res.status(404).json({ error: 'Restaurant tenant not found' });
      return;
    }
    const branches = db.prepare(`SELECT * FROM branches WHERE restaurant_id = ? ORDER BY created_at ASC`).all(req.params.id);
    const users = db
      .prepare(
        `SELECT id, restaurant_id, branch_id, name, email, phone, role, is_active, created_at
         FROM users WHERE restaurant_id = ? ORDER BY created_at ASC`
      )
      .all(req.params.id);
    const categories = db.prepare(`SELECT * FROM categories WHERE restaurant_id = ? ORDER BY sort_order ASC`).all(req.params.id);
    const menuItems = db
      .prepare(
        `SELECT m.*, c.name as category_name
         FROM menu_items m
         LEFT JOIN categories c ON c.id = m.category_id
         WHERE m.restaurant_id = ?
         ORDER BY m.name ASC`
      )
      .all(req.params.id);
    const tables = db
      .prepare(
        `SELECT t.*, b.name as branch_name
         FROM dining_tables t
         JOIN branches b ON b.id = t.branch_id
         WHERE t.restaurant_id = ?
         ORDER BY b.name ASC, t.code ASC`
      )
      .all(req.params.id);
    const printers = db
      .prepare(
        `SELECT p.*, b.name as branch_name
         FROM printers p
         JOIN branches b ON b.id = p.branch_id
         WHERE p.restaurant_id = ?
         ORDER BY p.name ASC`
      )
      .all(req.params.id);
    const orders = db
      .prepare(
        `SELECT o.*, b.name as branch_name, t.name as table_name,
                (SELECT i.invoice_number FROM invoices i WHERE i.order_id = o.id ORDER BY i.created_at DESC LIMIT 1) as invoice_number,
                (SELECT COALESCE(SUM(i.grand_total), 0) FROM invoices i WHERE i.order_id = o.id) as billed_total
         FROM orders o
         JOIN branches b ON b.id = o.branch_id
         LEFT JOIN dining_tables t ON t.id = o.table_id
         WHERE o.restaurant_id = ?
         ORDER BY o.created_at DESC LIMIT 100`
      )
      .all(req.params.id);
    const savedReports = db
      .prepare(
        `SELECT id, restaurant_id, branch_id, title, report_type, date_from, date_to, all_branches, summary_json, created_by_name, created_at
         FROM saved_reports WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 100`
      )
      .all(req.params.id);

    res.json({
      restaurant: rest,
      branches,
      users,
      categories,
      menuItems,
      tables,
      printers,
      orders,
      savedReports,
    });
  });

  router.post('/super-admin/tenants', requireAuth, requireRole(['super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(100),
        legalName: z.string().min(2).max(120),
        email: z.string().email(),
        phone: z.string().max(24).optional().default(''),
        address: z.string().max(200).optional().default(''),
        gstin: z.string().max(24).optional().default(''),
        plan: z.enum(['starter_monthly', 'pro_monthly', 'pro_yearly', 'enterprise_yearly']),
        monthlyFee: z.number().min(0),
        status: z.enum(['active', 'trial']).default('trial'),
        ownerName: z.string().min(2).max(80),
        ownerPassword: z.string().min(6),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid tenant onboarding data' });
      return;
    }

    const restId = `rest_${crypto.randomUUID().slice(0, 8)}`;
    const branchId = `br_${crypto.randomUUID().slice(0, 8)}`;
    const ownerId = `usr_${crypto.randomUUID().slice(0, 8)}`;
    const trialEnds = parsed.data.status === 'trial' ? new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10) : null;
    const subExpires = new Date(Date.now() + (parsed.data.plan.includes('yearly') ? 365 : 30) * 86_400_000).toISOString().slice(0, 10);

    try {
      const tx = db.transaction(() => {
        db.prepare(
          `INSERT INTO restaurants (id, name, legal_name, gstin, phone, email, address, plan, status, trial_ends_at, subscription_expires_at, monthly_fee)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          restId,
          parsed.data.name,
          parsed.data.legalName,
          parsed.data.gstin,
          parsed.data.phone,
          parsed.data.email,
          parsed.data.address,
          parsed.data.plan,
          parsed.data.status,
          trialEnds,
          subExpires,
          parsed.data.monthlyFee
        );

        db.prepare(`INSERT INTO branches (id, restaurant_id, name, code, address, phone) VALUES (?, ?, ?, ?, ?, ?)`).run(
          branchId,
          restId,
          `${parsed.data.name} — Main`,
          'HQ-01',
          parsed.data.address,
          parsed.data.phone
        );

        db.prepare(
          `INSERT INTO users (id, restaurant_id, branch_id, name, email, phone, role, password_hash, pin_hash)
           VALUES (?, ?, ?, ?, ?, ?, 'owner', ?, ?)`
        ).run(
          ownerId,
          restId,
          branchId,
          parsed.data.ownerName,
          parsed.data.email.toLowerCase(),
          parsed.data.phone,
          hashSecret(parsed.data.ownerPassword),
          hashSecret('1234')
        );
      });
      tx();
      res.status(201).json({ id: restId, branchId, ownerId });
    } catch {
      res.status(409).json({ error: 'Owner email already registered in MyMenuOS' });
    }
  });

  // Super Admin Edit Everything on a Restaurant (including Restaurant Name, Legal Name, GSTIN, Taxes, Plan, Features)
  router.patch('/super-admin/tenants/:id', requireAuth, requireRole(['super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(120).optional(),
        legalName: z.string().min(2).max(150).optional(),
        gstin: z.string().max(30).optional(),
        fssai: z.string().max(30).optional(),
        phone: z.string().max(30).optional(),
        email: z.string().email().optional(),
        address: z.string().max(250).optional(),
        currency: z.string().min(1).max(10).optional(),
        gstRate: z.number().min(0).max(28).optional(),
        serviceChargeRate: z.number().min(0).max(25).optional(),
        autoRound: z.boolean().optional(),
        status: z.enum(['active', 'trial', 'suspended']).optional(),
        plan: z.enum(['starter_monthly', 'pro_monthly', 'pro_yearly', 'enterprise_yearly']).optional(),
        monthlyFee: z.number().min(0).optional(),
        trialEndsAt: z.string().nullable().optional(),
        subscriptionExpiresAt: z.string().nullable().optional(),
        features: z.record(z.string(), z.boolean()).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid tenant update fields' });
      return;
    }

    const cur = db.prepare(`SELECT * FROM restaurants WHERE id = ?`).get(req.params.id) as Record<string, unknown> | undefined;
    if (!cur) {
      res.status(404).json({ error: 'Tenant not found' });
      return;
    }

    const nextName = parsed.data.name ?? String(cur.name);
    db.prepare(
      `UPDATE restaurants
       SET name = ?, legal_name = ?, gstin = ?, fssai = ?, phone = ?, email = ?, address = ?, currency = ?,
           gst_rate = ?, service_charge_rate = ?, auto_round = ?,
           status = ?, plan = ?, monthly_fee = ?, trial_ends_at = ?, subscription_expires_at = ?, features_json = ?
       WHERE id = ?`
    ).run(
      nextName,
      parsed.data.legalName ?? cur.legal_name,
      parsed.data.gstin ?? cur.gstin,
      parsed.data.fssai ?? cur.fssai,
      parsed.data.phone ?? cur.phone,
      parsed.data.email ?? cur.email,
      parsed.data.address ?? cur.address,
      parsed.data.currency ?? cur.currency,
      parsed.data.gstRate ?? cur.gst_rate,
      parsed.data.serviceChargeRate ?? cur.service_charge_rate,
      parsed.data.autoRound === undefined ? cur.auto_round : parsed.data.autoRound ? 1 : 0,
      parsed.data.status ?? cur.status,
      parsed.data.plan ?? cur.plan,
      parsed.data.monthlyFee ?? cur.monthly_fee,
      parsed.data.trialEndsAt === undefined ? cur.trial_ends_at : parsed.data.trialEndsAt,
      parsed.data.subscriptionExpiresAt === undefined ? cur.subscription_expires_at : parsed.data.subscriptionExpiresAt,
      parsed.data.features ? JSON.stringify(parsed.data.features) : cur.features_json,
      req.params.id
    );

    queueSyncEvent({
      restaurantId: req.params.id,
      entityType: 'restaurant',
      entityId: req.params.id,
      operation: 'update',
      payload: { name: nextName, ...parsed.data },
    });
    writeAuditLog({
      restaurantId: req.params.id,
      userId: req.user?.id,
      userName: req.user?.name,
      action: 'SUPER_ADMIN_EDIT_RESTAURANT',
      entityType: 'restaurant',
      entityId: req.params.id,
      details: { previousName: cur.name, nextName, fields: Object.keys(parsed.data) },
    });
    io.emit('restaurant:updated', { restaurantId: req.params.id, name: nextName });
    res.json({ ok: true, name: nextName });
  });

  // Super Admin Edit Branch
  router.patch('/super-admin/branches/:id', requireAuth, requireRole(['super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(100).optional(),
        code: z.string().min(2).max(20).optional(),
        address: z.string().max(240).optional(),
        phone: z.string().max(30).optional(),
        isActive: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid branch update' });
      return;
    }
    const cur = db.prepare(`SELECT * FROM branches WHERE id = ?`).get(req.params.id) as Record<string, unknown> | undefined;
    if (!cur) {
      res.status(404).json({ error: 'Branch not found' });
      return;
    }
    db.prepare(`UPDATE branches SET name = ?, code = ?, address = ?, phone = ?, is_active = ? WHERE id = ?`).run(
      parsed.data.name ?? cur.name,
      parsed.data.code ?? cur.code,
      parsed.data.address ?? cur.address,
      parsed.data.phone ?? cur.phone,
      parsed.data.isActive === undefined ? cur.is_active : parsed.data.isActive ? 1 : 0,
      req.params.id
    );
    writeAuditLog({
      restaurantId: String(cur.restaurant_id),
      branchId: req.params.id,
      userId: req.user?.id,
      userName: req.user?.name,
      action: 'SUPER_ADMIN_EDIT_BRANCH',
      entityType: 'branch',
      entityId: req.params.id,
      details: parsed.data,
    });
    io.emit('restaurant:updated', { restaurantId: String(cur.restaurant_id) });
    res.json({ ok: true });
  });

  router.post('/super-admin/tenants/:id/branches', requireAuth, requireRole(['super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(100),
        code: z.string().min(2).max(20),
        address: z.string().max(240).optional().default(''),
        phone: z.string().max(30).optional().default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Branch name and code required' });
      return;
    }
    const rest = db.prepare(`SELECT id FROM restaurants WHERE id = ?`).get(req.params.id);
    if (!rest) {
      res.status(404).json({ error: 'Restaurant not found' });
      return;
    }
    const id = `br_${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(`INSERT INTO branches (id, restaurant_id, name, code, address, phone) VALUES (?, ?, ?, ?, ?, ?)`).run(
      id,
      req.params.id,
      parsed.data.name,
      parsed.data.code.toUpperCase(),
      parsed.data.address,
      parsed.data.phone
    );
    io.emit('restaurant:updated', { restaurantId: req.params.id });
    res.status(201).json({ id });
  });

  // Super Admin Edit Staff / Owner Account
  router.patch('/super-admin/users/:id', requireAuth, requireRole(['super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(80).optional(),
        email: z.string().email().optional(),
        phone: z.string().max(30).optional(),
        role: z.enum(['owner', 'manager', 'cashier', 'captain', 'kitchen']).optional(),
        branchId: z.string().nullable().optional(),
        isActive: z.boolean().optional(),
        newPassword: z.string().min(6).max(80).optional(),
        newPin: z.string().regex(/^\d{4,6}$/).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid user update' });
      return;
    }
    const cur = db.prepare(`SELECT * FROM users WHERE id = ?`).get(req.params.id) as Record<string, unknown> | undefined;
    if (!cur) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (cur.role === 'super_admin') {
      res.status(403).json({ error: 'Cannot alter Super Admin role via tenant editor' });
      return;
    }
    try {
      db.prepare(
        `UPDATE users SET name = ?, email = ?, phone = ?, role = ?, branch_id = ?, is_active = ?, password_hash = ?, pin_hash = ? WHERE id = ?`
      ).run(
        parsed.data.name ?? cur.name,
        parsed.data.email ? parsed.data.email.toLowerCase() : cur.email,
        parsed.data.phone ?? cur.phone,
        parsed.data.role ?? cur.role,
        parsed.data.branchId === undefined ? cur.branch_id : parsed.data.branchId,
        parsed.data.isActive === undefined ? cur.is_active : parsed.data.isActive ? 1 : 0,
        parsed.data.newPassword ? hashSecret(parsed.data.newPassword) : cur.password_hash,
        parsed.data.newPin ? hashSecret(parsed.data.newPin) : cur.pin_hash,
        req.params.id
      );
      writeAuditLog({
        restaurantId: cur.restaurant_id ? String(cur.restaurant_id) : null,
        userId: req.user?.id,
        userName: req.user?.name,
        action: 'SUPER_ADMIN_EDIT_USER',
        entityType: 'user',
        entityId: req.params.id,
        details: { email: parsed.data.email ?? cur.email, role: parsed.data.role ?? cur.role, passwordReset: Boolean(parsed.data.newPassword) },
      });
      res.json({ ok: true });
    } catch {
      res.status(409).json({ error: 'Email already used by another user' });
    }
  });

  // Super Admin Edit Menu Item
  router.patch('/super-admin/menu-items/:id', requireAuth, requireRole(['super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(120).optional(),
        description: z.string().max(400).optional(),
        price: z.number().min(0).optional(),
        costPrice: z.number().min(0).optional(),
        department: z.string().min(2).max(60).optional(),
        isVeg: z.boolean().optional(),
        isAvailable: z.boolean().optional(),
        gstRate: z.number().min(0).max(28).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid menu item update' });
      return;
    }
    const cur = db.prepare(`SELECT * FROM menu_items WHERE id = ?`).get(req.params.id) as Record<string, unknown> | undefined;
    if (!cur) {
      res.status(404).json({ error: 'Menu item not found' });
      return;
    }
    db.prepare(
      `UPDATE menu_items SET name = ?, description = ?, price = ?, cost_price = ?, department = ?, is_veg = ?, is_available = ?, gst_rate = ? WHERE id = ?`
    ).run(
      parsed.data.name ?? cur.name,
      parsed.data.description ?? cur.description,
      parsed.data.price ?? cur.price,
      parsed.data.costPrice ?? cur.cost_price,
      parsed.data.department ?? cur.department,
      parsed.data.isVeg === undefined ? cur.is_veg : parsed.data.isVeg ? 1 : 0,
      parsed.data.isAvailable === undefined ? cur.is_available : parsed.data.isAvailable ? 1 : 0,
      parsed.data.gstRate ?? cur.gst_rate,
      req.params.id
    );
    writeAuditLog({
      restaurantId: String(cur.restaurant_id),
      userId: req.user?.id,
      userName: req.user?.name,
      action: 'SUPER_ADMIN_EDIT_MENU_ITEM',
      entityType: 'menu_item',
      entityId: req.params.id,
      details: parsed.data,
    });
    res.json({ ok: true });
  });

  // Super Admin Edit Dining Table
  router.patch('/super-admin/tables/:id', requireAuth, requireRole(['super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(1).max(60).optional(),
        code: z.string().min(1).max(16).optional(),
        floorZone: z.string().min(1).max(60).optional(),
        capacity: z.number().int().min(1).max(40).optional(),
        status: z.enum(['available', 'occupied', 'preparing', 'ready', 'bill_requested', 'reserved']).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid table update' });
      return;
    }
    const cur = db.prepare(`SELECT * FROM dining_tables WHERE id = ?`).get(req.params.id) as Record<string, unknown> | undefined;
    if (!cur) {
      res.status(404).json({ error: 'Table not found' });
      return;
    }
    db.prepare(`UPDATE dining_tables SET name = ?, code = ?, floor_zone = ?, capacity = ?, status = ? WHERE id = ?`).run(
      parsed.data.name ?? cur.name,
      parsed.data.code ? parsed.data.code.toUpperCase() : cur.code,
      parsed.data.floorZone ?? cur.floor_zone,
      parsed.data.capacity ?? cur.capacity,
      parsed.data.status ?? cur.status,
      req.params.id
    );
    io.to(`branch:${cur.branch_id}`).emit('tables:updated');
    res.json({ ok: true });
  });

  // Super Admin Edit Order Record
  router.patch('/super-admin/orders/:id', requireAuth, requireRole(['super_admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        customerName: z.string().max(100).optional(),
        customerPhone: z.string().max(30).optional(),
        status: z.enum(['active', 'billed', 'cancelled']).optional(),
        notes: z.string().max(300).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid order update' });
      return;
    }
    const cur = db.prepare(`SELECT * FROM orders WHERE id = ?`).get(req.params.id) as Record<string, unknown> | undefined;
    if (!cur) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    db.prepare(`UPDATE orders SET customer_name = ?, customer_phone = ?, status = ?, notes = ?, updated_at = datetime('now') WHERE id = ?`).run(
      parsed.data.customerName ?? cur.customer_name,
      parsed.data.customerPhone ?? cur.customer_phone,
      parsed.data.status ?? cur.status,
      parsed.data.notes ?? cur.notes,
      req.params.id
    );
    writeAuditLog({
      restaurantId: String(cur.restaurant_id),
      branchId: String(cur.branch_id),
      userId: req.user?.id,
      userName: req.user?.name,
      action: 'SUPER_ADMIN_EDIT_ORDER',
      entityType: 'order',
      entityId: req.params.id,
      details: parsed.data,
    });
    res.json({ ok: true });
  });

  router.patch('/super-admin/tickets/:id', requireAuth, requireRole(['super_admin']), (req, res) => {
    const parsed = z.object({ status: z.enum(['open', 'in_progress', 'resolved']) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid ticket status' });
      return;
    }
    db.prepare(`UPDATE support_tickets SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(parsed.data.status, req.params.id);
    res.json({ ok: true });
  });

  return router;
}

