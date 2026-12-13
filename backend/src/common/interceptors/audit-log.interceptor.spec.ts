import { entityFromPath, redactSecrets } from './audit-log.interceptor';

describe('redactSecrets', () => {
  it('hides passwords and tokens at any depth', () => {
    const out = redactSecrets({
      email: 'a@b.co',
      password: 'hunter22',
      nested: { accessToken: 'abc', items: [{ newPassword: 'x', qty: 2 }] },
      Authorization: 'Bearer abc',
    });
    expect(out).toEqual({
      email: 'a@b.co',
      password: '[REDACTED]',
      nested: { accessToken: '[REDACTED]', items: [{ newPassword: '[REDACTED]', qty: 2 }] },
      Authorization: '[REDACTED]',
    });
  });
});

describe('entityFromPath', () => {
  it.each([
    ['/api/v1/orders/abc/payments', 'PAYMENT'],
    ['/api/v1/orders/abc/status', 'ORDER'],
    ['/api/v1/branches/b/inventory/movements', 'INVENTORY'],
    ['/api/v1/tables/t', 'TABLE'],
    ['/api/v1/restaurants/r/categories', 'CATEGORY'],
    ['/api/v1/restaurants/r', 'RESTAURANT'],
  ])('%s -> %s', (path, entity) => {
    expect(entityFromPath(path)).toBe(entity);
  });
});
