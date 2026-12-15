import { createNeonAuth } from '@neon/auth/next/server';

const DEFAULT_FALLBACK_URL = 'https://auth.placeholder.neon.tech/neondb/auth';
const DEFAULT_FALLBACK_SECRET = 'ipcraze_build_placeholder_cookie_secret_32chars';

export function isNeonAuthConfigured(): boolean {
  return Boolean(
    process.env.NEON_AUTH_BASE_URL?.trim() &&
      (process.env.NEON_AUTH_COOKIE_SECRET?.trim() || '').length >= 32
  );
}

export const auth = createNeonAuth({
  baseUrl: process.env.NEON_AUTH_BASE_URL?.trim() || DEFAULT_FALLBACK_URL,
  cookies: {
    secret:
      process.env.NEON_AUTH_COOKIE_SECRET?.trim() ||
      process.env.PASSCODE_VAULT_SECRET?.trim() ||
      DEFAULT_FALLBACK_SECRET,
  },
});
