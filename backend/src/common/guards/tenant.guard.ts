import {
  Injectable,
  CanActivate,
  ExecutionContext,
  NotFoundException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../prisma/prisma.service';
import {
  TENANT_SCOPE_KEY,
  TenantResource,
  TenantScopeRule,
} from '../decorators/tenant-scope.decorator';

/** Route and query params that always name a tenant-owned record. */
const IMPLICIT_PARAMS: Record<string, TenantResource> = {
  restaurantId: 'restaurant',
  branchId: 'branch',
  orderId: 'order',
  productId: 'product',
};

/**
 * Multi-tenant isolation. Every id in the URL (and `?branchId=`) must point
 * to a record of the caller's own restaurant. Anything else answers 404,
 * so another tenant cannot even learn that an id exists.
 *
 * This guard runs after JwtAuthGuard and before PermissionsGuard. No role
 * skips it: an OWNER of restaurant A is a stranger to restaurant B.
 */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    private prisma: PrismaService,
    private reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const user = request.user;
    if (!user) throw new UnauthorizedException();
    if (!user.restaurantId) throw new ForbiddenException('User has no restaurant');

    const rules: TenantScopeRule[] = [
      ...(this.reflector.getAllAndOverride<TenantScopeRule[]>(TENANT_SCOPE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? []),
    ];
    const params: Record<string, string> = request.params ?? {};
    for (const [param, resource] of Object.entries(IMPLICIT_PARAMS)) {
      if (params[param]) rules.push({ param, resource });
    }

    const checks = rules
      .map((rule) => ({ id: params[rule.param], resource: rule.resource }))
      .filter((c) => c.id);
    if (typeof request.query?.branchId === 'string') {
      checks.push({ id: request.query.branchId, resource: 'branch' });
    }

    for (const { id, resource } of checks) {
      const owner = await this.ownerOf(resource, id);
      if (owner !== user.restaurantId) {
        throw new NotFoundException('Resource not found');
      }
    }
    return true;
  }

  /** The restaurant that owns a record, or null when it does not exist. */
  async ownerOf(resource: TenantResource, id: string): Promise<string | null> {
    const select = { restaurantId: true } as const;
    switch (resource) {
      case 'restaurant':
        return (await this.prisma.restaurant.findFirst({ where: { id, deletedAt: null }, select: { id: true } }))?.id ?? null;
      case 'branch':
        return (await this.prisma.branch.findUnique({ where: { id }, select }))?.restaurantId ?? null;
      case 'order':
        return (await this.prisma.order.findUnique({ where: { id }, select }))?.restaurantId ?? null;
      case 'product':
        return (await this.prisma.product.findUnique({ where: { id }, select }))?.restaurantId ?? null;
      case 'category':
        return (await this.prisma.category.findUnique({ where: { id }, select }))?.restaurantId ?? null;
      case 'purchase':
        return (await this.prisma.purchase.findUnique({ where: { id }, select }))?.restaurantId ?? null;
      case 'table':
        return (
          (await this.prisma.table.findUnique({ where: { id }, select: { branch: { select } } }))
            ?.branch.restaurantId ?? null
        );
    }
  }
}
