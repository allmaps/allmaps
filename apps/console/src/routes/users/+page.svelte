<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- table state paths are constructed from the active route */
  import { replaceState } from '$app/navigation'
  import { page } from '$app/state'

  import { getOrganizationId, getUserId } from '$lib/organizations.js'
  import { routes } from '$lib/routes.js'
  import {
    getOffset,
    getSearchField,
    getSortDirection,
    getSortField,
    matchesSearch,
    tableStatePath
  } from '$lib/table.js'

  import SearchFilter from '$lib/components/SearchFilter.svelte'
  import DataTable from '$lib/components/DataTable.svelte'

  import type { PageProps } from './$types.js'
  import type { ConsoleUser } from '$lib/types.js'

  let { data }: PageProps = $props()

  const PAGE_SIZE = 20
  const userSearchFields = ['email', 'name'] as const
  const userSortFields = ['name', 'email', 'createdAt'] as const
  type UserSearchField = 'all' | (typeof userSearchFields)[number]
  type UserSortField = (typeof userSortFields)[number]

  let searchValue = $state(page.url.searchParams.get('q') ?? '')
  let searchField = $state(getSearchField(page.url, userSearchFields))
  let offset = $state(getOffset(page.url))

  let sortBy = $state(getSortField(page.url, userSortFields, 'createdAt'))
  let sortDir = $state(getSortDirection(page.url, 'desc'))

  function replaceTableState({
    nextSearchValue = searchValue,
    nextSearchField = searchField,
    nextSortBy = sortBy,
    nextSortDir = sortDir,
    nextOffset = offset
  }: {
    nextSearchValue?: string
    nextSearchField?: UserSearchField
    nextSortBy?: UserSortField
    nextSortDir?: typeof sortDir
    nextOffset?: number
  } = {}) {
    const path = tableStatePath('/users', {
      searchValue: nextSearchValue,
      searchField: nextSearchField,
      sortBy: nextSortBy === 'createdAt' ? undefined : nextSortBy,
      sortDir: nextSortDir === 'desc' ? undefined : nextSortDir,
      offset: nextOffset
    })

    if (path !== `${page.url.pathname}${page.url.search}`) {
      replaceState(path, page.state)
    }
  }

  let isFiltering = $derived(searchValue.length > 0)
  const users = $derived(data.users)

  function getFilteredUsers(users: ConsoleUser[]) {
    return users.filter((user) => {
      if (!isFiltering) {
        return true
      }

      const normalizedSearchValue = searchValue.toLowerCase()

      if (searchField === 'name') {
        return matchesSearch(normalizedSearchValue, [user.name])
      }

      if (searchField === 'email') {
        return matchesSearch(normalizedSearchValue, [user.email])
      }

      const organizations = (user.organizations ?? []).map(
        (membership) => membership.organization.name
      )
      const searchableValues = [
        user.name,
        user.email,
        user.role,
        user.slug,
        ...organizations
      ]

      return matchesSearch(normalizedSearchValue, searchableValues)
    })
  }

  const filteredUsers = $derived(getFilteredUsers(users))
  const displayedUsers = $derived.by(() => {
    const sortedUsers = [...filteredUsers]

    sortedUsers.sort((userA, userB) => {
      let valueA: number | string
      let valueB: number | string

      if (sortBy === 'createdAt') {
        valueA = userA.createdAt ? new Date(userA.createdAt).getTime() : 0
        valueB = userB.createdAt ? new Date(userB.createdAt).getTime() : 0
      } else if (sortBy === 'name') {
        valueA = userA.name ?? ''
        valueB = userB.name ?? ''
      } else {
        valueA = userA.email ?? ''
        valueB = userB.email ?? ''
      }

      if (valueA < valueB) {
        return sortDir === 'asc' ? -1 : 1
      }

      if (valueA > valueB) {
        return sortDir === 'asc' ? 1 : -1
      }

      return 0
    })

    return sortedUsers.slice(offset, offset + PAGE_SIZE)
  })

  function search(value: string, field: string) {
    const nextSearchField =
      field === 'name' || field === 'email' ? field : 'all'

    searchValue = value
    searchField = nextSearchField
    offset = 0
    replaceTableState({
      nextSearchValue: value,
      nextSearchField,
      nextOffset: 0
    })
  }

  function sort(col: UserSortField) {
    const nextSortBy = col
    const nextSortDir = sortBy === col && sortDir === 'asc' ? 'desc' : 'asc'

    sortBy = nextSortBy
    sortDir = nextSortDir
    offset = 0
    replaceTableState({
      nextSortBy,
      nextSortDir,
      nextOffset: 0
    })
  }

  function prevPage() {
    const nextOffset = Math.max(0, offset - PAGE_SIZE)

    offset = nextOffset
    replaceTableState({ nextOffset })
  }

  function nextPage() {
    const nextOffset = offset + PAGE_SIZE

    offset = nextOffset
    replaceTableState({ nextOffset })
  }
</script>

<div class="max-w-7xl mx-auto px-4 py-8">
  <div class="mb-8">
    <h1 class="text-2xl font-sans font-medium text-black">
      {data.isAdmin ? 'Manage Users' : 'Users'}
    </h1>
  </div>

  <div class="mb-4">
    <SearchFilter
      fields={[
        { value: 'all', label: 'All' },
        { value: 'email', label: 'Email' },
        { value: 'name', label: 'Name' }
      ]}
      bind:value={searchValue}
      bind:field={searchField}
      onsearch={search}
    />
  </div>

  {#if users}
    {@const total = filteredUsers.length}
    <DataTable>
      {#snippet thead()}
        <th class="px-3 py-2 @lg:px-4 text-left">
          <button
            type="button"
            onclick={() => sort('name')}
            class="font-sans text-xs font-medium text-gray-500 uppercase tracking-wider hover:text-black cursor-pointer"
          >
            Name
            {#if sortBy === 'name'}
              <span class="ml-1 text-blue-500"
                >{sortDir === 'asc' ? '↑' : '↓'}</span
              >
            {:else}
              <span class="ml-1 text-gray-300">↕</span>
            {/if}
          </button>
        </th>
        <th class="px-3 py-2 @lg:px-4 text-left">
          <button
            type="button"
            onclick={() => sort('email')}
            class="font-sans text-xs font-medium text-gray-500 uppercase tracking-wider hover:text-black cursor-pointer"
          >
            Email
            {#if sortBy === 'email'}
              <span class="ml-1 text-blue-500"
                >{sortDir === 'asc' ? '↑' : '↓'}</span
              >
            {:else}
              <span class="ml-1 text-gray-300">↕</span>
            {/if}
          </button>
        </th>
        <th class="px-3 py-2 @lg:px-4 text-left">
          <span
            class="font-sans text-xs font-medium text-gray-500 uppercase tracking-wider"
            >Role</span
          >
        </th>
        <th class="px-3 py-2 @lg:px-4 text-left">
          <span
            class="font-sans text-xs font-medium text-gray-500 uppercase tracking-wider"
            >Organizations</span
          >
        </th>
        <th class="px-3 py-2 @lg:px-4 text-left">
          <button
            type="button"
            onclick={() => sort('createdAt')}
            class="font-sans text-xs font-medium text-gray-500 uppercase tracking-wider hover:text-black cursor-pointer"
          >
            Created
            {#if sortBy === 'createdAt'}
              <span class="ml-1 text-blue-500"
                >{sortDir === 'asc' ? '↑' : '↓'}</span
              >
            {:else}
              <span class="ml-1 text-gray-300">↕</span>
            {/if}
          </button>
        </th>
      {/snippet}

      {#snippet tbody()}
        {#if displayedUsers.length}
          {#each displayedUsers as user (user.id)}
            <tr class="hover:bg-gray-50 transition">
              <td class="px-3 py-2 @lg:px-4 @lg:py-3 whitespace-nowrap">
                {#if data.isAdmin}
                  <a
                    href={routes.user(getUserId(user.id))}
                    class="font-sans text-sm font-medium hover:text-pink"
                  >
                    {user.name || 'N/A'}
                  </a>
                {:else}
                  {user.name || 'N/A'}
                {/if}
              </td>
              <td
                class="px-3 py-2 @lg:px-4 @lg:py-3 whitespace-nowrap font-sans text-sm text-gray-500"
              >
                {user.email}
              </td>
              <td class="px-3 py-2 @lg:px-4 @lg:py-3 whitespace-nowrap">
                {#if user.role === 'admin'}
                  <span
                    class="rounded px-2 py-0.5 font-sans text-xs font-medium bg-pink-100 text-pink-700"
                  >
                    🛡️ Admin
                  </span>
                {:else if user.role === 'collaborator'}
                  <span
                    class="rounded px-2 py-0.5 font-sans text-xs font-medium bg-blue-100 text-blue-700"
                  >
                    🤝 Collaborator
                  </span>
                {:else}
                  <span
                    class="rounded px-2 py-0.5 font-sans text-xs font-medium bg-gray-100 text-gray-600"
                  >
                    👤 User
                  </span>
                {/if}
              </td>
              <td class="px-3 py-2 @lg:px-4 @lg:py-3">
                <div class="flex flex-wrap gap-1">
                  {#each user.organizations ?? [] as membership (membership.organization.slug)}
                    <a
                      href={routes.organization(
                        getOrganizationId(membership.organization.id)
                      )}
                      class="rounded px-2 py-0.5 font-sans text-xs bg-blue-100 text-blue-700 hover:bg-blue-200 transition"
                    >
                      {membership.organization.name}
                    </a>
                  {/each}
                </div>
              </td>
              <td
                class="px-3 py-2 @lg:px-4 @lg:py-3 whitespace-nowrap font-sans text-sm text-gray-500"
              >
                {user.createdAt
                  ? new Date(user.createdAt).toLocaleDateString()
                  : 'Unknown'}
              </td>
            </tr>
          {/each}
        {:else}
          <tr>
            <td
              colspan="5"
              class="px-6 py-12 text-center text-gray-400 font-sans text-sm"
              >No users found</td
            >
          </tr>
        {/if}
      {/snippet}
    </DataTable>

    {#if !isFiltering && total > PAGE_SIZE}
      <div
        class="mt-4 flex items-center justify-between font-sans text-sm text-gray-500"
      >
        <span
          >Showing {offset + 1}–{Math.min(offset + PAGE_SIZE, total)} of {total}</span
        >
        <div class="flex gap-2">
          <button
            onclick={prevPage}
            disabled={offset === 0}
            class="px-3 py-1 border border-gray-200 rounded-lg bg-white hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition"
          >
            Previous
          </button>
          <button
            onclick={nextPage}
            disabled={offset + PAGE_SIZE >= total}
            class="px-3 py-1 border border-gray-200 rounded-lg bg-white hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition"
          >
            Next
          </button>
        </div>
      </div>
    {/if}
  {:else}
    <div
      class="mb-4 px-4 py-3 bg-red-100 text-red-700 rounded-lg border border-red-200 font-sans text-sm"
    >
      Failed to load users
    </div>
  {/if}
</div>
