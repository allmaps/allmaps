<script lang="ts">
  import {
    organizationPlanDetails,
    type OrganizationPlan
  } from '$lib/organization-plans.js'

  let { plan }: { plan: OrganizationPlan } = $props()
  const details = $derived(organizationPlanDetails[plan])
</script>

<span
  class={[
    'inline-flex shrink-0 rounded-full px-2 py-0.5 font-sans text-xs font-medium',
    details.class
  ]}
>
  {details.label}
</span>
