import { z } from 'zod'

function isProxyPreview(env: {
  OAUTH_PROXY_ENABLED?: string
  BETTER_AUTH_URL: string
  OAUTH_PROXY_URL?: string
}) {
  if (env.OAUTH_PROXY_ENABLED !== 'true' || !env.OAUTH_PROXY_URL) return false
  try {
    return (
      new URL(env.BETTER_AUTH_URL).origin !==
      new URL(env.OAUTH_PROXY_URL).origin
    )
  } catch {
    return false
  }
}

// A browser sends only the origin, without credentials, path or query.
export const impersonationOriginSchema = z
  .url({ protocol: /^https?$/ })
  .refine(
    (value) =>
      URL.canParse(value) &&
      new URL(value).origin === value &&
      !value.includes('*'),
    'Expected an exact HTTP(S) origin'
  )
  .or(z.literal('').transform(() => undefined))
  .optional()

export const authEnvSchema = z
  .object({
    BETTER_AUTH_URL: z.string().url(),
    PUBLIC_IMPERSONATION_ORIGIN: impersonationOriginSchema,
    BETTER_AUTH_DEVICE_VERIFICATION_URL: z.string().url().optional(),
    BETTER_AUTH_SECRET: z.string().min(1),
    BETTER_AUTH_COOKIE_PREFIX: z.string().min(1),
    GITHUB_CLIENT_ID: z.string().optional(),
    GITHUB_CLIENT_SECRET: z.string().optional(),
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    OAUTH_PROXY_ENABLED: z.enum(['true', 'false']).optional(),
    OAUTH_PROXY_URL: z.string().url().optional(),
    OAUTH_PROXY_SECRET: z.string().optional(),
    OAUTH_PROXY_ALLOWED_ORIGINS: z.string().optional()
  })
  .refine(
    (env) =>
      Boolean(env.GITHUB_CLIENT_ID) === Boolean(env.GITHUB_CLIENT_SECRET) ||
      (isProxyPreview(env) &&
        Boolean(env.GITHUB_CLIENT_ID) &&
        !env.GITHUB_CLIENT_SECRET),
    {
      message:
        'Set both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET, or leave both empty',
      path: ['GITHUB_CLIENT_SECRET']
    }
  )
  .refine(
    (env) =>
      Boolean(env.GOOGLE_CLIENT_ID) === Boolean(env.GOOGLE_CLIENT_SECRET) ||
      (isProxyPreview(env) &&
        Boolean(env.GOOGLE_CLIENT_ID) &&
        !env.GOOGLE_CLIENT_SECRET),
    {
      message:
        'Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or leave both empty',
      path: ['GOOGLE_CLIENT_SECRET']
    }
  )
