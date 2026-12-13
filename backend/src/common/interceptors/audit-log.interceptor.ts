import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { PrismaService } from '../../prisma/prisma.service';

const SECRET_KEYS = /pass(word)?|token|secret|authorization/i;

/** Copies a request body without secrets, so audit rows never store passwords. */
export function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, SECRET_KEYS.test(k) ? '[REDACTED]' : redactSecrets(v)]),
    );
  }
  return value;
}

/** Most specific segment first: /orders/:id/payments is a PAYMENT. */
const ENTITIES: Array<[string, string]> = [
  ['payments', 'PAYMENT'],
  ['movements', 'INVENTORY'],
  ['inventory', 'INVENTORY'],
  ['purchases', 'PURCHASE'],
  ['suppliers', 'SUPPLIER'],
  ['orders', 'ORDER'],
  ['images', 'PRODUCT'],
  ['products', 'PRODUCT'],
  ['categories', 'CATEGORY'],
  ['tables', 'TABLE'],
  ['users', 'USER'],
  ['restaurants', 'RESTAURANT'],
];

export function entityFromPath(path: string): string {
  const segments = path.split('/');
  return ENTITIES.find(([segment]) => segments.includes(segment))?.[1] ?? 'OTHER';
}

@Injectable()
export class AuditLogInterceptor implements NestInterceptor {
  constructor(private prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const req = context.switchToHttp().getRequest();
    const method = req.method;

    // Only log state mutation operations (POST, PATCH, PUT, DELETE)
    if (!['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
      return next.handle();
    }

    const user = req.user;
    const path = req.path || '';

    // Infer entity from path
    // Login and register carry credentials and are not tenant changes.
    if (path.includes('/auth/')) return next.handle();

    const entity = entityFromPath(path);
    const action =
      method === 'DELETE' ? 'DELETE' : /\/(status|receive)$/.test(path) ? 'STATUS_CHANGE' : method === 'POST' ? 'CREATE' : 'UPDATE';

    return next.handle().pipe(
      tap(async (response) => {
        try {
          await this.prisma.auditLog.create({
            data: {
              restaurantId: user?.restaurantId || null,
              userId: user?.userId || null,
              action,
              entity,
              entityId: response?.data?.id || req.params?.id || null,
              newValues: JSON.stringify(redactSecrets(req.body || {})),
              ipAddress: req.ip || req.connection?.remoteAddress,
              userAgent: req.headers?.['user-agent'] || '',
            },
          });
        } catch (e) {
          console.warn('AuditLogInterceptor write skipped:', e);
        }
      }),
    );
  }
}
