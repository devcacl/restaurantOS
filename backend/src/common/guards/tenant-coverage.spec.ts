/**
 * Safety net for the most important rule in the API: no route may read or
 * write another restaurant's data. It walks every controller and fails if a
 * route is missing the tenant guard chain, or takes an id in the URL that
 * TenantGuard does not know how to check.
 *
 * If you add a route and this test fails, add @TenantScope('<resource>')
 * or, if the service scopes the id itself, list it in SCOPED_IN_SERVICE
 * with the reason.
 */
import 'reflect-metadata';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { TenantGuard } from './tenant.guard';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PermissionsGuard } from './permissions.guard';
import { TENANT_SCOPE_KEY, TenantScopeRule } from '../decorators/tenant-scope.decorator';

const IMPLICIT = ['restaurantId', 'branchId', 'orderId', 'productId'];

/** Routes that are public or only touch the caller's own account. */
const NOT_TENANT_ROUTES = ['', 'health', 'auth/', 'notifications'];

/** Ids that the service itself filters by the caller's restaurant or user. */
const SCOPED_IN_SERVICE: Record<string, string> = {
  'users/:id': 'UsersService filters every query by restaurantId',
  'notifications/:id/read': 'AuditService updates only where userId is the caller',
  'products/:productId/images/:imageId': 'image deleted only with its productId, which the guard checks',
};

function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return controllerFiles(full);
    return /\.(controller|module)\.ts$/.test(name) ? [full] : [];
  });
}

interface Route {
  path: string;
  handler: Function;
  controller: Function;
}

function allRoutes(): Route[] {
  const routes: Route[] = [];
  for (const file of controllerFiles(join(__dirname, '../../modules'))) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    for (const exported of Object.values(require(file))) {
      if (typeof exported !== 'function' || !Reflect.hasMetadata(PATH_METADATA, exported)) continue;
      if (!Reflect.hasMetadata('__controller__', exported)) continue;
      const base = String(Reflect.getMetadata(PATH_METADATA, exported) ?? '').replace(/^\/|\/$/g, '');
      for (const key of Object.getOwnPropertyNames(exported.prototype)) {
        const handler = exported.prototype[key];
        if (key === 'constructor' || Reflect.getMetadata(METHOD_METADATA, handler) === undefined) continue;
        const sub = String(Reflect.getMetadata(PATH_METADATA, handler) ?? '').replace(/^\/|\/$/g, '');
        routes.push({ path: [base, sub].filter(Boolean).join('/'), handler, controller: exported });
      }
    }
  }
  return routes;
}

const guardsOf = (r: Route): Function[] => [
  ...(Reflect.getMetadata(GUARDS_METADATA, r.controller) ?? []),
  ...(Reflect.getMetadata(GUARDS_METADATA, r.handler) ?? []),
];

describe('tenant isolation coverage', () => {
  const routes = allRoutes();
  const tenantRoutes = routes.filter(
    (r) => !NOT_TENANT_ROUTES.some((p) => (p.endsWith('/') ? r.path.startsWith(p) : r.path === p || r.path.startsWith(`${p}/`))),
  );

  it('finds the controllers', () => {
    expect(routes.length).toBeGreaterThan(40);
  });

  it.each(tenantRoutes.map((r) => [r.path, r]))('%s runs JWT -> Tenant -> Permissions', (_path, r) => {
    expect(guardsOf(r as Route)).toEqual(expect.arrayContaining([JwtAuthGuard, TenantGuard, PermissionsGuard]));
  });

  it.each(routes.map((r) => [r.path, r]))('%s checks every id in its URL', (path, r) => {
    const route = r as Route;
    const scoped = (Reflect.getMetadata(TENANT_SCOPE_KEY, route.handler) ?? []) as TenantScopeRule[];
    const params = [...String(path).matchAll(/:(\w+)/g)].map((m) => m[1]);
    const unchecked = params.filter(
      (p) => !IMPLICIT.includes(p) && !scoped.some((s) => s.param === p),
    );
    if (unchecked.length) expect(SCOPED_IN_SERVICE[path as string]).toBeDefined();
  });
});
