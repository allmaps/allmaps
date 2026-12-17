<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- links use resolved routes */
  import './layout.css'
  import '@allmaps/ui/css/fonts.css'

  import { onNavigate } from '$app/navigation'
  import { navigating, page } from '$app/state'

  import { routes } from '$lib/routes.js'
  import favicon from '$lib/assets/favicon.png'

  import { Logo, PageLoadingBar } from '@allmaps/ui'

  import ConsoleUserMenu from '$lib/components/ConsoleUserMenu.svelte'
  import DotsPattern from '$lib/components/DotsPattern.svelte'

  import type { Snippet } from 'svelte'

  type Props = {
    children: Snippet
  }

  let { children: pageChildren }: Props = $props()

  onNavigate((navigation) => {
    if (
      navigation.from?.url.pathname === navigation.to?.url.pathname ||
      !document.startViewTransition ||
      document.visibilityState !== 'visible' ||
      navigation.willUnload
    ) {
      return
    }

    return new Promise<void>((resolve) => {
      try {
        const transition = document.startViewTransition(async () => {
          resolve()
          await navigation.complete
        })

        transition.ready.catch(() => {})
        transition.updateCallbackDone.catch(() => {})
        transition.finished.catch(() => {})
      } catch {
        resolve()
      }
    })
  })

  const title = 'Allmaps Console'
  const description =
    'Manage your Allmaps profile, import maps and explore statistics for maps, images and IIIF manifests.'
  const imageAlt =
    'Allmaps Console with charts and a map of Lynn atlas sheets shaded by ground control point count.'
  const homeUrl = $derived(new URL('/', page.url).href)
  const imageUrl = $derived(new URL('/allmaps-console.jpg', page.url).href)

  const showNavigation = $derived(
    page.data.session?.user && page.data.canViewOrganizations
  )
</script>

<svelte:head>
  <link rel="icon" href={favicon} />
  <title>{title}</title>
  <meta name="description" content={description} />
  <link rel="canonical" href={homeUrl} />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={description} />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content={title} />
  <meta property="og:locale" content="en_US" />
  <meta property="og:url" content={homeUrl} />
  <meta property="og:image" content={imageUrl} />
  {#if imageUrl.startsWith('https:')}
    <meta property="og:image:secure_url" content={imageUrl} />
  {/if}
  <meta property="og:image:type" content="image/jpeg" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content={imageAlt} />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content={title} />
  <meta name="twitter:description" content={description} />
  <meta name="twitter:image" content={imageUrl} />
  <meta name="twitter:image:alt" content={imageAlt} />
</svelte:head>

{#snippet menuLink(label: string, href: string, current: boolean)}
  <a
    {href}
    aria-current={current ? 'page' : undefined}
    class="flex min-h-11 items-center font-sans text-sm font-medium whitespace-nowrap text-gray-700 hover:text-pink aria-[current=page]:text-black aria-[current=page]:underline aria-[current=page]:decoration-pink aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-8 @max-[22rem]:text-[0.8125rem]"
    >{label}</a
  >
{/snippet}

<div class="min-h-screen bg-gray-100 flex flex-col h-screen">
  {#if navigating.to && navigating.from?.url.pathname !== navigating.to.url.pathname}
    <PageLoadingBar />
  {/if}
  <header class="@container sticky top-0 z-50 bg-white shadow-sm">
    <div
      class="grid grid-cols-[auto_1fr_auto] items-center gap-x-2 px-2 @max-[22rem]:gap-x-1 @max-[22rem]:px-1"
    >
      <a
        href={routes.home()}
        class="col-start-1 row-start-1 flex min-h-12 items-center gap-2 no-underline @max-[22rem]:gap-1"
      >
        <div class="w-8 @max-[22rem]:w-7"><Logo /></div>
        <span
          class="text-xl font-medium whitespace-nowrap @max-[22rem]:text-lg"
        >
          <span class="hidden @min-[40rem]:inline">Allmaps</span>
          <span class="font-light">Console</span>
        </span>
      </a>
      {#if showNavigation}
        <nav
          aria-label="Console"
          class={[
            'flex justify-end gap-2 self-stretch @max-[22rem]:gap-1 @min-[24rem]:gap-4 @min-[31rem]:gap-5',
            page.data.isImpersonating
              ? page.data.canListUsers
                ? '@max-[51rem]:col-span-full @max-[51rem]:row-start-2 @max-[51rem]:justify-evenly'
                : '@max-[32rem]:col-span-full @max-[32rem]:row-start-2 @max-[32rem]:justify-evenly'
              : page.data.canListUsers
                ? '@max-[36rem]:col-span-full @max-[36rem]:row-start-2 @max-[36rem]:justify-evenly'
                : page.data.canListOrganizations &&
                  '@max-[19rem]:col-span-full @max-[19rem]:row-start-2 @max-[19rem]:justify-evenly'
          ]}
        >
          {@render menuLink('Statistics', routes.home(), page.route.id === '/')}
          {#if page.data.canListUsers}
            {@render menuLink(
              'Users',
              routes.users(),
              !!page.route.id?.startsWith('/users') && !page.data.isCurrentUser
            )}
          {/if}
          {#if page.data.canListOrganizations}
            {@render menuLink(
              'Organizations',
              routes.organizations(),
              !!page.route.id?.startsWith('/organizations')
            )}
          {/if}
          {#if page.data.canViewDomains}
            {@render menuLink(
              'Domains',
              routes.domains(),
              page.route.id === '/domains'
            )}
          {/if}
          {#if page.data.canImportFromAnyDomain}
            {@render menuLink(
              'Import',
              routes.import(),
              page.route.id === '/import'
            )}
          {/if}
        </nav>
      {/if}
      <ConsoleUserMenu />
    </div>
  </header>
  <DotsPattern color="#d1d5db" opacity={0.9}>
    {@render pageChildren()}
  </DotsPattern>
</div>
