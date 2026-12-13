import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermissionsGuard } from './permissions.guard';
import { ROLE_PERMISSIONS } from '../rbac/role-permissions';

function ctx(required: string[] | undefined, permissions: readonly string[]) {
  const reflector = { getAllAndOverride: () => required } as unknown as Reflector;
  const context = {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ user: { permissions } }) }),
  } as any;
  return { guard: new PermissionsGuard(reflector), context };
}

describe('PermissionsGuard', () => {
  it('allows a route with no required permission', () => {
    const { guard, context } = ctx(undefined, []);
    expect(guard.canActivate(context)).toBe(true);
  });

  it('allows a waiter to take orders and payments', () => {
    const { guard, context } = ctx(['orders.create', 'payments.create'], ROLE_PERMISSIONS.WAITER);
    expect(guard.canActivate(context)).toBe(true);
  });

  it('stops a waiter from cancelling orders', () => {
    const { guard, context } = ctx(['orders.cancel'], ROLE_PERMISSIONS.WAITER);
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('stops a cook from taking payments or seeing sales', () => {
    for (const permission of ['payments.create', 'dashboard.read']) {
      const { guard, context } = ctx([permission], ROLE_PERMISSIONS.COOK);
      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    }
  });

  it('only the owner and admin can manage users', () => {
    for (const [role, perms] of Object.entries(ROLE_PERMISSIONS)) {
      expect([role, perms.includes('users.manage')]).toEqual([role, role === 'OWNER' || role === 'ADMIN']);
    }
  });
});
