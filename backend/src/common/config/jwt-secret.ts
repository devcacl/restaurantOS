const DEV_FALLBACK = 'dev-only-insecure-secret';

/**
 * JWT signing secret. Anyone who knows it can mint a token for any user,
 * so production refuses to start without a real one (32+ characters).
 * Development and tests fall back to a fixed value so `npm run start:dev`
 * still works out of the box.
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (process.env.NODE_ENV === 'production') {
    if (!secret || secret.length < 32) {
      throw new Error('JWT_SECRET must be set to at least 32 characters in production');
    }
    return secret;
  }
  return secret || DEV_FALLBACK;
}
