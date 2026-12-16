<script lang="ts">
  import Profile from '$lib/components/Profile.svelte'
  import MapImport from '$lib/components/MapImport.svelte'
  import { routes } from '$lib/routes.js'

  import type { PageProps } from './$types.js'

  type BasicUser = {
    id: string
    name?: string
    email?: string
    role?: string
  }

  type SessionUser = {
    id: string
    name?: string | null
    email?: string | null
    role?: string | null
  }

  function toBasicUser(user: SessionUser): BasicUser {
    return {
      ...user,
      name: user.name ?? undefined,
      email: user.email ?? undefined,
      role: user.role ?? undefined
    }
  }

  let { data }: PageProps = $props()

  const getDisplayName = (user?: BasicUser) =>
    user?.name || user?.email || 'User'

  const user = $derived(
    data.session?.user ? toBasicUser(data.session.user) : undefined
  )
  function getInitials(value: string) {
    return value
      .split(/[\s@._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('')
  }
</script>

<div class="mx-auto max-w-3xl px-4 py-12 sm:px-6">
  {#if !user}
    <div class="flex items-center justify-center min-h-[60vh]">
      <div class="text-center space-y-2">
        <p class="text-gray-500 font-sans">
          Sign in using the menu in the top right.
        </p>
      </div>
    </div>
  {:else if data.profile && !data.canViewOrganizations}
    <Profile user={data.profile} />
  {:else}
    {@const displayName = getDisplayName(user)}
    {@const initials = getInitials(displayName)}

    <div class="space-y-5">
      <!-- User card -->
      <a
        href={routes.profile()}
        class="group block rounded-xl border border-gray-200 bg-white p-5 transition hover:border-blue-400 hover:shadow-md"
      >
        <div class="flex items-center justify-between gap-4">
          <div class="flex items-center gap-4">
            <div
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-500 font-sans text-sm font-medium text-white"
            >
              {initials}
            </div>
            <div>
              <p class="font-sans font-medium text-black leading-tight">
                {displayName}
              </p>
              {#if user.name && user.email}
                <p class="text-sm text-gray-500 font-sans">{user.email}</p>
              {/if}
            </div>
          </div>

          <div class="flex items-center gap-3">
            <span
              class="rounded px-2 py-0.5 font-sans text-xs font-medium uppercase tracking-wide {data.isAdmin
                ? 'bg-pink-100 text-pink-700'
                : 'bg-gray-100 text-gray-600'}"
            >
              {data.isAdmin ? 'Allmaps admin' : user.role || 'user'}
            </span>
            <span class="text-gray-300 transition group-hover:text-blue-400"
              >→</span
            >
          </div>
        </div>
      </a>

      {#if data.canViewAllOrganizations}
        <div class="rounded-xl border border-gray-200 bg-white overflow-hidden">
          <div
            class="flex items-center gap-3 border-b border-gray-100 px-5 py-4"
          >
            <h2 class="font-sans font-medium text-black">
              Allmaps administration
            </h2>
            <span
              class="rounded bg-pink-100 px-2 py-0.5 font-sans text-xs font-medium uppercase tracking-wide text-pink-700"
            >
              {data.isAdmin ? 'Allmaps admin' : 'Collaborator'}
            </span>
          </div>

          <div
            class="grid sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-gray-100"
          >
            {#if data.canListUsers}
              <a
                href={routes.users()}
                class="group flex items-start justify-between gap-4 p-5 transition hover:bg-blue-50"
              >
                <div>
                  <h3 class="font-sans font-medium text-black">Users</h3>
                  <p class="mt-1 text-sm text-gray-500 font-sans">
                    {data.isAdmin
                      ? 'Manage accounts, roles, and profiles.'
                      : 'View user accounts and memberships.'}
                  </p>
                </div>
                <span
                  class="mt-0.5 shrink-0 text-gray-300 transition group-hover:text-blue-400"
                  >→</span
                >
              </a>
            {/if}

            <a
              href={routes.organizations()}
              class="group flex items-start justify-between gap-4 p-5 transition hover:bg-blue-50"
            >
              <div>
                <h3 class="font-sans font-medium text-black">Organizations</h3>
                <p class="mt-1 text-sm text-gray-500 font-sans">
                  {data.isAdmin
                    ? 'Edit settings, plans, and memberships.'
                    : 'Edit organization settings and memberships.'}
                </p>
              </div>
              <span
                class="mt-0.5 shrink-0 text-gray-300 transition group-hover:text-blue-400"
                >→</span
              >
            </a>
          </div>
        </div>

        {#if data.canImportFromAnyDomain}
          <MapImport
            allowAnnotations={data.isAdmin}
            annotationsBaseUrl={data.env.PUBLIC_ANNOTATIONS_BASE_URL}
            viewerBaseUrl={data.env.PUBLIC_VIEWER_BASE_URL}
          />
        {/if}
      {:else if data.canViewOrganizations}
        <a
          href={routes.organizations()}
          class="block rounded-xl border border-gray-200 bg-white p-5 transition hover:border-blue-400 hover:shadow-md"
        >
          <h2 class="font-sans font-medium text-black">Your organizations</h2>
          <p class="mt-1 text-sm text-gray-500">
            View your organizations, their settings, and members.
          </p>
        </a>
      {/if}
    </div>
  {/if}
</div>
