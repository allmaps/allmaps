<script lang="ts">
  import { getOrganizationId } from '$lib/organizations.js'
  import { routes } from '$lib/routes.js'
  import type { ConsoleUser } from '$lib/types.js'

  let { user }: { user: ConsoleUser } = $props()
  const memberships = $derived(user.organizations ?? [])
  const initial = $derived(
    (user.name?.trim() || user.email || '?').slice(0, 1).toUpperCase()
  )
</script>

<section class="mx-auto max-w-xl font-sans" aria-labelledby="profile-title">
  <h1 id="profile-title" class="mb-6 text-3xl font-semibold">My profile</h1>
  <div class="rounded-xl border border-gray-200 bg-white px-6 sm:px-8">
    <div class="flex items-center gap-4 py-6">
      {#if user.image}
        <img
          src={user.image}
          alt=""
          class="size-16 shrink-0 rounded-full object-cover"
        />
      {:else}
        <span
          aria-hidden="true"
          class="grid size-16 shrink-0 place-items-center rounded-full bg-blue-50 text-2xl font-semibold text-blue-700"
          >{initial}</span
        >
      {/if}
      <div class="min-w-0">
        {#if user.name}
          <p class="text-xl font-semibold break-words">{user.name}</p>
        {/if}
        {#if user.email}
          <p class="break-all text-gray-600">{user.email}</p>
        {/if}
      </div>
    </div>
    {#if user.createdAt}
      <dl
        class="flex flex-wrap justify-between gap-2 border-t border-gray-100 py-5 text-sm"
      >
        <dt class="text-gray-600">Joined Allmaps</dt>
        <dd class="font-medium">
          {new Date(user.createdAt).toLocaleDateString('en', {
            dateStyle: 'long',
            timeZone: 'UTC'
          })}
        </dd>
      </dl>
    {/if}
    {#if memberships.length}
      <div class="border-t border-gray-100 py-5">
        <h2 class="mb-3 text-sm text-gray-600">Organizations</h2>
        <ul class="space-y-3">
          {#each memberships as { organization, userRole } (organization.id)}
            <li class="flex items-center justify-between gap-3">
              <a
                class="font-medium hover:text-pink hover:underline"
                href={routes.organization(getOrganizationId(organization.id))}
                >{organization.name}</a
              >
              <span class="text-sm text-gray-600 capitalize">{userRole}</span>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  </div>
</section>
