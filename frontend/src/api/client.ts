/** API origin, e.g. https://restaurantos-api.onrender.com. Empty in dev: Vite proxies /api. */
export const API_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
export const API_BASE = `${API_URL}/api/v1`;

export const SESSION_KEY = 'restaurantos_user';

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export function storedToken(): string {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) ?? '{}').accessToken ?? '';
  } catch {
    return '';
  }
}

export async function apiFetch<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const token = storedToken();
  const res = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  if (res.status === 401 && token) {
    // Expired or revoked session: drop it and show the login screen.
    localStorage.removeItem(SESSION_KEY);
    window.location.reload();
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({ message: res.statusText }));
    const message = Array.isArray(body.message) ? body.message.join(', ') : body.message;
    throw new ApiError(message || 'API request failed', res.status);
  }

  return res.status === 204 ? (undefined as T) : res.json();
}
