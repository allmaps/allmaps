<script lang="ts">
  import * as Tooltip from '@allmaps/ui/tooltip'
  import { resolve } from '$app/paths'
  import type { DirectoryBack } from '$lib/directory-navigation.js'
  import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon'
  import type { Snippet } from 'svelte'

  const labels = {
    '/': 'Statistics',
    '/users': 'Users',
    '/domains': 'Domains',
    '/organizations': 'Organizations',
    '/profile': 'Profile',
    '/profile/lists': 'Lists'
  }

  let {
    back,
    title,
    subtitle,
    children
  }: {
    back?: DirectoryBack | '/' | '/profile' | '/profile/lists'
    title: string
    subtitle?: string
    children?: Snippet
  } = $props()

  const target = $derived(
    typeof back === 'string' ? { path: back, href: resolve(back) } : back
  )
</script>

<div class="mb-8 flex flex-wrap items-center justify-between gap-3 font-sans">
  <div class="min-w-0 flex-[1_1_10rem] wrap-anywhere">
    <div
      class="relative flex min-h-(--allmaps-ui-control-height) items-center gap-2 pointer-coarse:min-h-11"
    >
      {#if target}
        {@const label = `Back to ${labels[target.path].toLowerCase()}`}
        <Tooltip.Root delay={200} type="label">
          <Tooltip.Trigger>
            {#snippet render({ props })}
              <a
                {...props}
                href={target.href}
                aria-label={label}
                class="flex size-9 shrink-0 items-center justify-center rounded-full text-gray-700 hover:bg-black/5 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-pink-600 pointer-coarse:size-11 lg:absolute lg:top-1/2 lg:right-full lg:mr-2 lg:-translate-y-1/2"
              >
                <ArrowLeftIcon
                  class="size-5"
                  weight="bold"
                  aria-hidden="true"
                />
              </a>
            {/snippet}
          </Tooltip.Trigger>
          <Tooltip.Content side="bottom">{label}</Tooltip.Content>
        </Tooltip.Root>
      {/if}
      <h1 class="min-w-0 text-3xl font-semibold">{title}</h1>
    </div>
    {#if subtitle}
      <p
        class={[
          'mt-1 font-mono text-sm text-gray-500',
          back && 'max-lg:ps-11 pointer-coarse:max-lg:ps-13'
        ]}
      >
        {subtitle}
      </p>
    {/if}
  </div>
  {@render children?.()}
</div>
