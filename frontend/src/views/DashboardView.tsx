import React, { useEffect, useState } from 'react';
import { BarChart3, ShoppingBag, Utensils, AlertTriangle, DollarSign, Loader2, AlertCircle } from 'lucide-react';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { DashboardMetrics } from '../types';
import { formatCOP } from '../lib/format';

const Kpi: React.FC<{ label: string; value: string; hint: string; icon: React.ReactNode; tone: string }> = ({
  label,
  value,
  hint,
  icon,
  tone,
}) => (
  <div className="glass-panel p-5 rounded-2xl border border-slate-800 flex items-center justify-between">
    <div>
      <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">{label}</p>
      <h3 className="text-2xl font-extrabold text-white mt-1">{value}</h3>
      <span className="text-[10px] text-slate-400 mt-1 block">{hint}</span>
    </div>
    <div className={`w-12 h-12 rounded-xl border flex items-center justify-center ${tone}`}>{icon}</div>
  </div>
);

export const DashboardView: React.FC = () => {
  const { user } = useAuth();
  const [data, setData] = useState<DashboardMetrics | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user?.restaurantId) return;
    apiFetch<{ data: DashboardMetrics }>(`/restaurants/${user.restaurantId}/dashboard`)
      .then((res) => setData(res.data))
      .catch((err) => setError(err.message));
  }, [user?.restaurantId]);

  if (error) {
    return (
      <div className="p-6">
        <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4" /> {error}
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="p-6 flex items-center gap-2 text-slate-400 text-sm">
        <Loader2 className="w-4 h-4 animate-spin" /> Cargando métricas...
      </div>
    );
  }

  const completedPct = data.orders > 0 ? Math.round((data.completedOrders / data.orders) * 100) : 0;
  const chart = data.timeline.map((d) => ({
    date: new Date(`${d.date}T12:00:00`).toLocaleDateString('es-CO', { day: '2-digit', month: 'short' }),
    sales: d.revenue,
  }));

  return (
    <div className="p-6 space-y-6 bg-slate-950 min-h-[calc(100vh-4rem)]">
      <div>
        <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
          <BarChart3 className="w-6 h-6 text-orange-500" /> Dashboard de ventas
        </h2>
        <p className="text-xs text-slate-400 mt-1">Datos reales del restaurante, calculados en la base de datos.</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Kpi
          label="Ventas totales"
          value={formatCOP(data.sales)}
          hint={`${data.completedOrders} pedidos pagados`}
          icon={<DollarSign className="w-6 h-6" />}
          tone="bg-orange-500/20 text-orange-400 border-orange-500/30"
        />
        <Kpi
          label="Pedidos"
          value={String(data.orders)}
          hint={`${completedPct}% completados, ${data.cancelledOrders} cancelados`}
          icon={<ShoppingBag className="w-6 h-6" />}
          tone="bg-blue-500/20 text-blue-400 border-blue-500/30"
        />
        <Kpi
          label="Ticket promedio"
          value={formatCOP(data.averageOrderValue)}
          hint={`${data.activeTables} mesas ocupadas ahora`}
          icon={<Utensils className="w-6 h-6" />}
          tone="bg-emerald-500/20 text-emerald-400 border-emerald-500/30"
        />
        <Kpi
          label="Stock bajo"
          value={`${data.lowStockProducts} de ${data.totalProducts}`}
          hint="Productos en o bajo el mínimo"
          icon={<AlertTriangle className="w-6 h-6" />}
          tone="bg-amber-500/20 text-amber-400 border-amber-500/30"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 glass-panel p-5 rounded-2xl border border-slate-800">
          <h3 className="font-bold text-sm text-white mb-4">Ventas por día, últimos 30 días</h3>
          <div className="h-64">
            {chart.length === 0 ? (
              <p className="text-xs text-slate-500">Aún no hay ventas completadas.</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chart}>
                  <defs>
                    <linearGradient id="salesGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#f97316" stopOpacity={0.4} />
                      <stop offset="95%" stopColor="#f97316" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="date" stroke="#64748b" fontSize={12} />
                  <YAxis stroke="#64748b" fontSize={12} tickFormatter={(v) => `$${Math.round(v / 1000)}k`} />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '12px', fontSize: '12px' }}
                    formatter={(value: number) => [formatCOP(value), 'Ventas']}
                  />
                  <Area type="monotone" dataKey="sales" stroke="#f97316" strokeWidth={3} fill="url(#salesGrad)" />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="glass-panel p-5 rounded-2xl border border-slate-800">
          <h3 className="font-bold text-sm text-white mb-4">Más vendidos (30 días)</h3>
          <div className="space-y-3">
            {data.topProducts.length === 0 && <p className="text-xs text-slate-500">Sin ventas todavía.</p>}
            {data.topProducts.map((item) => (
              <div
                key={item.productId}
                className="flex items-center justify-between p-2.5 rounded-xl bg-slate-900/60 border border-slate-800 text-xs"
              >
                <div>
                  <p className="font-semibold text-slate-200">{item.name}</p>
                  <p className="text-[10px] text-slate-400">{item.quantity} unidades</p>
                </div>
                <span className="font-extrabold text-orange-400">{formatCOP(item.revenue)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
