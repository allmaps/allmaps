import { redirect } from '@sveltejs/kit'
import type { PageServerLoad } from './$types.js'

export const load: PageServerLoad = async ({ parent, setHeaders }) => {
  const { canImportFromAnyDomain } = await parent()
  if (!canImportFromAnyDomain) redirect(303, '/')
  setHeaders({ 'cache-control': 'private, no-store' })
}
