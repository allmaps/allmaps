<script lang="ts">
  import * as Combobox from '@allmaps/ui/combobox'
  import { goto } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { page } from '$app/state'
  import { statisticsPath } from '$lib/routes.js'
  import type { StatisticsScope } from '$lib/types.js'

  let {
    organizations,
    organization,
    canViewGlobal
  }: {
    organizations: StatisticsScope[]
    organization: StatisticsScope | null
    canViewGlobal: boolean
  } = $props()
  const options = $derived([
    ...(canViewGlobal ? [{ value: 'global', label: 'All of Allmaps' }] : []),
    ...organizations.map(({ id, name }) => ({ value: id, label: name }))
  ])
</script>

{#if options.length > 1}
  <div class="w-full sm:max-w-xs">
    <Combobox.Root
      items={options}
      value={organization?.id ?? 'global'}
      onValueChange={(id) => {
        if (id && id !== (organization?.id ?? 'global'))
          void goto(
            resolve(
              statisticsPath(
                page.url,
                'organization',
                id === 'global' ? null : id
              )
            ),
            { noScroll: true, keepFocus: true }
          )
      }}
    >
      <Combobox.Input
        aria-label="Statistics scope"
        placeholder="Search organizations"
        triggerLabel="Choose statistics scope"
      />
      <Combobox.Content empty="No matching organizations." />
    </Combobox.Root>
  </div>
{:else if organization}
  <span class="min-w-0 font-sans wrap-anywhere text-gray-700">
    {organization.name}
  </span>
{/if}
