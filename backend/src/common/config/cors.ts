/**
 * Browser origins allowed to call the API and open sockets, from the
 * comma-separated CORS_ORIGINS variable. Defaults to the Vite dev server.
 */
export function allowedOrigins(): string[] {
  const configured = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return configured.length > 0 ? configured : ['http://localhost:5173'];
}
