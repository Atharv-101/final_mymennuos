import assert from 'node:assert/strict';
import { initSchema, db } from '../server/db/database.ts';
import { seedDatabase } from '../server/db/seed.ts';
import { verifySecret } from '../server/auth/auth.ts';
import { buildKotPayload, buildInvoicePayload } from '../server/services/printerService.ts';
import { deductInventoryForItems } from '../server/services/inventoryService.ts';
import { getSyncStatus, queueSyncEvent, runCloudSync } from '../server/services/syncService.ts';

async function runTests() {
  console.log('Running MyMenuOS Core Integration Tests...');

  initSchema();
  seedDatabase();

  // 1. Verify WAL mode
  const wal = String(db.pragma('journal_mode', { simple: true })).toLowerCase();
  assert.equal(wal, 'wal', 'SQLite must operate in WAL mode');

  // 2. Verify scrypt password hashing for seeded staff
  const owner = db.prepare(`SELECT password_hash FROM users WHERE email = 'owner@spiceroute.in'`).get() as { password_hash: string };
  assert.ok(verifySecret('Demo@123', owner.password_hash), 'Owner password verification must pass');
  assert.ok(!verifySecret('WrongPassword', owner.password_hash), 'Invalid password must fail');

  // 3. Verify ESC/POS KOT binary payload generation (58mm & 80mm)
  const kot58 = buildKotPayload(
    {
      restaurantName: 'Spice Route Kitchen',
      branchName: 'KP Flagship',
      kotNumber: 'KOT-TEST-1',
      tableName: 'Table 01',
      sourceLabel: 'QR (T1)',
      department: 'Tandoor',
      kotType: 'regular',
      createdAt: new Date().toISOString(),
      items: [{ name: 'Paneer Tikka', quantity: 2, instructions: 'Less spicy' }],
    },
    58
  );
  assert.ok(kot58.plainText.includes('KOT-TEST-1'), 'KOT plain text must contain KOT number');
  assert.ok(kot58.escposBuffer.includes(Buffer.from([0x1d, 0x56, 0x01])), 'ESC/POS payload must end with cut command');

  // 4. Verify Invoice ESC/POS payload
  const inv80 = buildInvoicePayload(
    {
      restaurantName: 'Spice Route Kitchen',
      legalName: 'Spice Route Pvt Ltd',
      address: 'Koregaon Park, Pune',
      phone: '+91 20 2615 4820',
      gstin: '27AABCS1429B1Z5',
      fssai: '11523036000482',
      invoiceNumber: 'INV-TEST-1',
      tableName: 'Table 01',
      customerName: 'Test Guest',
      createdAt: new Date().toISOString(),
      items: [{ name: 'Butter Chicken', quantity: 1, unitPrice: 440, total: 440 }],
      subtotal: 440,
      discountAmount: 0,
      cgstAmount: 11,
      sgstAmount: 11,
      gstRate: 5,
      serviceCharge: 0,
      roundOff: 0,
      grandTotal: 462,
      payments: [{ method: 'upi', amount: 462 }],
    },
    80
  );
  assert.ok(inv80.plainText.includes('INV-TEST-1'), 'Invoice must contain invoice number');
  assert.ok(inv80.plainText.includes('CGST'), 'Invoice must contain GST split');

  // 5. Verify Recipe-based inventory deduction
  const before = (db.prepare(`SELECT current_stock FROM ingredients WHERE id = 'ing_paneer'`).get() as { current_stock: number }).current_stock;
  deductInventoryForItems({
    restaurantId: 'rest_spiceroute',
    branchId: 'br_pune_kp',
    orderId: 'ord_test_deduct',
    items: [{ menuItemId: 'item_paneer_tikka', quantity: 1 }],
  });
  const after = (db.prepare(`SELECT current_stock FROM ingredients WHERE id = 'ing_paneer'`).get() as { current_stock: number }).current_stock;
  assert.ok(after < before, 'Recipe deduction must reduce raw ingredient stock');
  // Restore test deduction
  db.prepare(`UPDATE ingredients SET current_stock = ? WHERE id = 'ing_paneer'`).run(before);
  db.prepare(`DELETE FROM inventory_logs WHERE reference_id = 'ord_test_deduct'`).run();

  // 6. Verify offline-first sync status & idempotency deduplication
  const syncKey = `test_dedupe_${Date.now()}`;
  queueSyncEvent({
    restaurantId: 'rest_spiceroute',
    entityType: 'order',
    entityId: 'ord_test_dedupe',
    operation: 'create',
    payload: { orderNumber: 'ORD-TEST' },
    idempotencyKey: syncKey,
  });
  queueSyncEvent({
    restaurantId: 'rest_spiceroute',
    entityType: 'order',
    entityId: 'ord_test_dedupe',
    operation: 'create',
    payload: { orderNumber: 'ORD-TEST' },
    idempotencyKey: syncKey,
  });
  const dupCount = (
    db.prepare(`SELECT COUNT(*) as c FROM sync_outbox WHERE idempotency_key = ?`).get(syncKey) as { c: number }
  ).c;
  assert.equal(dupCount, 1, 'Sync outbox must deduplicate identical idempotency keys');
  db.prepare(`DELETE FROM sync_outbox WHERE idempotency_key = ?`).run(syncKey);

  const syncStatus = getSyncStatus('rest_spiceroute');
  assert.equal(syncStatus.sqliteMode, 'WAL', 'Sync status must confirm SQLite WAL mode');
  const syncRun = await runCloudSync('rest_spiceroute');
  assert.equal(typeof syncRun.message, 'string', 'Cloud sync must return gracefully even when offline/unconfigured');

  console.log('All MyMenuOS integration assertions passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
