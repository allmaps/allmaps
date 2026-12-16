import { ResponseError } from './errors.js'
import { isOrganizationManager } from './permissions.js'
import { DEFAULT_LIMIT, MAX_LIMITS, PUBLIC_MAX_LIMIT } from './tiers.js'

import type { UserRole } from './tiers.js'

export {
  ADMIN_MAX_LIMIT,
  ADMIN_MAX_PAGES,
  COLLABORATOR_MAX_LIMIT,
  COLLABORATOR_MAX_PAGES,
  DEFAULT_LIMIT,
  ORGANIZATION_PLAN_MEMBER_MAX_LIMIT,
  ORGANIZATION_PLAN_MEMBER_MAX_PAGES,
  PUBLIC_MAX_LIMIT,
  PUBLIC_MAX_PAGES,
  USER_MAX_LIMIT,
  USER_MAX_PAGES
} from './tiers.js'
export type { UserRole } from './tiers.js'

function getMaxLimitForRole(role: UserRole): number {
  return MAX_LIMITS[role]
}

export function clampLimit(
  limit: number | undefined,
  userRole: UserRole = 'public'
): number {
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    throw new ResponseError('limit must be a positive integer', 400)
  }
  const maxLimit = getMaxLimitForRole(userRole)
  return Math.min(limit ?? DEFAULT_LIMIT, maxLimit)
}

export function directoryLimit(limit: number | undefined, userRole?: UserRole) {
  if (limit === -1 && isOrganizationManager(userRole)) return undefined
  return clampLimit(limit, userRole)
}

export function needsElevatedLimitRole(limit: number | undefined): boolean {
  return limit !== undefined && limit > PUBLIC_MAX_LIMIT
}
