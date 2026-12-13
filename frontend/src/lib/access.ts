/**
 * Which screens each role sees. It mirrors the API permissions so a cook is
 * not shown a dashboard that would only answer 403. The API still enforces
 * every rule; this only keeps the menu honest.
 */
export const TAB_ROLES: Record<string, string[]> = {
  pos: ['OWNER', 'ADMIN', 'MANAGER', 'WAITER'],
  kds: ['OWNER', 'ADMIN', 'MANAGER', 'COOK'],
  menu: ['OWNER', 'ADMIN', 'MANAGER'],
  inventory: ['OWNER', 'ADMIN', 'MANAGER', 'INVENTORY_MANAGER'],
  purchases: ['OWNER', 'ADMIN', 'MANAGER', 'INVENTORY_MANAGER'],
  dashboard: ['OWNER', 'ADMIN', 'MANAGER'],
  audit: ['OWNER', 'ADMIN', 'MANAGER'],
  staff: ['OWNER', 'ADMIN'],
};

export const canSee = (tab: string, role?: string) => !!role && (TAB_ROLES[tab] ?? []).includes(role);

export const firstTabFor = (role?: string) =>
  Object.keys(TAB_ROLES).find((tab) => canSee(tab, role)) ?? 'pos';
