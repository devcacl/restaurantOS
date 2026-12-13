/**
 * Demo data for RestaurantOS.
 *
 * Safe to run any number of times, also against the live database: it only
 * deletes and recreates the demo restaurant (fixed id) and the three demo
 * accounts. Restaurants created through /auth/register are never touched.
 * The nightly GitHub Action runs it to undo whatever visitors changed.
 */
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import {
  PERMISSIONS,
  ROLES,
  ROLE_DESCRIPTIONS,
  ROLE_PERMISSIONS,
  RoleName,
} from '../src/common/rbac/role-permissions';

const prisma = new PrismaClient();

export const DEMO_RESTAURANT_ID = '00000000-0000-4000-8000-000000000001';
export const DEMO_USERS: { email: string; password: string; firstName: string; lastName: string; role: RoleName }[] = [
  { email: 'admin@restaurantos.com', password: 'admin123', firstName: 'Carlos', lastName: 'León', role: 'OWNER' },
  { email: 'waiter@restaurantos.com', password: 'waiter123', firstName: 'Laura', lastName: 'Gómez', role: 'WAITER' },
  { email: 'cook@restaurantos.com', password: 'cook123', firstName: 'Andrés', lastName: 'Ruiz', role: 'COOK' },
];

const MENU = [
  {
    category: 'Hamburguesas',
    items: [
      { sku: 'HB-001', name: 'Hamburguesa Clásica', price: 24000 },
      { sku: 'HB-002', name: 'Hamburguesa Doble Queso', price: 31000 },
      { sku: 'HB-003', name: 'Hamburguesa BBQ', price: 29000 },
    ],
  },
  {
    category: 'Bebidas',
    items: [
      { sku: 'BB-001', name: 'Limonada de Coco', price: 9000 },
      { sku: 'BB-002', name: 'Jugo de Lulo', price: 7500 },
      { sku: 'BB-003', name: 'Gaseosa', price: 5000 },
    ],
  },
  {
    category: 'Postres',
    items: [
      { sku: 'PS-001', name: 'Brownie con Helado', price: 12000 },
      { sku: 'PS-002', name: 'Cheesecake de Maracuyá', price: 13500 },
    ],
  },
];

async function syncRbac(): Promise<Map<string, string>> {
  await prisma.role.createMany({
    data: ROLES.map((name) => ({ name, description: ROLE_DESCRIPTIONS[name] })),
    skipDuplicates: true,
  });
  await prisma.permission.createMany({
    data: PERMISSIONS.map((name) => ({ name, description: `Permission for ${name}` })),
    skipDuplicates: true,
  });
  const roles = await prisma.role.findMany();
  const perms = new Map((await prisma.permission.findMany()).map((p) => [p.name, p.id]));
  await prisma.rolePermission.createMany({
    data: roles.flatMap((r) =>
      (ROLE_PERMISSIONS[r.name as RoleName] ?? []).map((name) => ({
        roleId: r.id,
        permissionId: perms.get(name)!,
      })),
    ),
    skipDuplicates: true,
  });
  return new Map(roles.map((r) => [r.name, r.id]));
}

/**
 * Removes the demo tenant. Order items, purchase items and products use
 * ON DELETE RESTRICT, so they go first instead of relying on the cascade.
 */
async function wipeDemo() {
  const restaurantId = DEMO_RESTAURANT_ID;
  await prisma.$transaction([
    prisma.order.deleteMany({ where: { restaurantId } }),
    prisma.purchase.deleteMany({ where: { restaurantId } }),
    prisma.product.deleteMany({ where: { restaurantId } }),
    prisma.auditLog.deleteMany({ where: { restaurantId } }),
    prisma.user.deleteMany({ where: { email: { in: DEMO_USERS.map((u) => u.email) } } }),
    prisma.restaurant.deleteMany({ where: { id: restaurantId } }),
  ]);
}

async function main() {
  const roleIds = await syncRbac();
  await wipeDemo();

  const restaurant = await prisma.restaurant.create({
    data: {
      id: DEMO_RESTAURANT_ID,
      name: 'Parrilla La Sabana',
      description: 'Demo restaurant for RestaurantOS',
      phone: '+576010000000',
    },
  });
  const branch = await prisma.branch.create({
    data: {
      restaurantId: restaurant.id,
      name: 'Sede Principal',
      address: 'Calle 100 #15-20, Bogotá',
      openingTime: '11:00',
      closingTime: '22:00',
    },
  });

  const userIds: Partial<Record<RoleName, string>> = {};
  for (const u of DEMO_USERS) {
    const user = await prisma.user.create({
      data: {
        email: u.email,
        password: await bcrypt.hash(u.password, 10),
        firstName: u.firstName,
        lastName: u.lastName,
        userRoles: { create: { roleId: roleIds.get(u.role)!, restaurantId: restaurant.id } },
        branchUsers: { create: { branchId: branch.id } },
      },
    });
    userIds[u.role] = user.id;
  }

  const products: { id: string; name: string; price: number }[] = [];
  for (const group of MENU) {
    const category = await prisma.category.create({
      data: { restaurantId: restaurant.id, name: group.category },
    });
    for (const item of group.items) {
      const product = await prisma.product.create({
        data: { ...item, restaurantId: restaurant.id, categoryId: category.id, minimumStock: 10 },
      });
      products.push(product);
      await prisma.inventory.create({
        data: {
          branchId: branch.id,
          productId: product.id,
          // Every fourth product starts low so the low-stock alert has something to show.
          quantity: products.length % 4 === 0 ? 6 : 40,
          minimumStock: 10,
        },
      });
    }
  }

  const tables = [];
  for (let n = 1; n <= 8; n++) {
    tables.push(
      await prisma.table.create({ data: { branchId: branch.id, number: n, capacity: n <= 4 ? 4 : 6 } }),
    );
  }

  await prisma.supplier.create({
    data: { restaurantId: restaurant.id, name: 'Distribuidora del Centro', phone: '+576015550000' },
  });

  // A week of paid orders so the dashboard chart has data.
  for (let day = 6; day >= 0; day--) {
    for (let i = 0; i < 3 + (day % 3); i++) {
      const picks = [products[(day + i) % products.length], products[(day * 2 + i + 3) % products.length]];
      const qty = 1 + (i % 2);
      const items = picks.map((p) => ({
        productId: p.id,
        productName: p.name,
        unitPrice: p.price,
        quantity: qty,
        subtotal: p.price * qty,
      }));
      const total = items.reduce((s, it) => s + it.subtotal, 0);
      const createdAt = new Date(Date.now() - day * 86_400_000 - (i + 1) * 3_600_000);
      await prisma.order.create({
        data: {
          restaurantId: restaurant.id,
          branchId: branch.id,
          waiterId: userIds.WAITER,
          status: 'COMPLETED',
          subtotal: total,
          total,
          createdAt,
          completedAt: createdAt,
          items: { create: items },
          payments: { create: { amount: total, method: i % 2 ? 'CARD' : 'CASH', paidAt: createdAt } },
        },
      });
    }
  }

  // One open order on table 3 so the kitchen screen is not empty.
  const open = products.slice(0, 2);
  const openTotal = open.reduce((s, p) => s + p.price, 0);
  await prisma.order.create({
    data: {
      restaurantId: restaurant.id,
      branchId: branch.id,
      tableId: tables[2].id,
      waiterId: userIds.WAITER,
      status: 'CONFIRMED',
      subtotal: openTotal,
      total: openTotal,
      items: {
        create: open.map((p) => ({
          productId: p.id,
          productName: p.name,
          unitPrice: p.price,
          quantity: 1,
          subtotal: p.price,
        })),
      },
    },
  });
  await prisma.table.update({ where: { id: tables[2].id }, data: { status: 'OCCUPIED' } });

  console.log(`Demo restaurant ready: ${restaurant.name}`);
  for (const u of DEMO_USERS) console.log(`  ${u.role.padEnd(6)} ${u.email} / ${u.password}`);
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
