import crypto from 'crypto';
import { db } from '../db/database.ts';

export function deductInventoryForItems(params: {
  restaurantId: string;
  branchId: string;
  orderId: string;
  userId?: string | null;
  items: { menuItemId: string; quantity: number }[];
}): { lowStockAlerts: string[]; disabledMenuItems: string[] } {
  const lowStockAlerts: string[] = [];
  const disabledMenuItems: string[] = [];

  const getRecipes = db.prepare(
    `SELECT r.ingredient_id, r.qty_per_serving, i.name, i.current_stock, i.min_stock
     FROM recipes r
     JOIN ingredients i ON i.id = r.ingredient_id
     WHERE r.menu_item_id = ? AND i.branch_id = ?`
  );
  const updateStock = db.prepare(
    `UPDATE ingredients SET current_stock = MAX(0, current_stock - ?), updated_at = datetime('now') WHERE id = ?`
  );
  const insertLog = db.prepare(
    `INSERT INTO inventory_logs (id, restaurant_id, branch_id, ingredient_id, change_qty, reason, notes, reference_id, created_by)
     VALUES (?, ?, ?, ?, ?, 'order_deduction', ?, ?, ?)`
  );

  for (const item of params.items) {
    const recipes = getRecipes.all(item.menuItemId, params.branchId) as {
      ingredient_id: string;
      qty_per_serving: number;
      name: string;
      current_stock: number;
      min_stock: number;
    }[];

    for (const r of recipes) {
      const deduct = Number((r.qty_per_serving * item.quantity).toFixed(4));
      updateStock.run(deduct, r.ingredient_id);
      insertLog.run(
        `invl_${crypto.randomUUID().slice(0, 10)}`,
        params.restaurantId,
        params.branchId,
        r.ingredient_id,
        -deduct,
        `Auto-deducted for order ${params.orderId}`,
        params.orderId,
        params.userId ?? null
      );

      const newStock = Math.max(0, r.current_stock - deduct);
      if (newStock <= r.min_stock) {
        lowStockAlerts.push(`${r.name} (${newStock.toFixed(2)} remaining)`);
      }

      // If ingredient hits 0, automatically disable dependent menu items to prevent ordering unavailable dishes
      if (newStock <= 0) {
        const affected = db
          .prepare(`SELECT DISTINCT menu_item_id FROM recipes WHERE ingredient_id = ?`)
          .all(r.ingredient_id) as { menu_item_id: string }[];
        for (const a of affected) {
          db.prepare(`UPDATE menu_items SET is_available = 0 WHERE id = ?`).run(a.menu_item_id);
          disabledMenuItems.push(a.menu_item_id);
        }
      }
    }
  }

  return { lowStockAlerts, disabledMenuItems };
}
