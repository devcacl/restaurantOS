import { getJwtSecret } from './jwt-secret';

describe('getJwtSecret', () => {
  const env = { ...process.env };
  afterEach(() => (process.env = { ...env }));

  it('refuses to start in production without a strong secret', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.JWT_SECRET;
    expect(() => getJwtSecret()).toThrow();
    process.env.JWT_SECRET = 'short';
    expect(() => getJwtSecret()).toThrow();
  });

  it('uses the configured secret', () => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'x'.repeat(40);
    expect(getJwtSecret()).toBe('x'.repeat(40));
  });
});
