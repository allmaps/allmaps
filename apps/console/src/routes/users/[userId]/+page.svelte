<script lang="ts">
  import { Button } from '@allmaps/ui/button'
  import { Input } from '@allmaps/ui/input'
  import { page } from '$app/state'
  import { goto, invalidateAll } from '$app/navigation'
  import * as Combobox from '@allmaps/ui/combobox'

  import { getOrganizationId } from '$lib/organizations.js'
  import { submitRemoteFormWithoutReset } from '$lib/remote-form.js'
  import DetailHeading from '$lib/components/DetailHeading.svelte'
  import { directoryBack } from '$lib/directory-navigation.js'
  import { routes } from '$lib/routes.js'

  import ImpersonationButton from '$lib/components/ImpersonationButton.svelte'
  import UserLists from '$lib/components/UserLists.svelte'
  import AppSelect from '$lib/components/AppSelect.svelte'
  import { userRoleItems, orgMemberRoleItems } from '$lib/select-items'
  import {
    addOrganizationMember,
    removeOrganizationMember
  } from '../../organizations/organizations.remote.js'
  import { setUserRole, updateUserForm } from '../users.remote.js'

  import type { PageProps } from './$types'

  let { data }: PageProps = $props()
  const back = $derived(
    data.isCurrentUser && page.url.searchParams.get('from') !== 'users'
      ? undefined
      : directoryBack('/users')
  )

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
  let isChangingRole = $state(false)
  let selectedOrganizationId = $state<string | null>(null)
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
        disabled: userOrganizationIdSet.has(getOrganizationId(organization.id))
      }))
      .sort((firstOrganization, secondOrganization) =>
        firstOrganization.label.localeCompare(secondOrganization.label)
      )
  )
  $effect.pre(() => {
    // Reset transient UI state when navigating between user routes.
    void userId
    selectedOrganizationId = null
    selectedOrganizationRole = 'member'
    isChangingRole = false
    isAddingToOrganization = false
    removingOrganizationId = null
    error = null
  })

  async function changeRole() {
    if (!data.isAdmin) {
      return
    }
    if (!userId) {
      return
    }

    isChangingRole = true
    error = null

    try {
      await setUserRole({
        userId,
        role: editUserRole
      })
      await invalidateAll()
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to change role'
    } finally {
      isChangingRole = false
    }
  }

  async function addToOrganization() {
    if (!selectedOrganizationId || !data.isAdmin) {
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
      selectedOrganizationId = null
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
    if (!data.isAdmin || !userId) {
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

  function cancel() {
    void goto(back?.href ?? routes.home())
  }
</script>

<div class="max-w-3xl mx-auto px-4 py-8">
  <DetailHeading
    {back}
    title={data.isCurrentUser
      ? 'My profile'
      : user.name || user.email || 'User'}
  >
    {#if data.canImpersonateUser}
      <ImpersonationButton target={user} />
    {/if}
  </DetailHeading>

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
    <input type="hidden" name="returnTo" value={back?.href} />
    <input type="hidden" name="userId" value={userId} />
    <div class="space-y-6">
      <div>
        <label
          for="userName"
          class="block text-sm font-medium text-gray-700 mb-2"
        >
          Name
        </label>
        <Input
          id="userName"
          type="text"
          name="name"
          bind:value={editUserName}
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
        <Input
          id="userEmail"
          type="email"
          name="email"
          bind:value={editUserEmail}
          required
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
        <Input
          id="userSlug"
          type="text"
          name="slug"
          bind:value={editUserSlug}
          disabled={!data.isAdmin}
          pattern={slugPattern}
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
        <div class="flex gap-2">
          <AppSelect
            id="userRole"
            bind:value={editUserRole}
            items={userRoleItems}
            disabled={!data.isAdmin}
          />
          {#if data.isAdmin}
            <Button
              type="button"
              onclick={changeRole}
              disabled={isChangingRole ||
                editUserRole === (user.role || 'user')}
              variant="primary"
            >
              {isChangingRole ? 'Saving…' : 'Save'}
            </Button>
          {/if}
        </div>
      </div>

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
                class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded border border-gray-200 hover:bg-gray-50 transition"
              >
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
                <div class="flex items-center gap-2">
                  <span
                    class="text-xs px-2 py-0.5 rounded bg-gray-100 text-gray-600"
                    >{membership.userRole}</span
                  >
                  {#if data.isAdmin}
                    <Button
                      type="button"
                      onclick={() =>
                        removeFromOrganization(
                          membership.organization.id,
                          membership.organization.name
                        )}
                      variant="destructive"
                      disabled={removingOrganizationId ===
                        membershipOrganizationId}
                    >
                      {removingOrganizationId === membershipOrganizationId
                        ? 'Removing...'
                        : 'Remove'}
                    </Button>
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>

      {#if data.isAdmin}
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
                bind:value={selectedOrganizationId}
                items={organizationItems}
              >
                <Combobox.Input
                  id="orgSelect"
                  placeholder="Search organizations"
                  triggerLabel="Show organizations"
                />
                <Combobox.Content empty="No organizations found.">
                  {#snippet children(item)}
                    <span class="min-w-0 flex-1 truncate">{item.label}</span>
                    {#if item.disabled}
                      <span class="shrink-0 text-xs">Member</span>
                    {/if}
                  {/snippet}
                </Combobox.Content>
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
            <Button
              type="button"
              onclick={addToOrganization}
              variant="primary"
              class="w-full"
              disabled={!selectedOrganizationId || isAddingToOrganization}
            >
              {isAddingToOrganization ? 'Adding...' : 'Add to Organization'}
            </Button>
          </div>
        </div>
      {/if}
    </div>

    {#if data.isAdmin}
      <div class="flex flex-wrap gap-3 justify-end mt-8 pt-6 border-t">
        <Button
          type="button"
          onclick={cancel}
          disabled={!!updateUserForm.pending}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          disabled={!editUserEmail || !!updateUserForm.pending}
        >
          {updateUserForm.pending ? 'Updating...' : 'Update User'}
        </Button>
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
