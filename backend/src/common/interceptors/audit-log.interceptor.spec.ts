import { redactSecrets } from './audit-log.interceptor';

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
