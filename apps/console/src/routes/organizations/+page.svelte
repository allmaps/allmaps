<script lang="ts">
  import { Button } from '@allmaps/ui/button'
  import GpsFixIcon from 'phosphor-svelte/lib/GpsFixIcon'
  import ImageIcon from 'phosphor-svelte/lib/ImageIcon'
  import PlusIcon from 'phosphor-svelte/lib/PlusIcon'
  import StackIcon from 'phosphor-svelte/lib/StackIcon'

  import { organizationDirectory } from '$lib/table.js'
  import DirectoryTable from '$lib/components/DirectoryTable.svelte'
  import TableMetric from '$lib/components/TableMetric.svelte'
  import TableList from '$lib/components/TableList.svelte'
  import { getOrganizationId, getUserId } from '$lib/organizations.js'
  import { directoryDetail } from '$lib/directory-navigation.js'
  import { routes } from '$lib/routes.js'
  import StatusIconTooltip from '$lib/components/StatusIconTooltip.svelte'
  import OrganizationPlanPill from '$lib/components/OrganizationPlanPill.svelte'

  import type { PageProps } from './$types.js'

  let { data }: PageProps = $props()

  const statisticsColumns = [
    { label: 'Maps', sort: 'maps', width: 'w-20 @6xl:w-22', numeric: true },
    { label: 'Images', sort: 'images', width: 'w-21 @6xl:w-23', numeric: true },
    {
      label: 'Georef.',
      sort: 'georeferencedPercentage',
      sortTitle: 'Sort by percentage of images georeferenced',
      width: 'w-22 @6xl:w-25',
      numeric: true
    }
  ] as const
</script>

<div class="max-w-7xl mx-auto px-4 py-8">
  <DirectoryTable
    path="/organizations"
    title="Manage Organizations"
    directory={organizationDirectory}
    rows={data.organizations}
    minWidth={data.canViewGlobalStatistics
      ? 'min-w-[64rem] @max-[64rem]:scrollable-directory'
      : 'min-w-[52rem] @max-[52rem]:scrollable-directory'}
    columns={[
      { label: 'Organization', sort: 'name' },
      { label: 'Plan', sort: 'plan', width: 'w-30' },
      {
        label: 'Domains',
        sort: 'domains',
        width: data.canViewGlobalStatistics
          ? '@min-[64rem]:w-[17%]'
          : '@min-[52rem]:w-[24%]',
        sortTitle: 'Sort by number of domains'
      },
      {
        label: 'Members',
        sort: 'members',
        width: data.canViewGlobalStatistics
          ? 'w-[13%] @6xl:w-[14%]'
          : 'w-[20%]',
        sortTitle: 'Sort by number of members'
      },
      ...(data.canViewGlobalStatistics ? statisticsColumns : []),
      { label: 'Created', sort: 'createdAt', width: 'w-28 @6xl:w-32' }
    ]}
  >
    {#snippet actions()}
      {#if data.statisticsUnavailable}
        <span class="text-sm text-gray-600" role="status"
          >Statistics unavailable</span
        >
      {/if}
      {#if data.isAdmin}
        <Button
          href={directoryDetail(routes.newOrganization(), '/organizations')}
          variant="primary"
        >
          {#snippet icon()}
            <PlusIcon size={16} weight="bold" />
          {/snippet}
          <span class="max-sm:sr-only">Create Organization</span>
        </Button>
      {/if}
    {/snippet}

    {#snippet children(organization, { maxima })}
      <tr class="bg-white hover:bg-gray-100 transition">
        <td class="px-3 py-2 @lg:px-4 whitespace-nowrap">
          <a
            href={directoryDetail(
              routes.organization(getOrganizationId(organization.id)),
              '/organizations'
            )}
            title={organization.name}
            class="block w-fit max-w-full truncate font-sans text-sm font-medium underline-offset-2 hover:underline focus-visible:whitespace-normal focus-visible:wrap-anywhere"
          >
            {organization.name}
          </a>
          <div class="flex items-center gap-1.5">
            <span
              class="truncate text-xs text-gray-500"
              title={organization.slug}
            >
              {organization.slug}
            </span>
            <div class="flex shrink-0 items-center gap-1">
              {#if organization.location}
                <StatusIconTooltip
                  label={`Location: ${organization.location.coordinates[1]}, ${organization.location.coordinates[0]}`}
                >
                  <GpsFixIcon
                    size="14"
                    weight="bold"
                    class="text-blue-500"
                    aria-hidden="true"
                  />
                </StatusIconTooltip>
              {/if}
              {#if organization.displayCollections}
                <StatusIconTooltip
                  label="Collections are visible in public discovery"
                >
                  <StackIcon
                    size="14"
                    weight="bold"
                    class="text-green-600"
                    aria-hidden="true"
                  />
                </StatusIconTooltip>
              {/if}
              {#if organization.logo}
                <StatusIconTooltip
                  label={`Logo URL: ${organization.logo}`}
                  imageUrl={organization.logo}
                  imageAlt={`${organization.name} logo`}
                  showLabel={false}
                >
                  <ImageIcon
                    size="14"
                    weight="bold"
                    class="text-purple-500"
                    aria-hidden="true"
                  />
                </StatusIconTooltip>
              {/if}
            </div>
          </div>
        </td>
        <td class="px-3 py-2 @lg:px-4 whitespace-nowrap">
          {#if organization.plan}
            <OrganizationPlanPill plan={organization.plan} />
          {:else}
            <span class="font-sans text-xs text-gray-300">—</span>
          {/if}
        </td>
        <td class="px-3 py-2 @lg:px-4">
          <TableList items={organization.domains ?? []} label="domains">
            {#snippet children(domain)}
              <span
                title={domain}
                class="max-w-full truncate rounded px-2 py-0.5 font-sans text-xs bg-gray-100 text-gray-600"
              >
                {domain}
              </span>
            {/snippet}
          </TableList>
        </td>
        <td class="px-3 py-2 @lg:px-4">
          <TableList items={organization.users ?? []} label="members">
            {#snippet children(member)}
              {#if data.isAdmin}
                <a
                  href={routes.user(getUserId(member.user.id))}
                  title={member.user.name || member.user.id}
                  class="max-w-full truncate focus-visible:whitespace-normal focus-visible:wrap-anywhere rounded px-2 py-0.5 font-sans text-xs bg-blue-100 text-blue-700 hover:bg-blue-200 transition"
                >
                  {member.user.name || member.user.id}
                </a>
              {:else}
                <span
                  class="max-w-full truncate"
                  title={member.user.name || member.user.email}
                  >{member.user.name || member.user.email}</span
                >
              {/if}
            {/snippet}
          </TableList>
        </td>
        {#if data.canViewGlobalStatistics}
          {#each statisticsColumns as { sort } (sort)}
            <td class="px-2 py-2 text-right tabular-nums">
              <TableMetric
                field={sort}
                value={organization.statistics?.[sort]}
                maximum={maxima[sort]}
              />
            </td>
          {/each}
        {/if}
        <td
          class="px-3 py-2 @lg:px-4 whitespace-nowrap font-sans text-sm text-gray-500"
        >
          {new Date(organization.createdAt).toLocaleDateString()}
        </td>
      </tr>
    {/snippet}
  </DirectoryTable>
</div>
