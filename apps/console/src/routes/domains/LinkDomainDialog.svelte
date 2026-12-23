<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { Button } from '@allmaps/ui/button'
  import { Input } from '@allmaps/ui/input'
  import * as Dialog from '@allmaps/ui/dialog'
  import * as Combobox from '@allmaps/ui/combobox'
  import PlusIcon from 'phosphor-svelte/lib/PlusIcon'
  import { organizationSlug } from '$lib/domains.js'
  import type { StatisticsScope } from '$lib/types.js'
  import { domainOrganizations, linkDomain } from './domains.remote.js'

  let {
    domain,
    canCreate,
    onlinked,
    onclose
  }: {
    domain: string
    canCreate: boolean
    onlinked: (domain: string, organization: StatisticsScope) => void
    onclose: () => void
  } = $props()

  const organizations = domainOrganizations()
  let open = $state(false)
  let creating = $state(false)
  let selected = $state<string | null>(null)
  let name = $state('')
  let editedSlug = $state<string>()
  const slug = $derived(editedSlug ?? organizationSlug(name))
  let pending = $state(false)
  let message = $state('')
  let nameInput = $state<HTMLInputElement | null>(null)
  let searchInput = $state<HTMLInputElement | null>(null)

  onMount(() => {
    open = true
  })

  async function changeMode(create: boolean) {
    message = ''
    creating = create
    await tick()
    if (creating) nameInput?.focus()
    else searchInput?.focus()
  }

  async function save(event: SubmitEvent) {
    event.preventDefault()
    if (pending) return
    const input = creating
      ? { domain, name: name.trim(), slug }
      : selected
        ? { domain, organizationId: selected }
        : null
    if (!input) return
    message = ''
    pending = true
    try {
      const result = await linkDomain(input)
      if (result.organization) {
        onlinked(domain, result.organization)
        open = false
      } else {
        message = result.error
      }
    } catch {
      message = 'Could not link the domain. Please try again.'
    } finally {
      pending = false
    }
  }
</script>

<Dialog.Root
  bind:open
  onOpenChange={(next: boolean, details: { cancel: () => void }) => {
    if (!next && pending) details.cancel()
  }}
  onOpenChangeComplete={(next: boolean) => {
    if (!next) onclose()
  }}
>
  <Dialog.Content
    class="font-sans"
    initialFocus="#domain-organization"
    showCloseButton={!pending}
  >
    <Dialog.Header class="gap-2 pe-8 text-start">
      <Dialog.Title
        >{creating ? 'Create organization' : 'Link organization'}</Dialog.Title
      >
      <Dialog.Description class="wrap-anywhere">{domain}</Dialog.Description>
    </Dialog.Header>

    <form class="grid gap-4 text-sm" onsubmit={save}>
      {#if creating}
        <div class="grid gap-1">
          <label class="font-medium" for="domain-name">Organization name</label>
          <Input
            id="domain-name"
            bind:ref={nameInput}
            bind:value={name}
            maxlength={255}
            required
            disabled={pending}
          />
        </div>
        <div class="grid gap-1">
          <label class="font-medium" for="domain-slug">Slug</label>
          <Input
            id="domain-slug"
            value={slug}
            onValueChange={(value) => (editedSlug = value)}
            pattern={String.raw`^[a-z](?:[a-z0-9\-]*[a-z0-9])?$`}
            required
            disabled={pending}
            aria-describedby="domain-slug-help"
          />
          <p id="domain-slug-help" class="text-xs text-gray-600">
            Start with a letter. Use lowercase letters, numbers and hyphens.
          </p>
        </div>
      {:else}
        <div class="grid min-w-0 gap-1">
          <label class="font-medium" for="domain-organization"
            >Organization</label
          >
          <Combobox.Root
            items={organizations.current ?? []}
            bind:value={selected}
            onQueryChange={(_, details) => {
              if (details.reason === 'input-change') selected = null
            }}
            disabled={pending}
            status={organizations.error
              ? 'error'
              : organizations.loading
                ? 'loading'
                : 'idle'}
          >
            <Combobox.Input
              id="domain-organization"
              bind:ref={searchInput}
              placeholder="Search by name, slug or domain"
              triggerLabel="Show organizations"
            />
            <Combobox.Content
              empty="No matching organizations"
              loading="Loading organizations…"
              error="Could not load organizations."
            >
              {#snippet children(item)}
                <span class="min-w-0">
                  <span class="block truncate font-medium">{item.label}</span>
                  <span class="block truncate text-xs text-gray-600"
                    >{item.keywords?.[0]}</span
                  >
                </span>
              {/snippet}
            </Combobox.Content>
          </Combobox.Root>
          {#if organizations.error}
            <button
              type="button"
              class="cursor-pointer justify-self-start underline"
              onclick={() => organizations.refresh()}
              >Retry loading organizations</button
            >
          {/if}
        </div>
        {#if canCreate}
          <button
            type="button"
            class="inline-flex cursor-pointer items-center gap-2 justify-self-start font-medium hover:text-pink-700"
            disabled={pending}
            onclick={() => changeMode(true)}
          >
            <PlusIcon size={16} weight="bold" aria-hidden="true" /> Create new organization
          </button>
        {/if}
      {/if}
      {#if message}
        <p role="alert" class="text-red-700">{message}</p>
      {/if}
      <Dialog.Footer class="border-t border-gray-200 pt-4">
        {#if creating}
          <Button
            type="button"
            variant="ghost"
            class="sm:me-auto"
            disabled={pending}
            onclick={() => changeMode(false)}>Back</Button
          >
        {/if}
        <Button type="button" disabled={pending} onclick={() => (open = false)}
          >Cancel</Button
        >
        <Button
          type="submit"
          variant="primary"
          loading={pending}
          disabled={pending || (creating ? !name.trim() || !slug : !selected)}
        >
          {creating ? 'Create and link' : 'Link domain'}
        </Button>
      </Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>
