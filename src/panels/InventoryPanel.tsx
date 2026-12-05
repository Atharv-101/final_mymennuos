import { AlertTriangle, CheckCircle2, Package, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { formatINR } from '../i18n/translations.ts';
import { apiFetch } from '../lib/api.ts';
import type { MenuItem } from '../types/index.ts';

interface Ingredient {
  id: string;
  name: string;
  sku: string;
  unit: string;
  current_stock: number;
  min_stock: number;
  unit_cost: number;
  supplier_name: string | null;
  expiry_date: string | null;
}

interface RecipeRow {
  id: string;
  menu_item_id: string;
  menu_item_name: string;
  menu_price: number;
  ingredient_id: string;
  ingredient_name: string;
  unit: string;
  unit_cost: number;
  qty_per_serving: number;
}

interface InvLog {
  id: string;
  ingredient_name: string;
  unit: string;
  change_qty: number;
  reason: string;
  notes: string;
  created_at: string;
}

interface Supplier {
  id: string;
  name: string;
  contact_person: string;
  phone: string;
  category: string;
  balance_payable: number;
}

interface PurchaseOrder {
  id: string;
  po_number: string;
  supplier_name: string;
  total_amount: number;
  status: string;
  created_at: string;
}

interface Props {
  branchId: string;
}

export function InventoryPanel({ branchId }: Props) {
  const [tab, setTab] = useState<'stock' | 'recipes' | 'po' | 'logs'>('stock');
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [recipes, setRecipes] = useState<RecipeRow[]>([]);
  const [logs, setLogs] = useState<InvLog[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [toast, setToast] = useState('');

  // Forms
  const [newIng, setNewIng] = useState({ name: '', unit: 'kg', currentStock: '10', minStock: '4', unitCost: '200', expiryDate: '' });
  const [adjTarget, setAdjTarget] = useState<Ingredient | null>(null);
  const [adjQty, setAdjQty] = useState('1');
  const [adjReason, setAdjReason] = useState<'purchase' | 'adjustment' | 'wastage' | 'expiry'>('wastage');
  const [adjNotes, setAdjNotes] = useState('');
  const [recipeForm, setRecipeForm] = useState({ menuItemId: '', ingredientId: '', qtyPerServing: '0.15' });
  const [poForm, setPoForm] = useState({ supplierId: '', ingredientId: '', qty: '10', unitCost: '250' });

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const loadData = useCallback(async () => {
    const [invRes, menuRes] = await Promise.all([
      apiFetch<{
        ingredients: Ingredient[];
        recipes: RecipeRow[];
        logs: InvLog[];
        suppliers: Supplier[];
        purchaseOrders: PurchaseOrder[];
      }>(`/api/inventory?branchId=${encodeURIComponent(branchId)}`),
      apiFetch<{ items: MenuItem[] }>(`/api/menu?branchId=${encodeURIComponent(branchId)}`),
    ]);
    setIngredients(Array.isArray(invRes?.ingredients) ? invRes.ingredients : []);
    setRecipes(Array.isArray(invRes?.recipes) ? invRes.recipes : []);
    setLogs(Array.isArray(invRes?.logs) ? invRes.logs : []);
    setSuppliers(Array.isArray(invRes?.suppliers) ? invRes.suppliers : []);
    setPurchaseOrders(Array.isArray(invRes?.purchaseOrders) ? invRes.purchaseOrders : []);
    setMenuItems(Array.isArray(menuRes?.items) ? menuRes.items : []);
  }, [branchId]);

  useEffect(() => {
    loadData().catch(() => {});
  }, [loadData]);

  const addIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/inventory/ingredients?branchId=${encodeURIComponent(branchId)}`, {
        method: 'POST',
        body: JSON.stringify({
          name: newIng.name,
          unit: newIng.unit,
          currentStock: Number(newIng.currentStock),
          minStock: Number(newIng.minStock),
          unitCost: Number(newIng.unitCost),
          expiryDate: newIng.expiryDate || null,
        }),
      });
      setNewIng({ name: '', unit: 'kg', currentStock: '10', minStock: '4', unitCost: '200', expiryDate: '' });
      showToast('Raw ingredient added to inventory.');
      await loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to add ingredient');
    }
  };

  const submitAdjustment = async () => {
    if (!adjTarget) return;
    try {
      await apiFetch(`/api/inventory/adjust?branchId=${encodeURIComponent(branchId)}`, {
        method: 'POST',
        body: JSON.stringify({
          ingredientId: adjTarget.id,
          changeQty: Number(adjQty),
          reason: adjReason,
          notes: adjNotes,
        }),
      });
      setAdjTarget(null);
      setAdjNotes('');
      showToast('Inventory stock updated.');
      await loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Adjustment failed');
    }
  };

  const saveRecipe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recipeForm.menuItemId || !recipeForm.ingredientId) return;
    await apiFetch(`/api/inventory/recipes?branchId=${encodeURIComponent(branchId)}`, {
      method: 'POST',
      body: JSON.stringify({
        menuItemId: recipeForm.menuItemId,
        ingredientId: recipeForm.ingredientId,
        qtyPerServing: Number(recipeForm.qtyPerServing),
      }),
    });
    showToast('Recipe deduction rule saved.');
    await loadData();
  };

  const createPO = async (e: React.FormEvent) => {
    e.preventDefault();
    const ing = ingredients.find((i) => i.id === poForm.ingredientId);
    if (!poForm.supplierId || !ing) return;
    await apiFetch(`/api/purchase-orders?branchId=${encodeURIComponent(branchId)}`, {
      method: 'POST',
      body: JSON.stringify({
        supplierId: poForm.supplierId,
        items: [{ ingredientId: ing.id, name: ing.name, qty: Number(poForm.qty), unitCost: Number(poForm.unitCost) }],
      }),
    });
    showToast('Purchase order created.');
    await loadData();
  };

  const receivePO = async (id: string) => {
    await apiFetch(`/api/purchase-orders/${id}/receive?branchId=${encodeURIComponent(branchId)}`, { method: 'PATCH' });
    showToast('Purchase order received — stock replenished automatically.');
    await loadData();
  };

  const lowStockCount = ingredients.filter((i) => i.current_stock <= i.min_stock).length;
  const totalValuation = ingredients.reduce((s, i) => s + i.current_stock * i.unit_cost, 0);

  return (
    <div className="space-y-5">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg dark:bg-emerald-600">
          {toast}
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500">Tracked Ingredients</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums">{ingredients.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500">Low-Stock Alerts</div>
          <div className={`mt-1 font-mono text-2xl font-bold tabular-nums ${lowStockCount > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
            {lowStockCount}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500">Stock Valuation</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums">{formatINR(totalValuation)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500">Active Recipe Mappings</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums">{recipes.length}</div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit dark:bg-slate-800">
        {[
          ['stock', 'Raw Stock & Wastage'],
          ['recipes', 'Recipes & Food Cost'],
          ['po', 'Purchase Orders & Suppliers'],
          ['logs', 'Consumption Ledger'],
        ].map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id as typeof tab)}
            className={`rounded-md px-3.5 py-2 text-xs font-medium whitespace-nowrap ${
              tab === id ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'stock' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Ingredient</th>
                    <th className="px-4 py-3 font-semibold text-right">Stock</th>
                    <th className="px-4 py-3 font-semibold text-right">Min Level</th>
                    <th className="px-4 py-3 font-semibold text-right">Unit Cost</th>
                    <th className="px-4 py-3 font-semibold">Expiry</th>
                    <th className="px-4 py-3 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {ingredients.map((ing) => {
                    const low = ing.current_stock <= ing.min_stock;
                    return (
                      <tr key={ing.id}>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                            {low && <AlertTriangle className="h-3.5 w-3.5 text-rose-600 shrink-0" />}
                            {ing.name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {ing.sku} · {ing.supplier_name || 'Local Vendor'}
                          </div>
                        </td>
                        <td className={`px-4 py-3 text-right font-mono tabular-nums font-bold ${low ? 'text-rose-600' : ''}`}>
                          {ing.current_stock.toFixed(2)} {ing.unit}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500">
                          {ing.min_stock} {ing.unit}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(ing.unit_cost)}</td>
                        <td className="px-4 py-3 font-mono text-slate-500">{ing.expiry_date || '—'}</td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => setAdjTarget(ing)}
                            className="rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                          >
                            Adjust / Wastage
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <form onSubmit={addIngredient} className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="flex items-center gap-2 font-display text-sm font-bold">
              <Package className="h-4 w-4" /> Add Raw Material
            </h3>
            <input
              required
              placeholder="Ingredient Name (e.g. Cashew Paste)"
              value={newIng.name}
              onChange={(e) => setNewIng({ ...newIng, name: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                required
                placeholder="Unit (kg/L/pcs)"
                value={newIng.unit}
                onChange={(e) => setNewIng({ ...newIng, unit: e.target.value })}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                required
                type="number"
                step="0.1"
                placeholder="Opening Stock"
                value={newIng.currentStock}
                onChange={(e) => setNewIng({ ...newIng, currentStock: e.target.value })}
                className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                required
                type="number"
                step="0.1"
                placeholder="Low-Stock Alert"
                value={newIng.minStock}
                onChange={(e) => setNewIng({ ...newIng, minStock: e.target.value })}
                className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                required
                type="number"
                placeholder="Unit Cost (₹)"
                value={newIng.unitCost}
                onChange={(e) => setNewIng({ ...newIng, unitCost: e.target.value })}
                className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-500">Expiry Date (Optional)</label>
              <input
                type="date"
                value={newIng.expiryDate}
                onChange={(e) => setNewIng({ ...newIng, expiryDate: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <button type="submit" className="flex w-full min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-slate-900 text-xs font-semibold text-white dark:bg-emerald-600">
              <Plus className="h-3.5 w-3.5" /> Add to Stock
            </button>
          </form>
        </div>
      )}

      {tab === 'recipes' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50">
                <tr>
                  <th className="px-4 py-3 font-semibold">Menu Dish</th>
                  <th className="px-4 py-3 font-semibold">Ingredient</th>
                  <th className="px-4 py-3 font-semibold text-right">Qty / Serving</th>
                  <th className="px-4 py-3 font-semibold text-right">Est. Cost</th>
                  <th className="px-4 py-3 font-semibold text-right">Menu Price</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {recipes.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 font-semibold">{r.menu_item_name}</td>
                    <td className="px-4 py-3">{r.ingredient_name}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {r.qty_per_serving} {r.unit}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {formatINR(r.qty_per_serving * r.unit_cost)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(r.menu_price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form onSubmit={saveRecipe} className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-sm font-bold">Map Recipe Auto-Deduction</h3>
            <p className="text-xs text-slate-500">Every time a dish is ordered, linked ingredients deduct automatically.</p>
            <select
              required
              value={recipeForm.menuItemId}
              onChange={(e) => setRecipeForm({ ...recipeForm, menuItemId: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">Select Menu Dish...</option>
              {menuItems.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <select
              required
              value={recipeForm.ingredientId}
              onChange={(e) => setRecipeForm({ ...recipeForm, ingredientId: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">Select Ingredient...</option>
              {ingredients.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.unit})
                </option>
              ))}
            </select>
            <input
              required
              type="number"
              step="0.01"
              value={recipeForm.qtyPerServing}
              onChange={(e) => setRecipeForm({ ...recipeForm, qtyPerServing: e.target.value })}
              placeholder="Quantity per serving"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
            />
            <button type="submit" className="w-full min-h-[42px] rounded-lg bg-slate-900 text-xs font-semibold text-white dark:bg-emerald-600">
              Save Recipe Rule
            </button>
          </form>
        </div>
      )}

      {tab === 'po' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-8 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
              <div className="border-b border-slate-200 px-4 py-3 font-display text-sm font-bold dark:border-slate-800">
                Purchase Orders
              </div>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50">
                  <tr>
                    <th className="px-4 py-2.5">PO #</th>
                    <th className="px-4 py-2.5">Supplier</th>
                    <th className="px-4 py-2.5 text-right">Amount</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {purchaseOrders.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                        No purchase orders yet. Create one on the right.
                      </td>
                    </tr>
                  ) : (
                    purchaseOrders.map((po) => (
                      <tr key={po.id}>
                        <td className="px-4 py-3 font-mono font-semibold">{po.po_number}</td>
                        <td className="px-4 py-3">{po.supplier_name}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(po.total_amount)}</td>
                        <td className="px-4 py-3 capitalize">{po.status}</td>
                        <td className="px-4 py-3 text-right">
                          {po.status === 'ordered' ? (
                            <button
                              onClick={() => receivePO(po.id)}
                              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                            >
                              <CheckCircle2 className="h-3 w-3" /> Receive Stock
                            </button>
                          ) : (
                            <span className="text-emerald-700 dark:text-emerald-400">Received</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
              <div className="border-b border-slate-200 px-4 py-3 font-display text-sm font-bold dark:border-slate-800">
                Suppliers Directory
              </div>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50">
                  <tr>
                    <th className="px-4 py-2.5">Supplier</th>
                    <th className="px-4 py-2.5">Contact</th>
                    <th className="px-4 py-2.5">Category</th>
                    <th className="px-4 py-2.5 text-right">Payable</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {suppliers.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3 font-semibold">{s.name}</td>
                      <td className="px-4 py-3 text-slate-500">
                        {s.contact_person} · {s.phone}
                      </td>
                      <td className="px-4 py-3">{s.category}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{formatINR(s.balance_payable)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <form onSubmit={createPO} className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900 h-fit">
            <h3 className="font-display text-sm font-bold">Create Purchase Order</h3>
            <select
              required
              value={poForm.supplierId}
              onChange={(e) => setPoForm({ ...poForm, supplierId: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">Select Supplier...</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              required
              value={poForm.ingredientId}
              onChange={(e) => setPoForm({ ...poForm, ingredientId: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">Select Ingredient...</option>
              {ingredients.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.unit})
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input
                required
                type="number"
                value={poForm.qty}
                onChange={(e) => setPoForm({ ...poForm, qty: e.target.value })}
                placeholder="Qty"
                className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                required
                type="number"
                value={poForm.unitCost}
                onChange={(e) => setPoForm({ ...poForm, unitCost: e.target.value })}
                placeholder="Rate (₹)"
                className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <button type="submit" className="w-full min-h-[42px] rounded-lg bg-slate-900 text-xs font-semibold text-white dark:bg-emerald-600">
              Raise Purchase Order
            </button>
          </form>
        </div>
      )}

      {tab === 'logs' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Ingredient</th>
                <th className="px-4 py-3">Reason</th>
                <th className="px-4 py-3 text-right">Delta</th>
                <th className="px-4 py-3">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-2.5 font-mono text-slate-500">
                    {new Date(l.created_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                  </td>
                  <td className="px-4 py-2.5 font-medium">{l.ingredient_name}</td>
                  <td className="px-4 py-2.5 capitalize">{l.reason.replace('_', ' ')}</td>
                  <td
                    className={`px-4 py-2.5 text-right font-mono tabular-nums font-semibold ${
                      l.change_qty >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'
                    }`}
                  >
                    {l.change_qty >= 0 ? '+' : ''}
                    {l.change_qty.toFixed(3)} {l.unit}
                  </td>
                  <td className="px-4 py-2.5 text-slate-500">{l.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Stock Adjustment / Wastage Modal */}
      {adjTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="flex items-center gap-2 font-display text-base font-bold">
              <Trash2 className="h-4 w-4 text-amber-600" /> Adjust Stock · {adjTarget.name}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Current: {adjTarget.current_stock.toFixed(2)} {adjTarget.unit}
            </p>
            <div className="mt-4 space-y-3 text-xs">
              <select
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value as typeof adjReason)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="wastage">Kitchen Wastage (Deduct)</option>
                <option value="expiry">Expired Spoilage (Deduct)</option>
                <option value="purchase">Direct Stock Purchase (Add)</option>
                <option value="adjustment">Manual Audit Adjustment (+/-)</option>
              </select>
              <input
                type="number"
                step="0.1"
                value={adjQty}
                onChange={(e) => setAdjQty(e.target.value)}
                placeholder={`Quantity (${adjTarget.unit})`}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="text"
                value={adjNotes}
                onChange={(e) => setAdjNotes(e.target.value)}
                placeholder="Reason / remarks"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setAdjTarget(null)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
                Cancel
              </button>
              <button onClick={submitAdjustment} className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white dark:bg-emerald-600">
                Save Adjustment
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
