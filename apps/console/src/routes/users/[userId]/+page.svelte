<script lang="ts">
  import { goto, invalidateAll } from '$app/navigation'
  import { Combobox } from 'bits-ui'

  import { getOrganizationId } from '$lib/organizations.js'
  import { submitRemoteFormWithoutReset } from '$lib/remote-form.js'
  import { routes } from '$lib/routes.js'

  import UserLists from '$lib/components/UserLists.svelte'
  import AppSelect from '$lib/components/AppSelect.svelte'
  import { userRoleItems, orgMemberRoleItems } from '$lib/select-items'
  import {
    addOrganizationMember,
    removeOrganizationMember
  } from '../../organizations/organizations.remote.js'
  import { updateUserForm, updateUserRole } from '../users.remote.js'

  import type { PageProps } from './$types'

  let { data }: PageProps = $props()

  const userId = $derived(data.userId)
  const user = $derived(data.user)
  const organizations = $derived(data.organizations)

  const userOrganizations = $derived(user.organizations ?? [])

  let editUserName = $derived(user.name ?? '')
  let editUserSlug = $derived(user.slug ?? '')
  let editUserEmail = $derived(user.email ?? '')
  let editUserBanned = $derived(user.banned ?? false)
  let editUserRole = $derived<'user' | 'collaborator' | 'admin'>(
    (user.role as 'user' | 'collaborator' | 'admin') ?? 'user'
  )
  let isUpdatingRole = $state(false)
  let selectedOrganizationId = $state('')
  let organizationSearchValue = $state('')
  let selectedOrganizationRole = $state<'owner' | 'member'>('member')
  let isAddingToOrganization = $state(false)
  let removingOrganizationId = $state<string | null>(null)
  let error = $state<string | null>(null)

  const slugPattern = String.raw`^[a-z](?:[a-z0-9\-]*[a-z0-9])?$`
  const userOrganizationIdSet = $derived(
    new Set(
      userOrganizations.map((membership) =>
        getOrganizationId(membership.organization.id)
      )
    )
  )
  const organizationItems = $derived(
    organizations
      .map((organization) => ({
        value: organization.id,
        label: organization.name,
        name: organization.name,
        isMember: userOrganizationIdSet.has(getOrganizationId(organization.id))
      }))
      .sort((firstOrganization, secondOrganization) =>
        firstOrganization.label.localeCompare(secondOrganization.label)
      )
  )
  const filteredOrganizationItems = $derived(
    organizationSearchValue.trim()
      ? organizationItems.filter((organization) =>
          organization.label
            .toLowerCase()
            .includes(organizationSearchValue.trim().toLowerCase())
        )
      : organizationItems
  )

  $effect.pre(() => {
    // Reset transient UI state when navigating between user routes.
    void userId
    selectedOrganizationId = ''
    organizationSearchValue = ''
    selectedOrganizationRole = 'member'
    isAddingToOrganization = false
    removingOrganizationId = null
    error = null
  })

  async function addToOrganization() {
    if (!selectedOrganizationId || !data.canManageOrganizations) {
      return
    }

    isAddingToOrganization = true
    error = null

    try {
      const organization = organizations.find(
        (o) => o.id === selectedOrganizationId
      )
      if (!organization) {
        throw new Error('Organization not found')
      }
      const organizationId = getOrganizationId(organization.id)

      await addOrganizationMember({
        organizationId,
        email: user.email ?? '',
        role: selectedOrganizationRole
      })

      await invalidateAll()
      selectedOrganizationId = ''
      organizationSearchValue = ''
      selectedOrganizationRole = 'member'
    } catch (err) {
      error =
        err instanceof Error
          ? err.message
          : 'Failed to add user to organization'
    } finally {
      isAddingToOrganization = false
    }
  }

  async function removeFromOrganization(
    organizationIdOrUrl: string,
    organizationName: string
  ) {
    if (!data.canManageOrganizations || !userId) {
      return
    }

    if (
      !confirm(
        `Are you sure you want to remove this user from ${organizationName}?`
      )
    ) {
      return
    }

    const organizationId = getOrganizationId(organizationIdOrUrl)

    removingOrganizationId = organizationId
    error = null

    try {
      await removeOrganizationMember({ organizationId, userId })
      await invalidateAll()
    } catch (err) {
      error =
        err instanceof Error
          ? err.message
          : 'Failed to remove user from organization'
    } finally {
      removingOrganizationId = null
    }
  }

  async function saveRole() {
    if (editUserRole === 'admin') return
    isUpdatingRole = true
    error = null
    try {
      await updateUserRole({ userId, role: editUserRole })
      await invalidateAll()
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to update role'
    } finally {
      isUpdatingRole = false
    }
  }

  function cancel() {
    void goto(data.isCurrentUser ? routes.home() : routes.users())
  }
</script>

<div class="max-w-3xl mx-auto px-4 py-8">
  <div class="mb-8">
    <h1 class="text-3xl font-bold">
      {data.isCurrentUser
        ? 'My Profile'
        : data.isAdmin
          ? 'Edit User'
          : 'User Profile'}
    </h1>
  </div>

  {#if error}
    <div
      class="mb-4 px-4 py-3 bg-red-100 text-red-700 rounded-lg border border-red-200 font-sans text-sm"
    >
      {error}
    </div>
  {/if}

  <form
    {...updateUserForm.enhance(submitRemoteFormWithoutReset)}
    class="bg-white rounded-lg shadow p-6"
  >
    <input type="hidden" name="userId" value={userId} />
    <div class="space-y-6">
      <div>
        <label
          for="userName"
          class="block text-sm font-medium text-gray-700 mb-2"
        >
          Name
        </label>
        <input
          id="userName"
          type="text"
          name="name"
          disabled={!data.canEditProfile}
          bind:value={editUserName}
          class="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
          placeholder="John Doe"
        />
      </div>

      <div>
        <label
          for="userEmail"
          class="block text-sm font-medium text-gray-700 mb-2"
        >
          Email
        </label>
        <input
          id="userEmail"
          type="email"
          name="email"
          disabled={!data.isAdmin}
          bind:value={editUserEmail}
          required
          class="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
          placeholder="john@example.com"
        />
      </div>

      <div>
        <label
          for="userSlug"
          class="block text-sm font-medium text-gray-700 mb-2"
        >
          Slug
        </label>
        <input
          id="userSlug"
          type="text"
          name="slug"
          bind:value={editUserSlug}
          disabled={!data.canEditProfile}
          pattern={slugPattern}
          class="w-full px-3 py-2 border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
          placeholder="username"
        />
      </div>

      <div>
        <label
          for="userRole"
          class="block text-sm font-medium text-gray-700 mb-2"
        >
          Role
        </label>
        <AppSelect
          id="userRole"
          bind:value={editUserRole}
          items={data.isAdmin && user.role !== 'admin'
            ? userRoleItems.filter((item) => item.value !== 'admin')
            : userRoleItems}
          disabled={!data.isAdmin || user.role === 'admin' || isUpdatingRole}
        />
      </div>

      {#if data.isAdmin && user.role !== 'admin'}
        <button
          type="button"
          class="text-sm text-blue-600 hover:underline disabled:opacity-50"
          disabled={isUpdatingRole || editUserRole === (user.role ?? 'user')}
          onclick={saveRole}
        >
          {isUpdatingRole ? 'Saving role...' : 'Save role'}
        </button>
      {/if}
      <div class="flex items-center">
        <input
          id="userBanned"
          type="checkbox"
          name="banned"
          bind:checked={editUserBanned}
          disabled={!data.isAdmin}
          class="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500 cursor-pointer"
        />
        <label
          for="userBanned"
          class="ml-2 text-sm font-medium text-gray-700 cursor-pointer"
        >
          Ban user
        </label>
      </div>

      <div class="text-sm text-gray-500">
        <p>
          <strong>Created:</strong>
          {user.createdAt
            ? new Date(user.createdAt).toLocaleString()
            : 'Unknown'}
        </p>
        <p>
          <strong>Last Updated:</strong>
          {user.updatedAt
            ? new Date(user.updatedAt).toLocaleString()
            : 'Unknown'}
        </p>
        {#if user.emailVerified}
          <p><strong>Email Verified:</strong> Yes</p>
        {/if}
      </div>

      <div class="border-t pt-6">
        <h3 class="text-lg font-semibold mb-4">Organizations</h3>
        {#if userOrganizations.length === 0}
          <p class="text-sm text-gray-500 italic">
            Not a member of any organizations
          </p>
        {:else}
          <div class="space-y-2">
            {#each userOrganizations as membership (membership.organization.slug)}
              {@const membershipOrganizationId = getOrganizationId(
                membership.organization.id
              )}
              <div
                class="flex items-center justify-between px-3 py-2 rounded border border-gray-200 hover:bg-gray-50 transition"
              >
                {#if data.canManageOrganizations || data.isCurrentUser}
                  <a
                    href={routes.organization(membershipOrganizationId)}
                    class="min-w-0"
                  >
                    <span class="block text-sm font-medium">
                      {membership.organization.name}
                    </span>
                    {#if membership.createdAt}
                      <span class="block text-xs text-gray-500">
                        Added {new Date(
                          membership.createdAt
                        ).toLocaleDateString()}
                      </span>
                    {/if}
                  </a>
                {:else}
                  <span class="text-sm font-medium"
                    >{membership.organization.name}</span
                  >
                {/if}
                <div class="flex items-center gap-2">
                  <span
                    class="text-xs px-2 py-0.5 rounded bg-gray-100 text-gray-600"
                    >{orgMemberRoleItems.find(
                      (item) => item.value === membership.userRole
                    )?.label ?? membership.userRole}</span
                  >
                  {#if data.canManageOrganizations}
                    <button
                      type="button"
                      onclick={() =>
                        removeFromOrganization(
                          membership.organization.id,
                          membership.organization.name
                        )}
                      class="text-xs text-red-600 hover:text-red-800 cursor-pointer disabled:opacity-50"
                      disabled={removingOrganizationId ===
                        membershipOrganizationId}
                    >
                      {removingOrganizationId === membershipOrganizationId
                        ? 'Removing...'
                        : 'Remove'}
                    </button>
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>

      {#if data.canManageOrganizations}
        <div class="border-t pt-6">
          <h3 class="text-lg font-semibold mb-4">Add to Organization</h3>
          <div class="space-y-4">
            <div>
              <label
                for="orgSelect"
                class="block text-sm font-medium text-gray-700 mb-2"
              >
                Select Organization
              </label>
              <Combobox.Root
                type="single"
                bind:value={selectedOrganizationId}
                items={organizationItems}
                onOpenChangeComplete={(open) => {
                  if (!open) organizationSearchValue = ''
                }}
              >
                <div class="relative">
                  <Combobox.Input
                    autocomplete="off"
                    id="orgSelect"
                    oninput={(event) =>
                      (organizationSearchValue = event.currentTarget.value)}
                    class="w-full px-3 py-2 pr-9 border border-gray-300 rounded bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
                    placeholder="Search organizations"
                    aria-label="Search organizations"
                  />
                  <Combobox.Trigger
                    class="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 text-xs disabled:opacity-50 cursor-pointer"
                    aria-label="Show organizations"
                  >
                    ▾
                  </Combobox.Trigger>
                </div>
                <Combobox.Portal>
                  <Combobox.Content
                    class="z-50 w-[var(--bits-combobox-anchor-width)] min-w-[var(--bits-combobox-anchor-width)] rounded-xl border border-gray-200 bg-white shadow-lg py-1 outline-none"
                    sideOffset={4}
                  >
                    <Combobox.Viewport class="max-h-72 overflow-y-auto">
                      {#if filteredOrganizationItems.length === 0}
                        <div class="px-3 py-2 text-sm text-gray-500">
                          No organizations found.
                        </div>
                      {:else}
                        {#each filteredOrganizationItems as organization (organization.value)}
                          <Combobox.Item
                            value={organization.value}
                            label={organization.label}
                            disabled={organization.isMember}
                            class="flex items-center gap-2 px-3 py-2 text-sm text-gray-700 cursor-pointer select-none outline-none hover:bg-gray-50 data-[highlighted]:bg-gray-50 data-[state=checked]:text-blue-600 data-[state=checked]:font-medium data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[disabled]:hover:bg-white"
                          >
                            {#snippet children({ selected })}
                              <span class="min-w-0 flex-1 truncate">
                                {organization.name}
                              </span>
                              {#if organization.isMember}
                                <span class="shrink-0 text-xs text-gray-400">
                                  Member
                                </span>
                              {:else if selected}
                                <span class="shrink-0 text-xs text-blue-600">
                                  Selected
                                </span>
                              {/if}
                            {/snippet}
                          </Combobox.Item>
                        {/each}
                      {/if}
                    </Combobox.Viewport>
                  </Combobox.Content>
                </Combobox.Portal>
              </Combobox.Root>
            </div>
            <div>
              <label
                for="orgRole"
                class="block text-sm font-medium text-gray-700 mb-2"
              >
                Role in Organization
              </label>
              <AppSelect
                id="orgRole"
                bind:value={selectedOrganizationRole}
                items={orgMemberRoleItems}
              />
            </div>
            <button
              type="button"
              onclick={addToOrganization}
              class="w-full px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700 transition disabled:opacity-50 cursor-pointer"
              disabled={!selectedOrganizationId || isAddingToOrganization}
            >
              {isAddingToOrganization ? 'Adding...' : 'Add to Organization'}
            </button>
          </div>
        </div>
      {/if}
    </div>

    {#if data.canEditProfile}
      <div class="flex gap-3 justify-end mt-8 pt-6 border-t">
        <button
          type="button"
          onclick={cancel}
          class="px-4 py-2 bg-gray-200 text-gray-800 rounded hover:bg-gray-300 transition cursor-pointer"
          disabled={!!updateUserForm.pending}
        >
          Cancel
        </button>
        <button
          type="submit"
          class="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 transition disabled:opacity-50 cursor-pointer"
          disabled={!editUserEmail || !!updateUserForm.pending}
        >
          {updateUserForm.pending ? 'Updating...' : 'Update User'}
        </button>
      </div>
    {/if}
  </form>

  {#if data.isCurrentUser}
    {#if data.isAdmin}
      <UserLists lists={data.lists} />
    {/if}

    <div class="bg-white rounded-lg shadow p-6">
      <h2 class="text-xl font-semibold mb-4">Session Information</h2>
      <div class="space-y-3">
        <div>
          <div class="text-sm font-medium text-gray-500">Session ID</div>
          <p class="text-sm font-mono text-gray-600">
            {data.session?.session?.id || 'N/A'}
          </p>
        </div>
        <div>
          <div class="text-sm font-medium text-gray-500">Expires At</div>
          <p class="text-lg">
            {data.session?.session?.expiresAt
              ? new Date(data.session.session.expiresAt).toLocaleString()
              : 'N/A'}
          </p>
        </div>
      </div>
    </div>
  {/if}
</div>
