export { generateFeature, generateFeatureCollection } from './shared/geojson.js'
export {
  fromDbRow,
  parseStoredDbMap,
  toDbMap3,
  getCompleteGcps,
  dbMapToDbMap3,
  toGeoreferencedMapTransformation,
  toGeoreferencedMapProjection
} from './shared/maps.js'

export { ResponseError } from './shared/errors.js'
export {
  getUserLimitRole,
  isSignedInUser,
  isOrganizationManager
} from './shared/permissions.js'
export type { OrganizationPermissions } from './shared/permissions.js'
export {
  DEFAULT_LIMIT,
  PUBLIC_MAX_LIMIT,
  USER_MAX_LIMIT,
  COLLABORATOR_MAX_LIMIT,
  ORGANIZATION_PLAN_MEMBER_MAX_LIMIT,
  ADMIN_MAX_LIMIT,
  clampLimit,
  needsElevatedLimitRole
} from './shared/limits.js'
export type { UserRole } from './shared/limits.js'
export {
  ORGANIZATION_PLANS,
  ORGANIZATION_PLANS_WITH_ELEVATED_LIMITS,
  isOrganizationPlan
} from './shared/tiers.js'
export type { OrganizationPlan } from './shared/tiers.js'
export {
  normalizeMapsQueryParams,
  normalizeOrganizationsQueryParams
} from './shared/query-params.js'
export { queryRandom } from './shared/random.js'
export { setCacheControl } from './elysia/cache.js'

export type { CacheControlPreset } from './elysia/cache.js'

export {
  createPagination,
  readBrowsePage,
  paginationQueryProperties,
  paginationHeaders,
  paginationDetail,
  type Pagination
} from './shared/pagination.js'
