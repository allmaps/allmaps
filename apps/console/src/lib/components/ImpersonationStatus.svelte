<script lang="ts">
  import GhostIcon from 'phosphor-svelte/lib/GhostIcon'
  import ImpersonationButton from './ImpersonationButton.svelte'

  let { name }: { name: string } = $props()

  const warning = 'Changes are saved to this account.'
</script>

<div
  class="flex h-7 min-w-0 items-center gap-1 rounded-md bg-yellow-100 pl-2 font-sans text-xs text-yellow-900"
>
  <p
    class="flex min-w-0 items-center gap-1"
    title={`Signed in as ${name}. ${warning}`}
  >
    <GhostIcon size={16} weight="bold" class="shrink-0" aria-hidden="true" />
    <span class="sr-only">Signed in as</span>
    <strong class="truncate">{name}</strong>
    <span class="sr-only">{warning}</span>
  </p>
  <ImpersonationButton />
</div>
