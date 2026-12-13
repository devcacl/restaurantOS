import { SetMetadata } from '@nestjs/common';

export type TenantResource =
  | 'restaurant'
  | 'branch'
  | 'order'
  | 'product'
  | 'category'
  | 'table'
  | 'purchase';

export interface TenantScopeRule {
  /** Route param that holds the id, e.g. 'id'. */
  param: string;
  resource: TenantResource;
}

export const TENANT_SCOPE_KEY = 'tenantScope';

/**
 * Tells TenantGuard which kind of record a generic `:id` param points to,
 * e.g. `@TenantScope('order')` on `PATCH /orders/:id/status`.
 * Params named restaurantId, branchId, orderId and productId are checked
 * automatically and do not need this decorator.
 */
export const TenantScope = (resource: TenantResource, param = 'id') =>
  SetMetadata(TENANT_SCOPE_KEY, [{ param, resource }] satisfies TenantScopeRule[]);
