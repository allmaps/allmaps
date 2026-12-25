<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- resource links are external */
  import { Button } from '@allmaps/ui/button'
  import { Input } from '@allmaps/ui/input'
  import { goto, invalidateAll } from '$app/navigation'
  import * as Combobox from '@allmaps/ui/combobox'

  import MapImport from '$lib/components/MapImport.svelte'
  import AppSelect from '$lib/components/AppSelect.svelte'
  import { organizationPlanItems } from '$lib/organization-plans.js'
  import { submitRemoteFormWithoutReset } from '$lib/remote-form.js'
  import { orgMemberRoleItems } from '$lib/select-items'
  import { getUserId } from '$lib/organizations.js'
  import DetailHeading from '$lib/components/DetailHeading.svelte'
  import { directoryBack } from '$lib/directory-navigation.js'
  import { routes } from '$lib/routes.js'
  import {
    addOrganizationMember,
    deleteOrganization as deleteOrganizationCommand,
    removeOrganizationMember,
    updateOrganizationForm,
    updateOrganizationMemberRole
  } from '../organizations.remote.js'
  import { getUsers } from '../../users/users.remote.js'
  import type { OrganizationPlan } from '$lib/organization-plans.js'
  import type { ConsoleUser } from '$lib/types.js'
  import type { PageProps } from './$types.js'

  let { data }: PageProps = $props()
  const back = $derived(
    data.canListOrganizations
      ? directoryBack('/organizations', data.canViewDomains)
      : undefined
  )
  const returnTo = $derived(back?.href ?? routes.home())
  const organizationId = $derived(data.organizationId)
  const organization = $derived(data.organization)

  let editOrgName = $derived(organization.name)
  let editOrgSlug = $derived(organization.slug)
  let editLogo = $derived(organization.logo ?? '')
  let editHomepage = $derived(organization.homepage ?? '')
  let editPlan = $derived<OrganizationPlan | ''>(organization.plan ?? '')
  let editDisplayCollections = $derived(organization.displayCollections)
  let editLocation = $derived(
    organization.location
      ? [
          organization.location.coordinates[1],
          organization.location.coordinates[0]
        ].join(', ')
      : ''
  )
  let editDomains = $derived<string[]>([...(organization.domains ?? [])])
  let error = $state<string | null>(null)
  let logoPreviewFailed = $state(false)

  let showAddMemberModal = $state(false)
  let newMemberEmail = $state<string | null>(null)
  let newMemberRole = $state<'owner' | 'member'>('member')
  let users = $state<Pick<ConsoleUser, 'name' | 'email'>[]>([])
  let isLoadingUsers = $state(false)
  let usersLoadError = $state<unknown>(null)
  let isAddingMember = $state(false)

  let removingMemberId = $state<string | null>(null)
  let updatingRoleId = $state<string | null>(null)

  let showDeleteModal = $state(false)
  let deleteConfirmName = $state('')
  let isDeleting = $state(false)

  const slugPattern = String.raw`^[a-z](?:[a-z0-9\-]*[a-z0-9])?$`
  const organizationApiUrl = $derived(
    `${data.env.PUBLIC_REST_BASE_URL}/organizations/${organizationId}`
  )
  const organizationResourceLinks = $derived([
    {
      label: 'ID',
      href: organizationApiUrl
    },
    {
      label: 'Images',
      href: `${organizationApiUrl}/images`
    },
    {
      label: 'Canvases',
      href: `${organizationApiUrl}/canvases`
    },
    {
      label: 'Manifests',
      href: `${organizationApiUrl}/manifests`
    },
    {
      label: 'Images without georeference',
      href: `${organizationApiUrl}/images?georeferenced=false`
    },
    {
      label: 'Georeferenced images',
      href: `${organizationApiUrl}/images?georeferenced=true`
    }
  ])
  const members = $derived(organization.users ?? [])
  const memberEmailSet = $derived(
    new Set(members.map((member) => member.user.email))
  )
  const userItems = $derived(
    users
      .flatMap(({ name, email }) =>
        email
          ? [
              {
                value: email,
                label: name || email,
                keywords: [email],
                disabled: memberEmailSet.has(email)
              }
            ]
          : []
      )
      .sort((a, b) => a.label.localeCompare(b.label))
  )

  function getHttpUrl(value: string) {
    try {
      const url = new URL(value.trim())

      return url.protocol === 'http:' || url.protocol === 'https:'
        ? url.toString()
        : null
    } catch {
      return null
    }
  }

  const logoPreviewUrl = $derived(getHttpUrl(editLogo))

  $effect.pre(() => {
    void logoPreviewUrl
    logoPreviewFailed = false
  })

  $effect.pre(() => {
    // Reset transient UI state when navigating between organization routes.
    void organizationId
    error = null
    showAddMemberModal = false
    newMemberEmail = null
    newMemberRole = 'member'
    users = []
    isLoadingUsers = false
    usersLoadError = null
    isAddingMember = false
    removingMemberId = null
    updatingRoleId = null
    showDeleteModal = false
    deleteConfirmName = ''
    isDeleting = false
  })

  async function deleteOrganization() {
    isDeleting = true
    error = null

    try {
      await deleteOrganizationCommand(organizationId)

      await goto(returnTo)
    } catch (err) {
      error =
        err instanceof Error ? err.message : 'Failed to delete organization'
    } finally {
      isDeleting = false
      showDeleteModal = false
    }
  }

  async function loadUsers() {
    if (users.length || isLoadingUsers) {
      return
    }

    isLoadingUsers = true
    usersLoadError = null

    try {
      users = await getUsers()
    } catch (loadUsersError) {
      usersLoadError = loadUsersError
    } finally {
      isLoadingUsers = false
    }
  }

  function openAddMemberModal() {
    showAddMemberModal = true
    if (data.isAdmin) void loadUsers()
  }

  function resetAddMemberModal() {
    showAddMemberModal = false
    newMemberEmail = null
    newMemberRole = 'member'
  }

  async function addMember() {
    if (!newMemberEmail) {
      return
    }

    isAddingMember = true
    error = null
    try {
      await addOrganizationMember({
        organizationId,
        email: newMemberEmail,
        role: newMemberRole
      })

      await invalidateAll()
      resetAddMemberModal()
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to add member'
    } finally {
      isAddingMember = false
    }
  }

  async function removeMember(userId: string, email: string) {
    if (
      !confirm(
        `Are you sure you want to remove ${email} from this organization?`
      )
    ) {
      return
    }

    removingMemberId = email
    error = null
    try {
      await removeOrganizationMember({ organizationId, userId })
      await invalidateAll()
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to remove member'
    } finally {
      removingMemberId = null
    }
  }

  async function updateMemberRole(userId: string, role: 'owner' | 'member') {
    updatingRoleId = userId
    error = null
    try {
      await updateOrganizationMemberRole({ organizationId, userId, role })
      await invalidateAll()
    } catch (err) {
      error =
        err instanceof Error ? err.message : 'Failed to update member role'
    } finally {
      updatingRoleId = null
    }
  }

  function cancel() {
    void goto(returnTo)
  }
</script>

<div class="max-w-3xl mx-auto px-4 py-8">
  <DetailHeading back={back ?? '/'} title={editOrgName || 'Organization'} />

  {#if error}
    <div
      class="mb-4 px-4 py-3 bg-red-100 text-red-700 rounded-lg border border-red-200 font-sans text-sm"
    >
      {error}
    </div>
  {/if}

  <form
    {...updateOrganizationForm.enhance(submitRemoteFormWithoutReset)}
    class="bg-white rounded-lg shadow p-6"
  >
    <input type="hidden" name="returnTo" value={returnTo} />
    <input type="hidden" name="organizationId" value={organizationId} />
    {#if data.permissions.canChangeDomains}
      <input type="hidden" name="domains" value={editDomains.join('\n')} />
    {/if}
    <div class="space-y-6">
      <div>
        <label
          for="orgName"
          class="block text-sm font-medium text-gray-700 mb-2"
        >
          Organization Name
        </label>
        <Input
          id="orgName"
          type="text"
          name="name"
          disabled={!data.permissions.canUpdate}
          bind:value={editOrgName}
          required
          placeholder="Organization name"
        />
      </div>

      <div>
        <label
          for="orgSlug"
          class="block text-sm font-medium text-gray-700 mb-2"
        >
          URL-friendly identifier
        </label>
        <Input
          id="orgSlug"
          type="text"
          name="slug"
          disabled={!data.permissions.canChangeSlug}
          bind:value={editOrgSlug}
          required
          pattern={slugPattern}
          placeholder="organization-name"
        />
      </div>

      <div>
        <label
          for="orgHomepage"
          class="block text-sm font-medium text-gray-700 mb-2"
        >
          Homepage
        </label>
        <Input
          id="orgHomepage"
          type="url"
          name="homepage"
          disabled={!data.permissions.canUpdate}
          bind:value={editHomepage}
          placeholder="https://example.com"
        />
      </div>

      <div>
        <label
          for="orgLogo"
          class="block text-sm font-medium text-gray-700 mb-2"
        >
          Logo URL
        </label>
        <Input
          id="orgLogo"
          type="url"
          name="logo"
          disabled={!data.permissions.canUpdate}
          bind:value={editLogo}
          pattern="https?://.*"
          placeholder="https://example.com/logo.svg"
        />

        {#if logoPreviewUrl && !logoPreviewFailed}
          <div
            class="mt-3 flex min-h-24 items-center justify-center rounded border border-gray-200 bg-gray-50 p-4"
          >
            <img
              src={logoPreviewUrl}
              alt={`${editOrgName || 'Organization'} logo preview`}
              class="max-h-32 max-w-full object-contain"
              loading="lazy"
              referrerpolicy="no-referrer"
              onerror={() => (logoPreviewFailed = true)}
            />
          </div>
        {:else if logoPreviewUrl && logoPreviewFailed}
          <p class="mt-2 text-sm text-red-600">
            The logo could not be loaded from this URL.
          </p>
        {:else if editLogo.trim()}
          <p class="mt-2 text-sm text-red-600">
            Enter an absolute URL starting with http:// or https://.
          </p>
        {/if}
      </div>

      <div>
        <label
          for="orgPlan"
          class="block text-sm font-medium text-gray-700 mb-2"
        >
          Plan
        </label>
        {#if data.permissions.canChangePlan}
          <AppSelect
            id="orgPlan"
            bind:value={editPlan}
            items={organizationPlanItems}
          />
          <input type="hidden" name="plan" value={editPlan} />
        {:else}
          <p>
            {organizationPlanItems.find((item) => item.value === editPlan)
              ?.label ?? 'No plan'}
          </p>
        {/if}
      </div>

      {#if data.permissions.canChangeDisplayCollections}
        <input
          type="hidden"
          name="displayCollections"
          value={String(editDisplayCollections)}
        />
      {/if}
      <label class="flex items-start gap-3">
        <input
          type="checkbox"
          disabled={!data.permissions.canChangeDisplayCollections}
          bind:checked={editDisplayCollections}
          class="mt-1 size-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
        />
        <span>
          <span class="block text-sm font-medium text-gray-700">
            Display collections across Allmaps
          </span>
          <span class="block text-sm text-gray-500">
            Include this organization's collections in public discovery views.
          </span>
        </span>
      </label>

      <div>
        <label
          for="orgLocation"
          class="block text-sm font-medium text-gray-700 mb-2"
        >
          Location
        </label>
        <Input
          id="orgLocation"
          type="text"
          inputmode="decimal"
          name="location"
          disabled={!data.permissions.canUpdate}
          bind:value={editLocation}
          placeholder="Latitude, longitude"
        />
      </div>

      <div>
        <p class="block text-sm font-medium text-gray-700 mb-2">Domains</p>
        {#if data.permissions.canChangeDomains}
          <div class="space-y-2">
            {#each editDomains as editDomain, i (i)}
              <div class="flex gap-2">
                <Input
                  type="text"
                  bind:value={
                    () => editDomain,
                    (value) =>
                      (editDomains = editDomains.map((domain, domainIndex) =>
                        domainIndex === i ? value : domain
                      ))
                  }
                  class="flex-1"
                  aria-label={`Domain ${i + 1}`}
                  placeholder="example.com"
                />
                <Button
                  type="button"
                  onclick={() =>
                    (editDomains = editDomains.filter((_, j) => j !== i))}
                  variant="destructive"
                >
                  Remove
                </Button>
              </div>
            {/each}
            <Button
              type="button"
              onclick={() => (editDomains = [...editDomains, ''])}
            >
              + Add domain
            </Button>
          </div>
        {:else}
          <p>{organization.domains.join(', ') || 'No domains'}</p>
        {/if}
      </div>

      {#if data.permissions.canUpdate}
        <div class="flex flex-wrap gap-3 justify-between mt-8 pt-6 border-t">
          {#if data.permissions.canDelete}
            <Button
              type="button"
              onclick={() => (showDeleteModal = true)}
              variant="destructive"
              disabled={!!updateOrganizationForm.pending}
            >
              Delete Organization
            </Button>
          {/if}
          <div class="flex flex-wrap gap-3">
            <Button
              type="button"
              onclick={cancel}
              disabled={!!updateOrganizationForm.pending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={!editOrgName ||
                !editOrgSlug ||
                !!updateOrganizationForm.pending}
            >
              {updateOrganizationForm.pending
                ? 'Updating...'
                : 'Update Organization'}
            </Button>
          </div>
        </div>
      {/if}
    </div>
  </form>

  {#if data.canImportFromAnyDomain || (data.permissions.canUpdate && organization.plan)}
    <div class="mt-6">
      {#key organizationId}
        <MapImport
          {organizationId}
          domains={data.canImportFromAnyDomain
            ? undefined
            : organization.domains}
          annotationsBaseUrl={data.env.PUBLIC_ANNOTATIONS_BASE_URL}
          viewerBaseUrl={data.env.PUBLIC_VIEWER_BASE_URL}
        />
      {/key}
    </div>
  {/if}

  <div class="bg-white rounded-lg shadow p-6 mt-6">
    <div class="space-y-4 mb-8">
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <tbody class="divide-y divide-gray-100">
            {#each organizationResourceLinks as resourceLink (resourceLink.href)}
              <tr>
                <th class="w-48 py-2 pr-4 text-left font-medium text-gray-500"
                  >{resourceLink.label}</th
                >
                <td class="py-2">
                  <a
                    href={resourceLink.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="font-mono text-blue-600 hover:underline break-all"
                    >{resourceLink.href}</a
                  >
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <div>
        <span class="text-sm font-medium text-gray-500">Created:</span>
        <p class="text-gray-900">
          {new Date(organization.createdAt).toLocaleDateString()}
        </p>
      </div>
    </div>

    <div class="border-t pt-6">
      <div class="flex justify-between items-center mb-4">
        <h3 class="text-xl font-semibold">Members ({members.length})</h3>
        {#if data.permissions.canManageMembers}
          <Button onclick={openAddMemberModal} variant="primary">
            Add Member
          </Button>
        {/if}
      </div>

      {#if members.length === 0}
        <p class="text-gray-500 italic">No members yet</p>
      {:else}
        <div class="overflow-x-auto">
          <table class="w-full">
            <thead class="bg-gray-50 border-b">
              <tr>
                <th
                  class="px-4 py-3 text-left text-sm font-medium text-gray-700"
                  >Name</th
                >
                <th
                  class="px-4 py-3 text-left text-sm font-medium text-gray-700"
                  >Email</th
                >
                <th
                  class="px-4 py-3 text-left text-sm font-medium text-gray-700"
                  >Role</th
                >
                <th
                  class="px-4 py-3 text-left text-sm font-medium text-gray-700"
                  >Joined</th
                >
                <th
                  class="px-4 py-3 text-right text-sm font-medium text-gray-700"
                  >Actions</th
                >
              </tr>
            </thead>
            <tbody class="divide-y">
              {#each members as member (member.user.id)}
                <tr class="hover:bg-gray-50">
                  <td class="px-4 py-3 text-sm">
                    {#if data.isAdmin}
                      <a
                        href={routes.user(getUserId(member.user.id))}
                        class="text-blue-600 hover:underline"
                        >{member.user.name || '—'}</a
                      >
                    {:else}
                      <span>{member.user.name || '—'}</span>
                    {/if}
                  </td>
                  <td class="px-4 py-3 text-sm">{member.user.email}</td>
                  <td class="px-4 py-3 text-sm">
                    {#if data.permissions.canAssignOwner}
                      <AppSelect
                        aria-label={`Role for ${member.user.name || member.user.email}`}
                        value={member.role}
                        items={orgMemberRoleItems}
                        disabled={updatingRoleId === getUserId(member.user.id)}
                        onchange={(role) =>
                          updateMemberRole(
                            getUserId(member.user.id),
                            role as 'owner' | 'member'
                          )}
                        class="min-w-36"
                      />
                    {:else}
                      {orgMemberRoleItems.find(
                        (item) => item.value === member.role
                      )?.label ?? member.role}
                    {/if}
                  </td>
                  <td class="px-4 py-3 text-sm text-gray-600">
                    {new Date(member.createdAt).toLocaleDateString()}
                  </td>
                  <td class="px-4 py-3 text-sm text-right">
                    {#if data.permissions.canManageMembers && (member.role !== 'owner' || data.permissions.canAssignOwner)}
                      <Button
                        onclick={() =>
                          removeMember(
                            getUserId(member.user.id),
                            member.user.email
                          )}
                        variant="destructive"
                        disabled={removingMemberId === member.user.email}
                      >
                        {removingMemberId === member.user.email
                          ? 'Removing...'
                          : 'Remove'}
                      </Button>
                    {/if}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>
  </div>
</div>

{#if showDeleteModal && data.permissions.canDelete}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50"
    onclick={(e) => {
      if (e.target === e.currentTarget) {
        showDeleteModal = false
        deleteConfirmName = ''
      }
    }}
  >
    <div class="bg-white rounded-lg shadow-xl max-w-md w-full p-6">
      <h3 class="text-xl font-bold mb-2">Delete Organization</h3>
      <p class="text-gray-600 mb-4">
        This action cannot be undone. Type <strong>{editOrgName}</strong> to confirm.
      </p>

      <Input
        type="text"
        bind:value={deleteConfirmName}
        class="mb-6"
        aria-label="Confirm organization name"
        placeholder={editOrgName}
      />

      <div class="flex flex-wrap gap-3 justify-end">
        <Button
          onclick={() => {
            showDeleteModal = false
            deleteConfirmName = ''
          }}
          disabled={isDeleting}
        >
          Cancel
        </Button>
        <Button
          onclick={deleteOrganization}
          variant="destructive"
          disabled={deleteConfirmName !== editOrgName || isDeleting}
        >
          {isDeleting ? 'Deleting...' : 'Delete Organization'}
        </Button>
      </div>
    </div>
  </div>
{/if}

{#if showAddMemberModal && data.permissions.canManageMembers}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50"
    onclick={(e) => {
      if (e.target === e.currentTarget) resetAddMemberModal()
    }}
  >
    <div class="bg-white rounded-lg shadow-xl max-w-lg w-full p-6">
      <h3 class="text-xl font-bold mb-4">Add Member</h3>

      <div class="space-y-4">
        <div>
          <label
            for="memberUser"
            class="block text-sm font-medium text-gray-700 mb-2"
          >
            User
          </label>
          {#if data.isAdmin}
            <Combobox.Root
              bind:value={newMemberEmail}
              items={userItems}
              status={isLoadingUsers
                ? 'loading'
                : usersLoadError
                  ? 'error'
                  : 'idle'}
            >
              <Combobox.Input
                id="memberUser"
                placeholder={isLoadingUsers
                  ? 'Loading users…'
                  : 'Search users by name or email'}
                triggerLabel="Show users"
              />
              <Combobox.Content
                empty="No users found."
                loading="Loading users…"
                error="Failed to load users."
              >
                {#snippet children(item)}
                  <span class="min-w-0 flex-1">
                    <span class="block truncate font-medium">{item.label}</span>
                    {#if item.label !== item.value}
                      <span class="block truncate text-xs text-gray-600"
                        >{item.value}</span
                      >
                    {/if}
                  </span>
                  {#if item.disabled}
                    <span class="shrink-0 text-xs">Member</span>
                  {/if}
                {/snippet}
              </Combobox.Content>
            </Combobox.Root>
          {:else}
            <Input
              id="memberUser"
              type="email"
              value={newMemberEmail ?? ''}
              onValueChange={(value) => (newMemberEmail = value)}
              placeholder="Email address of an existing Allmaps user"
            />
          {/if}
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
            bind:value={newMemberRole}
            items={data.permissions.canAssignOwner
              ? orgMemberRoleItems
              : orgMemberRoleItems.filter((item) => item.value === 'member')}
            disabled={!data.permissions.canAssignOwner}
          />
        </div>
      </div>

      <div class="flex flex-wrap gap-3 justify-end mt-6">
        <Button onclick={resetAddMemberModal} disabled={isAddingMember}>
          Cancel
        </Button>
        <Button
          onclick={addMember}
          variant="primary"
          disabled={!newMemberEmail || isAddingMember}
        >
          {isAddingMember ? 'Adding...' : 'Add Member'}
        </Button>
      </div>
    </div>
  </div>
{/if}
