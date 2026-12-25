<script lang="ts">
  import KeyIcon from 'phosphor-svelte/lib/KeyIcon'
  import {
    accountRole,
    userDirectory,
    userRoleDetails,
    visibleMemberships
  } from '$lib/table.js'
  import DirectoryTable from '$lib/components/DirectoryTable.svelte'
  import OrganizationPlanPill from '$lib/components/OrganizationPlanPill.svelte'
  import StatusIconTooltip from '$lib/components/StatusIconTooltip.svelte'
  import TableList from '$lib/components/TableList.svelte'
  import { getOrganizationId, getUserId } from '$lib/organizations.js'
  import { directoryDetail } from '$lib/directory-navigation.js'
  import { routes } from '$lib/routes.js'

  import type { PageProps } from './$types.js'

  let { data }: PageProps = $props()
</script>

<div class="max-w-7xl mx-auto px-4 py-8">
  <DirectoryTable
    path="/users"
    title={data.isAdmin ? 'Manage Users' : 'Users'}
    directory={userDirectory}
    rows={data.users}
    minWidth="min-w-[50rem] @max-[50rem]:scrollable-directory"
    columns={[
      { label: 'User', sort: 'name', sortTitle: 'Sort by name' },
      { label: 'Role', sort: 'role', width: 'w-36' },
      {
        label: 'Organizations',
        sort: 'organizations',
        width: '@min-[50rem]:w-[39%]',
        sortTitle: 'Sort by number of organizations'
      },
      { label: 'Created', sort: 'createdAt', width: 'w-32' }
    ]}
  >
    {#snippet children(user, { filters })}
      {@const role = userRoleDetails[accountRole(user)]}
      {@const name =
        user.name?.trim() || user.email || user.slug || 'Unnamed user'}
      {@const memberships = visibleMemberships(user, filters.organization)}
      <tr class="bg-white hover:bg-gray-100 transition">
        <td class="px-3 py-2 @lg:px-4">
          {#snippet identity()}
            <span
              aria-hidden="true"
              class="relative grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-blue-50 text-sm font-medium text-blue-700"
            >
              {name.slice(0, 1).toUpperCase()}
              {#if user.image}
                <img
                  src={user.image}
                  alt=""
                  loading="lazy"
                  referrerpolicy="no-referrer"
                  class="absolute inset-0 size-full object-cover"
                  onerror={(event) =>
                    event.currentTarget.classList.add('hidden')}
                />
              {/if}
            </span>
            <span class="min-w-0">
              <span
                title={name}
                class="block truncate font-medium underline-offset-2 group-hover:underline group-focus-visible:whitespace-normal group-focus-visible:wrap-anywhere"
                >{name}</span
              >
              {#if user.email && user.email !== name}
                <span
                  title={user.email}
                  class="block truncate text-xs text-gray-600 group-focus-visible:whitespace-normal group-focus-visible:wrap-anywhere"
                  >{user.email}</span
                >
              {/if}
            </span>
          {/snippet}
          {#if data.isAdmin}
            <a
              href={directoryDetail(routes.user(getUserId(user.id)), '/users')}
              class="group flex items-center gap-3 rounded-sm focus-visible:outline-pink"
            >
              {@render identity()}
            </a>
          {:else}
            <div class="flex items-center gap-3">{@render identity()}</div>
          {/if}
        </td>
        <td class="px-3 py-2 @lg:px-4">
          <span
            class={[
              'inline-flex rounded-full px-2 py-0.5 text-xs font-medium',
              role.class
            ]}
          >
            {role.label}
          </span>
        </td>
        <td class="px-3 py-2 @lg:px-4">
          {#if memberships.length}
            <TableList items={memberships} label="organizations">
              {#snippet children({ organization, userRole })}
                <div class="flex min-w-0 max-w-full items-center gap-1.5">
                  <a
                    href={routes.organization(
                      getOrganizationId(organization.id)
                    )}
                    title={organization.name}
                    class="truncate underline-offset-2 hover:underline focus-visible:whitespace-normal focus-visible:wrap-anywhere"
                  >
                    {organization.name}
                  </a>
                  {#if userRole === 'owner'}
                    <StatusIconTooltip label="Organization owner">
                      <KeyIcon
                        size={14}
                        weight="bold"
                        class="text-gray-600"
                        aria-hidden="true"
                      />
                    </StatusIconTooltip>
                  {/if}
                  {#if organization.plan}
                    <OrganizationPlanPill plan={organization.plan} />
                  {/if}
                </div>
              {/snippet}
            </TableList>
          {:else}
            <span class="text-gray-400">—</span>
          {/if}
        </td>
        <td class="px-3 py-2 @lg:px-4 whitespace-nowrap text-gray-500">
          {user.createdAt ? new Date(user.createdAt).toLocaleDateString() : '—'}
        </td>
      </tr>
    {/snippet}
  </DirectoryTable>
</div>
