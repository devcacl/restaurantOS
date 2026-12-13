import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Receipt, Loader2, CreditCard } from 'lucide-react';
import { apiFetch } from '../api/client';
import { formatCOP } from '../lib/format';
import { Order } from '../types';

const OPEN = 'PENDING,CONFIRMED,PREPARING,READY,DELIVERED';
const METHODS = [
  { id: 'CASH', label: 'Efectivo' },
  { id: 'CARD', label: 'Tarjeta' },
  { id: 'TRANSFER', label: 'Transferencia' },
];

const STATUS_LABEL: Record<string, string> = {
  PENDING: 'Nuevo',
  CONFIRMED: 'Por preparar',
  PREPARING: 'En cocina',
  READY: 'Listo',
  DELIVERED: 'Servido',
};

// Prices are floats, so 0.30 - 0.10 is 0.19999999999999998; the API only
// accepts two decimals. Round every balance to cents before using it.
const toCents = (n: number) => Math.round(n * 100) / 100;
const remainingOf = (o: Order) => toCents(o.total - (o.payments ?? []).reduce((sum, p) => sum + p.amount, 0));

/**
 * The open bill of one table. Charging pays each open order's balance; the
 * API completes the orders and frees the table when nothing is left owed.
 */
export const TableBill: React.FC<{
  branchId: string;
  tableId: string;
  refreshKey: number;
  onPaid: () => void;
}> = ({ branchId, tableId, refreshKey, onPaid }) => {
  const [orders, setOrders] = useState<Order[]>([]);
  const [method, setMethod] = useState('CASH');
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState('');

  // The table this component is showing right now. A response for any other
  // table (the waiter switched while it was loading) is thrown away.
  const currentTable = useRef(tableId);
  currentTable.current = tableId;

  // The API filters by table, so the bill is complete however many open
  // orders the rest of the branch has.
  const load = useCallback(async () => {
    const forTable = tableId;
    const res = await apiFetch<{ data: Order[] }>(
      `/branches/${branchId}/orders?tableId=${forTable}&status=${OPEN}&limit=100`,
    );
    if (currentTable.current === forTable) setOrders(res.data);
  }, [branchId, tableId]);

  // Switching tables empties the bill at once, so the previous table's
  // orders can never be charged while the new ones load.
  useEffect(() => {
    setOrders([]);
  }, [tableId]);

  useEffect(() => {
    setError('');
    load().catch((err) => setError(err.message));
  }, [load, refreshKey]);

  if (orders.length === 0) return null;

  const due = toCents(orders.reduce((sum, o) => sum + remainingOf(o), 0));

  const charge = async () => {
    if (!window.confirm(`¿Cobrar ${formatCOP(due)} a esta mesa?`)) return;
    setPaying(true);
    setError('');
    try {
      for (const order of orders) {
        const amount = remainingOf(order);
        if (amount <= 0) continue;
        await apiFetch(`/orders/${order.id}/payments`, {
          method: 'POST',
          body: JSON.stringify({ amount, method }),
        });
      }
      await load();
      onPaid();
    } catch (err: any) {
      setError(err.message);
      await load();
    } finally {
      setPaying(false);
    }
  };

  return (
    <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 space-y-2">
      <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
        <Receipt className="w-3.5 h-3.5" /> Cuenta abierta
      </p>
      {orders.map((o) => (
        <div key={o.id} className="flex items-center justify-between text-[11px] text-slate-300">
          <span>
            {o.items.reduce((n, i) => n + i.quantity, 0)} productos · {STATUS_LABEL[o.status] ?? o.status}
          </span>
          <span className="font-bold">{formatCOP(remainingOf(o))}</span>
        </div>
      ))}
      <div className="flex items-center gap-2 pt-1">
        <select
          value={method}
          onChange={(e) => setMethod(e.target.value)}
          className="bg-slate-900 border border-slate-800 rounded-lg px-2 py-1.5 text-[11px] text-slate-200"
        >
          {METHODS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        <button
          onClick={charge}
          disabled={paying || due <= 0}
          className="flex-1 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-extrabold flex items-center justify-center gap-1.5"
        >
          {paying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CreditCard className="w-3.5 h-3.5" />}
          Cobrar {formatCOP(due)}
        </button>
      </div>
      {error && <p className="text-[10px] text-red-400">{error}</p>}
    </div>
  );
};
