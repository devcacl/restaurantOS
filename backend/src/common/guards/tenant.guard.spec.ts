import { ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TenantGuard } from './tenant.guard';

const MINE = 'rest-a';
const THEIRS = 'rest-b';

function ctx(user: any, params: Record<string, string> = {}, query: Record<string, string> = {}) {
  return {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => ({ user, params, query }) }),
  } as any;
}

describe('TenantGuard', () => {
  // Each record id is owned by the restaurant in its name.
  const owner = (id: string) => (id.startsWith('mine') ? MINE : id.startsWith('theirs') ? THEIRS : null);
  const prisma: any = {
    restaurant: { findFirst: jest.fn(({ where }) => (owner(where.id) ? { id: owner(where.id) } : null)) },
    branch: { findUnique: jest.fn(({ where }) => (owner(where.id) ? { restaurantId: owner(where.id) } : null)) },
    order: { findUnique: jest.fn(({ where }) => (owner(where.id) ? { restaurantId: owner(where.id) } : null)) },
  };
  const guard = new TenantGuard(prisma, new Reflector());
  const user = { userId: 'u1', restaurantId: MINE, roles: ['OWNER'], permissions: [] };

  it('lets a user reach their own branch', async () => {
    await expect(guard.canActivate(ctx(user, { branchId: 'mine-branch' }))).resolves.toBe(true);
  });

  it("answers 404 for another restaurant's branch, even for an OWNER", async () => {
    await expect(guard.canActivate(ctx(user, { branchId: 'theirs-branch' }))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('answers 404 for an id that does not exist', async () => {
    await expect(guard.canActivate(ctx(user, { orderId: 'ghost' }))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('checks ?branchId= in the query string too', async () => {
    await expect(
      guard.canActivate(ctx(user, { restaurantId: 'mine-r' }, { branchId: 'theirs-branch' })),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects a user without a restaurant', async () => {
    await expect(guard.canActivate(ctx({ ...user, restaurantId: null }))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects an anonymous request', async () => {
    await expect(guard.canActivate(ctx(undefined))).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
