import { isOrganizationManager } from '@allmaps/api-shared/permissions'

// Listing accounts is separate from opening or managing another user's account.
export function getConsoleAccess(role: string | null | undefined) {
  const manager = isOrganizationManager(role)
  return {
    isAdmin: role === 'admin',
    canListUsers: manager,
    canViewDomains: manager,
    canViewAllOrganizations: manager,
    canViewGlobalStatistics: manager,
    canImportFromAnyDomain: manager
  }
}
