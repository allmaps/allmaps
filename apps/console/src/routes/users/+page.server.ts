import { redirectLegacyDirectory } from '$lib/server/directory.js'
import { restFetch } from '$lib/server/rest.js'

import type { ConsoleUser } from '$lib/types.js'
import type { PageServerLoad } from './$types.js'

export const load: PageServerLoad = async ({ url, setHeaders }) => {
  redirectLegacyDirectory(url, '/users')
  setHeaders({ 'cache-control': 'private, no-store' })
  return { users: await restFetch<ConsoleUser[]>('/users?limit=-1') }
}
