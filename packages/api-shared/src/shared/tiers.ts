import { PUBLIC_API_MAX_LIMIT } from '@allmaps/stdlib'

export const ORGANIZATION_PLANS = [
  'contributor',
  'supporter',
  'innovator'
] as const

export type OrganizationPlan = (typeof ORGANIZATION_PLANS)[number]

export const ORGANIZATION_PLANS_WITH_ELEVATED_LIMITS =
  new Set<OrganizationPlan>(ORGANIZATION_PLANS)

export type UserRole =
  'public' | 'user' | 'collaborator' | 'organizationPlanMember' | 'admin'

export const DEFAULT_LIMIT = 50

export const PUBLIC_MAX_LIMIT = PUBLIC_API_MAX_LIMIT
export const USER_MAX_LIMIT = 100
export const COLLABORATOR_MAX_LIMIT = 500
export const ORGANIZATION_PLAN_MEMBER_MAX_LIMIT = 500
export const ADMIN_MAX_LIMIT = 500

export const PUBLIC_MAX_PAGES = 5
export const USER_MAX_PAGES = 10
export const COLLABORATOR_MAX_PAGES = 100
export const ORGANIZATION_PLAN_MEMBER_MAX_PAGES = 100
export const ADMIN_MAX_PAGES = 100

export const MAX_LIMITS: Record<UserRole, number> = {
  public: PUBLIC_MAX_LIMIT,
  user: USER_MAX_LIMIT,
  collaborator: COLLABORATOR_MAX_LIMIT,
  organizationPlanMember: ORGANIZATION_PLAN_MEMBER_MAX_LIMIT,
  admin: ADMIN_MAX_LIMIT
}

// Page caps are policy only until cursor pagination enforces them.
export const MAX_PAGES: Record<UserRole, number> = {
  public: PUBLIC_MAX_PAGES,
  user: USER_MAX_PAGES,
  collaborator: COLLABORATOR_MAX_PAGES,
  organizationPlanMember: ORGANIZATION_PLAN_MEMBER_MAX_PAGES,
  admin: ADMIN_MAX_PAGES
}

export function isOrganizationPlan(value: string): value is OrganizationPlan {
  return ORGANIZATION_PLANS.includes(value as OrganizationPlan)
}
