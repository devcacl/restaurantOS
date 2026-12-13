import React, { useCallback, useEffect, useState } from 'react';
import { ChefHat, Clock, CheckCircle, ArrowRight, Loader2, AlertCircle } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useBranchEvents } from '../hooks/useBranchEvents';
import { minutesSince } from '../lib/format';
import { Order } from '../types';

type KitchenStatus = 'PENDING' | 'CONFIRMED' | 'PREPARING' | 'READY';
const KITCHEN_STATUSES: KitchenStatus[] = ['PENDING', 'CONFIRMED', 'PREPARING', 'READY'];

/** Each ticket moves one step forward; the API rejects any other jump. */
const NEXT: Record<KitchenStatus, { status: Order['status']; label: string; style: string }> = {
  PENDING: { status: 'CONFIRMED', label: 'Aceptar ticket', style: 'bg-amber-600 hover:bg-amber-700' },
  CONFIRMED: { status: 'PREPARING', label: 'Iniciar preparación', style: 'bg-blue-600 hover:bg-blue-700' },
  PREPARING: { status: 'READY', label: 'Marcar como listo', style: 'bg-emerald-600 hover:bg-emerald-700' },
  READY: { status: 'DELIVERED', label: 'Entregado al mesero', style: 'bg-slate-700 hover:bg-slate-600' },
};

const BADGE: Record<KitchenStatus, { label: string; style: string; border: string }> = {
  PENDING: { label: 'Nuevo', style: 'bg-orange-500/20 text-orange-300 border-orange-500/30', border: 'border-orange-500/40' },
  CONFIRMED: { label: 'Por preparar', style: 'bg-amber-500/20 text-amber-400 border-amber-500/30', border: 'border-amber-500/40' },
  PREPARING: { label: 'En preparación', style: 'bg-blue-500/20 text-blue-400 border-blue-500/30', border: 'border-blue-500/40' },
  READY: { label: 'Listo para servir', style: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30', border: 'border-emerald-500/40' },
};

const isKitchen = (o: Order): o is Order & { status: KitchenStatus } =>
  KITCHEN_STATUSES.includes(o.status as KitchenStatus);

export const KitchenKDSView: React.FC = () => {
  const { user } = useAuth();
  const branchId = user?.branchId;
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [, tick] = useState(0);

  const load = useCallback(async () => {
    if (!branchId) return;
    try {
      const res = await apiFetch<{ data: Order[] }>(
        `/branches/${branchId}/orders?status=${KITCHEN_STATUSES.join(',')}&limit=100`,
      );
      // Oldest ticket first: that is the one the kitchen should cook next.
      setOrders([...res.data].reverse());
      setError('');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [branchId]);

  useEffect(() => {
    load();
    // Fallback in case the socket drops (e.g. the free server was asleep).
    const poll = setInterval(load, 30_000);
    const clock = setInterval(() => tick((n) => n + 1), 60_000);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [load]);

  useBranchEvents(branchId, {
    onOrder: (raw) => {
      const order = raw as Order;
      setOrders((prev) => {
        const rest = prev.filter((o) => o.id !== order.id);
        if (!isKitchen(order)) return rest;
        const existing = prev.find((o) => o.id === order.id);
        // Status events may omit the items; keep the ones we already have.
        const merged = { ...existing, ...order, items: order.items ?? existing?.items ?? [] } as Order;
        return existing ? prev.map((o) => (o.id === order.id ? merged : o)) : [...rest, merged];
      });
    },
  });

  const advance = async (order: Order & { status: KitchenStatus }) => {
    setBusyId(order.id);
    setError('');
    try {
      await apiFetch(`/orders/${order.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: NEXT[order.status].status }),
      });
      await load();
    } catch (err: any) {
      setError(err.message);
      await load();
    } finally {
      setBusyId('');
    }
  };

  const kitchenOrders = orders.filter(isKitchen);
  const count = (s: KitchenStatus) => kitchenOrders.filter((o) => o.status === s).length;

  return (
    <div className="p-6 space-y-6 bg-slate-950 min-h-[calc(100vh-4rem)]">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
            <ChefHat className="w-6 h-6 text-orange-500" /> Pantalla de cocina
          </h2>
          <p className="text-xs text-slate-400 mt-1">Los tickets llegan en vivo desde el POS.</p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          {KITCHEN_STATUSES.map((s) => (
            <span key={s} className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300">
              {BADGE[s].label}: {count(s)}
            </span>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4" /> {error}
        </div>
      )}

      {loading ? (
        <p className="flex items-center gap-2 text-slate-400 text-sm">
          <Loader2 className="w-4 h-4 animate-spin" /> Cargando tickets...
        </p>
      ) : kitchenOrders.length === 0 ? (
        <p className="text-sm text-slate-500">No hay tickets abiertos. Los pedidos nuevos aparecerán aquí.</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {kitchenOrders.map((order) => {
            const next = NEXT[order.status];
            const minutes = minutesSince(order.createdAt);
            return (
              <div
                key={order.id}
                className={`glass-panel rounded-2xl border flex flex-col justify-between overflow-hidden shadow-xl ${BADGE[order.status].border}`}
              >
                <div>
                  <div className="p-4 border-b border-slate-800/80 flex items-center justify-between bg-slate-900/50">
                    <div>
                      <h3 className="font-extrabold text-lg text-white">
                        {order.table ? `Mesa #${order.table.number}` : 'Para llevar'}
                      </h3>
                      <p className="text-[11px] font-mono text-slate-400 mt-0.5">#{order.id.slice(0, 8)}</p>
                    </div>
                    <div className="text-right">
                      <span className={`text-xs px-2.5 py-0.5 rounded-full font-bold border ${BADGE[order.status].style}`}>
                        {BADGE[order.status].label}
                      </span>
                      <p
                        className={`text-[11px] mt-1 flex items-center gap-1 justify-end font-medium ${
                          minutes >= 20 ? 'text-red-400' : 'text-slate-400'
                        }`}
                      >
                        <Clock className="w-3 h-3" /> {minutes} min
                      </p>
                    </div>
                  </div>

                  <div className="p-4 space-y-3">
                    {order.items.map((item, idx) => (
                      <div key={item.id ?? idx} className="text-xs border-b border-slate-800/40 pb-2">
                        <p className="font-bold text-slate-100 text-sm">
                          <span className="text-orange-400 font-extrabold mr-1.5">{item.quantity}x</span>
                          {item.productName}
                        </p>
                        {item.notes && (
                          <p className="text-[11px] text-amber-300 font-medium bg-amber-500/10 px-2 py-0.5 rounded mt-1">
                            {item.notes}
                          </p>
                        )}
                      </div>
                    ))}
                    {order.notes && (
                      <div className="bg-slate-950 p-2.5 rounded-xl border border-slate-800 text-xs text-slate-300">
                        <span className="font-bold text-orange-400">Nota:</span> {order.notes}
                      </div>
                    )}
                  </div>
                </div>

                <div className="p-4 border-t border-slate-800/80 bg-slate-900/40">
                  <button
                    onClick={() => advance(order)}
                    disabled={busyId === order.id}
                    className={`w-full py-2.5 rounded-xl text-white font-bold text-xs flex items-center justify-center gap-2 transition disabled:opacity-50 ${next.style}`}
                  >
                    {busyId === order.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : order.status === 'PREPARING' ? (
                      <CheckCircle className="w-4 h-4" />
                    ) : null}
                    {next.label}
                    {order.status !== 'PREPARING' && <ArrowRight className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
