import { createAllmapsAuthClient } from '@allmaps/ui/auth-client'
import {
  adminClient,
  organizationClient,
  emailOTPClient,
  lastLoginMethodClient
} from 'better-auth/client/plugins'
import { defaultRoles, userAc } from 'better-auth/plugins/admin/access'
import { env as publicEnv } from '$env/dynamic/public'

import { parseConsolePublicEnv } from '@allmaps/env/console'

const consoleEnv = parseConsolePublicEnv(publicEnv)
const authHostname = new URL(consoleEnv.PUBLIC_REST_BASE_URL).hostname

export const authClient = createAllmapsAuthClient(
  consoleEnv.PUBLIC_REST_BASE_URL,
  adminClient({ roles: { ...defaultRoles, collaborator: userAc } }),
  organizationClient(),
  emailOTPClient(),
  lastLoginMethodClient({
    cookieName: `allmaps.last_login.${authHostname}`,
    domain: authHostname.endsWith('.allmaps.org') ? 'allmaps.org' : undefined
  })
)
