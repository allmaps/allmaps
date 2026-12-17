<script lang="ts">
  import { Button, type ButtonProps } from '@allmaps/ui/button'
  import * as Dialog from '@allmaps/ui/dialog'
  import ArrowUUpLeftIcon from 'phosphor-svelte/lib/ArrowUUpLeftIcon'
  import GhostIcon from 'phosphor-svelte/lib/GhostIcon'
  import { authClient } from '$lib/auth-client.js'
  import { getUserId } from '$lib/organizations.js'
  import { routes } from '$lib/routes.js'
  import type { ConsoleUser } from '$lib/types.js'

  type DialogButton = { props: Extract<ButtonProps, { href?: never }> }

  let { target }: { target?: ConsoleUser } = $props()
  let pending = $state(false)
  let error = $state('')

  async function switchAccount() {
    if (pending) return

    pending = true
    error = ''
    try {
      const result = target
        ? await authClient.admin.impersonateUser({
            userId: getUserId(target.id)
          })
        : await authClient.admin.stopImpersonating()
      if (result.error) {
        error = result.error.message || 'Could not switch accounts.'
        pending = false
        return
      }
      // Discard all page data and navigation state from the previous account.
      window.location.replace(routes.home())
    } catch {
      error = 'Could not switch accounts. Reload the page and try again.'
      pending = false
    }
  }
</script>

<div class="flex flex-wrap items-center gap-2 font-sans text-sm">
  {#if target}
    {@const name = target.name || target.email || target.id}
    {#snippet ghostIcon()}
      <GhostIcon size={16} weight="bold" />
    {/snippet}
    <Dialog.Root
      dismissible={!pending}
      onOpenChange={(open: boolean) => {
        if (open) error = ''
      }}
    >
      <Dialog.Trigger>
        {#snippet child({ props }: DialogButton)}
          <Button
            {...props}
            type="button"
            icon={ghostIcon}
            title="Impersonate"
            class="max-sm:w-(--allmaps-ui-control-height) max-sm:px-0"
          >
            <span class="max-sm:sr-only">Impersonate</span>
          </Button>
        {/snippet}
      </Dialog.Trigger>
      <Dialog.Content
        class="max-h-[calc(100dvh-2rem)] overflow-y-auto font-sans sm:max-w-md"
        showCloseButton={false}
      >
        <Dialog.Header class="gap-2 text-start">
          <Dialog.Title class="leading-snug wrap-anywhere"
            >Impersonate {name}?</Dialog.Title
          >
          <Dialog.Description class="leading-relaxed text-gray-800">
            You’ll be signed in to this account for up to 15 minutes across all
            Allmaps tabs. Any changes you make will be saved.
          </Dialog.Description>
        </Dialog.Header>
        {#if error}
          <p role="alert" class="wrap-anywhere text-sm text-red-700">{error}</p>
        {/if}
        <Dialog.Footer>
          <Dialog.Close disabled={pending}>
            {#snippet child({ props }: DialogButton)}
              <Button {...props} type="button">Cancel</Button>
            {/snippet}
          </Dialog.Close>
          <Button
            type="button"
            variant="primary"
            icon={ghostIcon}
            loading={pending}
            data-agent-confirm={`Sign in as ${name} in all Allmaps tabs for up to 15 minutes`}
            onclick={switchAccount}
          >
            {pending ? 'Switching…' : 'Impersonate'}
          </Button>
        </Dialog.Footer>
      </Dialog.Content>
    </Dialog.Root>
  {:else}
    <Button
      type="button"
      variant="ghost"
      iconOnly
      class="size-7 min-h-7 p-1 text-yellow-900"
      aria-label="Return to my account"
      title="Return to my account"
      loading={pending}
      onclick={switchAccount}
    >
      {#snippet icon()}
        <ArrowUUpLeftIcon size={16} weight="bold" />
      {/snippet}
    </Button>
    {#if error}
      <p
        role="alert"
        class="absolute top-full right-2 max-w-full rounded-md bg-white p-2 text-red-700 shadow"
      >
        {error}
      </p>
    {/if}
  {/if}
</div>
