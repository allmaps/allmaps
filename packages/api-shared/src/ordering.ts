export type SortDirection = 'asc' | 'desc'

export type Ordering<Field extends string> = {
  sort?: Field
  dir?: SortDirection
}

export const DIRECTORY_ORDER = { sort: 'name', dir: 'asc' } as const
export const USER_SORT_FIELDS = [
  'name',
  'email',
  'role',
  'organizations',
  'createdAt'
] as const
export const ORGANIZATION_SORT_FIELDS = [
  'name',
  'plan',
  'slug',
  'domains',
  'members',
  'createdAt'
] as const

export type UserOrdering = Ordering<(typeof USER_SORT_FIELDS)[number]>
export type OrganizationOrdering = Ordering<
  (typeof ORGANIZATION_SORT_FIELDS)[number]
>
