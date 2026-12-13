import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, Loader2, AlertCircle } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';

interface AuditLog {
  id: string;
  action: string;
  entity: string;
  entityId: string | null;
  newValues: string | null;
  createdAt: string;
  user: { firstName: string; lastName: string; email: string } | null;
}

interface Page {
  data: AuditLog[];
  meta: { page: number; totalPages: number; total: number };
}

const ACTION_STYLE: Record<string, string> = {
  CREATE: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30',
  UPDATE: 'bg-blue-500/20 text-blue-400 border-blue-500/30',
  STATUS_CHANGE: 'bg-amber-500/20 text-amber-400 border-amber-500/30',
  DELETE: 'bg-red-500/20 text-red-400 border-red-500/30',
};

/** Short, readable summary of the request body that was logged (secrets are already redacted). */
const summary = (raw: string | null) => {
  if (!raw) return '';
  try {
    const body = JSON.parse(raw);
    return Object.entries(body)
      .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
      .join(' · ')
      .slice(0, 140);
  } catch {
    return '';
  }
};

export const AuditLogsView: React.FC = () => {
  const { user } = useAuth();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [entity, setEntity] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(
    async (nextPage: number) => {
      if (!user?.restaurantId) return;
      setLoading(true);
      try {
        const qs = new URLSearchParams({ page: String(nextPage), limit: '50', ...(entity && { entity }) });
        const res = await apiFetch<Page>(`/restaurants/${user.restaurantId}/audit-logs?${qs}`);
        setLogs((prev) => (nextPage === 1 ? res.data : [...prev, ...res.data]));
        setPage(res.meta.page);
        setTotalPages(res.meta.totalPages);
        setTotal(res.meta.total);
        setError('');
      } catch (err: any) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    },
    [user?.restaurantId, entity],
  );

  useEffect(() => {
    load(1);
  }, [load]);

  return (
    <div className="p-6 space-y-6 bg-slate-950 min-h-[calc(100vh-4rem)]">
      <div className="flex items-end justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-orange-500" /> Auditoría
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Cada cambio queda registrado con quién lo hizo y cuándo. Las contraseñas nunca se guardan. {total} registros.
          </p>
        </div>
        <select
          value={entity}
          onChange={(e) => setEntity(e.target.value)}
          className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-200"
        >
          <option value="">Todas las entidades</option>
          {['ORDER', 'PAYMENT', 'PRODUCT', 'CATEGORY', 'INVENTORY', 'PURCHASE', 'SUPPLIER', 'TABLE', 'USER', 'RESTAURANT'].map(
            (e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ),
          )}
        </select>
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
              <th className="p-4">Fecha</th>
              <th className="p-4">Usuario</th>
              <th className="p-4">Acción</th>
              <th className="p-4">Entidad</th>
              <th className="p-4">Detalle</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {!loading && logs.length === 0 && (
              <tr>
                <td colSpan={5} className="p-4 text-slate-500">Sin registros todavía.</td>
              </tr>
            )}
            {logs.map((log) => (
              <tr key={log.id} className="hover:bg-slate-900/40 transition">
                <td className="p-4 text-slate-400 font-mono text-[11px] whitespace-nowrap">
                  {new Date(log.createdAt).toLocaleString('es-CO')}
                </td>
                <td className="p-4 font-semibold text-white">
                  {log.user ? `${log.user.firstName} ${log.user.lastName}` : 'Sistema'}
                </td>
                <td className="p-4">
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-full font-bold border ${ACTION_STYLE[log.action] ?? 'border-slate-700'}`}
                  >
                    {log.action}
                  </span>
                </td>
                <td className="p-4 font-mono text-[11px]">{log.entity}</td>
                <td className="p-4 text-slate-400 text-[11px]">{summary(log.newValues)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {loading ? (
        <p className="text-xs text-slate-400 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Cargando...
        </p>
      ) : (
        page < totalPages && (
          <button onClick={() => load(page + 1)} className="text-xs font-bold text-orange-400 hover:text-orange-300">
            Cargar más
          </button>
        )
      )}
    </div>
  );
};
