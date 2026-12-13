/**
 * Single source of truth for roles and what each role may do.
 *
 * The PermissionsGuard checks `@RequirePermissions(...)` against the
 * permissions attached to the user's roles in the database. Both the seed
 * script and PrismaService.syncRbac() write this map, so a fresh database
 * and an old one end up with the same rules.
 */
export const PERMISSIONS = [
  'restaurants.read',
  'restaurants.update',
  'branches.create',
  'branches.read',
  'branches.update',
  'categories.create',
  'categories.read',
  'categories.update',
  'categories.delete',
  'products.create',
  'products.read',
  'products.update',
  'products.delete',
  'tables.read',
  'tables.manage',
  'orders.create',
  'orders.read',
  'orders.update',
  'orders.cancel',
  'payments.create',
  'payments.read',
  'inventory.read',
  'inventory.create',
  'inventory.adjust',
  'suppliers.create',
  'suppliers.read',
  'purchases.create',
  'purchases.read',
  'purchases.receive',
  'users.manage',
  'audit.read',
  'reports.read',
  'dashboard.read',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = ['OWNER', 'ADMIN', 'MANAGER', 'WAITER', 'COOK', 'INVENTORY_MANAGER'] as const;

export type RoleName = (typeof ROLES)[number];

const ALL = [...PERMISSIONS];

export const ROLE_PERMISSIONS: Record<RoleName, readonly Permission[]> = {
  OWNER: ALL,
  ADMIN: ALL,
  MANAGER: ALL.filter((p) => p !== 'users.manage' && p !== 'restaurants.update'),
  WAITER: [
    'restaurants.read',
    'branches.read',
    'categories.read',
    'products.read',
    'tables.read',
    'tables.manage',
    'orders.create',
    'orders.read',
    'orders.update',
    'payments.create',
    'payments.read',
  ],
  COOK: ['restaurants.read', 'branches.read', 'products.read', 'orders.read', 'orders.update'],
  INVENTORY_MANAGER: [
    'restaurants.read',
    'branches.read',
    'categories.read',
    'products.read',
    'inventory.read',
    'inventory.create',
    'inventory.adjust',
    'suppliers.create',
    'suppliers.read',
    'purchases.create',
    'purchases.read',
    'purchases.receive',
  ],
};

export const ROLE_DESCRIPTIONS: Record<RoleName, string> = {
  OWNER: 'Restaurant owner, full access',
  ADMIN: 'Restaurant administrator',
  MANAGER: 'Branch manager',
  WAITER: 'Floor staff: POS, tables and payments',
  COOK: 'Kitchen staff: kitchen display',
  INVENTORY_MANAGER: 'Stock, suppliers and purchases',
};
