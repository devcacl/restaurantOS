import React, { useCallback, useEffect, useState } from 'react';
import { Truck, Plus, CheckCircle, Clock, Loader2, AlertCircle, X, Trash2 } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { formatCOP } from '../lib/format';
import { Product } from '../types';

interface Supplier {
  id: string;
  name: string;
}

interface Purchase {
  id: string;
  status: 'DRAFT' | 'ORDERED' | 'RECEIVED' | 'CANCELLED';
  total: number;
  createdAt: string;
  supplier: Supplier;
  items: Array<{ id: string; quantity: number; product: { name: string } }>;
}

interface Line {
  productId: string;
  quantity: number;
  unitCost: number;
}

const emptyLine = (): Line => ({ productId: '', quantity: 1, unitCost: 0 });

export const PurchasesView: React.FC = () => {
  const { user } = useAuth();
  const branchId = user?.branchId;
  const restaurantId = user?.restaurantId;

  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');

  const [showForm, setShowForm] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [newSupplier, setNewSupplier] = useState('');
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!branchId || !restaurantId) return;
    try {
      const [p, s, prod] = await Promise.all([
        apiFetch<{ data: Purchase[] }>(`/branches/${branchId}/purchases`),
        apiFetch<{ data: Supplier[] }>(`/restaurants/${restaurantId}/suppliers`),
        apiFetch<{ data: Product[] }>(`/restaurants/${restaurantId}/products`),
      ]);
      setPurchases(p.data);
      setSuppliers(s.data);
      setProducts(prod.data);
      setError('');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [branchId, restaurantId]);

  useEffect(() => {
    load();
  }, [load]);

  const receive = async (id: string) => {
    setBusyId(id);
    try {
      await apiFetch(`/purchases/${id}/receive`, { method: 'POST' });
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyId('');
    }
  };

  const setLine = (idx: number, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  const total = lines.reduce((sum, l) => sum + l.quantity * l.unitCost, 0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      let sid = supplierId;
      if (!sid && newSupplier.trim()) {
        const created = await apiFetch<{ data?: Supplier } & Supplier>(`/restaurants/${restaurantId}/suppliers`, {
          method: 'POST',
          body: JSON.stringify({ name: newSupplier.trim() }),
        });
        sid = created.data?.id ?? created.id;
      }
      await apiFetch(`/branches/${branchId}/purchases`, {
        method: 'POST',
        body: JSON.stringify({ supplierId: sid, items: lines.filter((l) => l.productId) }),
      });
      setShowForm(false);
      setSupplierId('');
      setNewSupplier('');
      setLines([emptyLine()]);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const canSubmit = (supplierId || newSupplier.trim()) && lines.some((l) => l.productId && l.quantity > 0);

  return (
    <div className="p-6 space-y-6 bg-slate-950 min-h-[calc(100vh-4rem)]">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
            <Truck className="w-6 h-6 text-orange-500" /> Compras y proveedores
          </h2>
          <p className="text-xs text-slate-400 mt-1">Al recibir una orden, su mercancía entra al inventario de la sede.</p>
        </div>
        <button
          onClick={() => setShowForm(true)}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold text-xs transition"
        >
          <Plus className="w-4 h-4" /> Nueva orden de compra
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4" /> {error}
        </div>
      )}

      <div className="glass-panel rounded-2xl overflow-hidden border border-slate-800">
        <table className="w-full text-left text-xs text-slate-300">
          <thead className="bg-slate-900/80 text-slate-400 font-bold uppercase tracking-wider text-[10px] border-b border-slate-800">
            <tr>
              <th className="p-4">Proveedor</th>
              <th className="p-4">Productos</th>
              <th className="p-4">Total</th>
              <th className="p-4">Fecha</th>
              <th className="p-4">Estado</th>
              <th className="p-4 text-right">Acción</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {loading && (
              <tr>
                <td colSpan={6} className="p-4 text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Cargando...
                </td>
              </tr>
            )}
            {!loading && purchases.length === 0 && (
              <tr>
                <td colSpan={6} className="p-4 text-slate-500">Aún no hay órdenes de compra.</td>
              </tr>
            )}
            {purchases.map((po) => (
              <tr key={po.id} className="hover:bg-slate-900/40 transition">
                <td className="p-4 font-semibold text-white">{po.supplier.name}</td>
                <td className="p-4 text-slate-400">
                  {po.items.map((i) => `${i.quantity}× ${i.product.name}`).join(', ')}
                </td>
                <td className="p-4 font-bold text-orange-400">{formatCOP(po.total)}</td>
                <td className="p-4 text-slate-400">{new Date(po.createdAt).toLocaleDateString('es-CO')}</td>
                <td className="p-4">
                  {po.status === 'RECEIVED' ? (
                    <span className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px] px-2 py-0.5 rounded-full font-bold inline-flex items-center gap-1">
                      <CheckCircle className="w-3 h-3" /> Recibida
                    </span>
                  ) : (
                    <span className="bg-amber-500/20 text-amber-400 border border-amber-500/30 text-[10px] px-2 py-0.5 rounded-full font-bold inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" /> Pendiente
                    </span>
                  )}
                </td>
                <td className="p-4 text-right">
                  {po.status !== 'RECEIVED' && po.status !== 'CANCELLED' && (
                    <button
                      onClick={() => receive(po.id)}
                      disabled={busyId === po.id}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs"
                    >
                      {busyId === po.id ? 'Recibiendo...' : 'Recibir mercancía'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showForm && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form
            onSubmit={submit}
            className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-sm text-white">Nueva orden de compra</h3>
              <button type="button" onClick={() => setShowForm(false)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-[10px] font-bold text-slate-400 uppercase">Proveedor</label>
              <select
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200"
              >
                <option value="">Nuevo proveedor...</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              {!supplierId && (
                <input
                  value={newSupplier}
                  onChange={(e) => setNewSupplier(e.target.value)}
                  placeholder="Nombre del proveedor nuevo"
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200"
                />
              )}
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-bold text-slate-400 uppercase">Productos</label>
              {lines.map((line, idx) => (
                <div key={idx} className="flex gap-2 items-center">
                  <select
                    value={line.productId}
                    onChange={(e) => setLine(idx, { productId: e.target.value })}
                    className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-2 py-2 text-xs text-slate-200"
                  >
                    <option value="">Producto...</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    value={line.quantity}
                    onChange={(e) => setLine(idx, { quantity: Number(e.target.value) })}
                    className="w-16 bg-slate-950 border border-slate-800 rounded-lg px-2 py-2 text-xs text-slate-200"
                    title="Cantidad"
                  />
                  <input
                    type="number"
                    min={0}
                    value={line.unitCost}
                    onChange={(e) => setLine(idx, { unitCost: Number(e.target.value) })}
                    className="w-24 bg-slate-950 border border-slate-800 rounded-lg px-2 py-2 text-xs text-slate-200"
                    title="Costo unitario"
                  />
                  <button
                    type="button"
                    onClick={() => setLines((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))}
                    className="text-slate-500 hover:text-red-400"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, emptyLine()])}
                className="text-xs font-bold text-orange-400 hover:text-orange-300"
              >
                + Agregar producto
              </button>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-800">
              <span className="text-xs text-slate-400">
                Total: <span className="font-extrabold text-orange-400">{formatCOP(total)}</span>
              </span>
              <button
                type="submit"
                disabled={!canSubmit || saving}
                className="px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white font-bold text-xs"
              >
                {saving ? 'Guardando...' : 'Crear orden'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
