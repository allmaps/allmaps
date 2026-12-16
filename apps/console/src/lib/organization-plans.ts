import {
  ORGANIZATION_PLANS,
  type OrganizationPlan
} from '@allmaps/api-shared/tiers'

export { ORGANIZATION_PLANS }
export type { OrganizationPlan }

export const organizationPlanDetails = {
  contributor: {
    label: 'Contributor',
    dotClass: 'bg-blue',
    class: 'bg-blue-100 text-blue-700'
  },
  supporter: {
    label: 'Supporter',
    dotClass: 'bg-green',
    class: 'bg-green-100 text-green-700'
  },
  innovator: {
    label: 'Innovator',
    dotClass: 'bg-pink',
    class: 'bg-pink-100 text-pink-700'
  }
} satisfies Record<
  OrganizationPlan,
  { label: string; dotClass: string; class: string }
>

export const organizationPlanItems = [
  { value: '', label: '— No plan' },
  ...ORGANIZATION_PLANS.map((plan) => ({
    value: plan,
    label: organizationPlanDetails[plan].label
  }))
]

export const organizationPlanOrder = Object.fromEntries(
  ORGANIZATION_PLANS.map((plan, index) => [plan, index + 1])
) as Record<OrganizationPlan, number>
