import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { API_URL, storedToken } from '../api/client';

/**
 * Listens to live events for one branch (new or updated orders, low stock).
 * The server only lets an authenticated socket join a branch of its own
 * restaurant, so this cannot be used to watch another tenant.
 */
export function useBranchEvents(
  branchId: string | undefined,
  handlers: { onOrder?: (order: unknown) => void; onLowStock?: (item: unknown) => void },
) {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    if (!branchId) return;
    const socket = io(`${API_URL}/realtime`, {
      auth: { token: storedToken() },
      transports: ['websocket'],
    });
    socket.on('connect', () => socket.emit('join_branch', { branchId }));
    socket.on('order_updated', (order) => ref.current.onOrder?.(order));
    socket.on('low_stock_alert', (item) => ref.current.onLowStock?.(item));
    return () => {
      socket.disconnect();
    };
  }, [branchId]);
}
