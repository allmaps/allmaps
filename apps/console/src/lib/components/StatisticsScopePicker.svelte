<script lang="ts">
  import * as Combobox from '@allmaps/ui/combobox'
  import { goto } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { page } from '$app/state'
  import ArrowRightIcon from 'phosphor-svelte/lib/ArrowRightIcon'
  import { routes, statisticsPath } from '$lib/routes.js'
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
  <a
    href={routes.organization(organization.id)}
    class="flex min-h-11 min-w-0 items-center justify-between gap-3 rounded-md border border-gray-200 bg-white px-3 py-2 font-sans font-medium wrap-anywhere text-gray-800 underline-offset-2 hover:underline max-sm:w-full"
  >
    {organization.name}
    <ArrowRightIcon size={18} class="shrink-0" aria-hidden="true" />
  </a>
{/if}
