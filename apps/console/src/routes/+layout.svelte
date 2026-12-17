<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- links use resolved routes */
  import './layout.css'
  import '@allmaps/ui/css/fonts.css'

  import { onNavigate } from '$app/navigation'
  import { navigating, page } from '$app/state'

  import { getUserId } from '$lib/organizations.js'
  import { routes } from '$lib/routes.js'
  import favicon from '$lib/assets/favicon.png'

  import { Header, PageLoadingBar } from '@allmaps/ui'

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

  const user = $derived(page.data.session?.user)
  const profileHome = $derived(
    !!page.data.profile && !page.data.canViewOrganizations
  )
  const isProfile = $derived(
    (profileHome && page.route.id === '/') ||
      page.route.id?.startsWith('/profile') ||
      page.data.isCurrentUser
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
    aria-current={current ? 'true' : undefined}
    class="py-2.5 font-sans text-sm font-medium text-gray-600 hover:text-pink aria-[current=true]:text-black aria-[current=true]:underline aria-[current=true]:decoration-pink aria-[current=true]:decoration-2 aria-[current=true]:underline-offset-8"
    >{label}</a
  >
{/snippet}

{#snippet menuLinks()}
  {#if user}
    {@render menuLink(
      'Profile',
      profileHome
        ? routes.home()
        : page.data.isAdmin
          ? routes.user(getUserId(user.id))
          : routes.profile(),
      !!isProfile
    )}
    {#if page.data.canListUsers}
      {@render menuLink(
        'Users',
        routes.users(),
        !!page.route.id?.startsWith('/users') && !isProfile
      )}
    {/if}
    {#if page.data.canViewOrganizations}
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
  {/if}
{/snippet}

<div class="min-h-screen bg-gray-100 flex flex-col h-screen">
  {#if navigating.to && navigating.from?.url.pathname !== navigating.to.url.pathname}
    <PageLoadingBar />
  {/if}
  <div class="sticky top-0 z-50 bg-white">
    <Header appName="Console">
      <div class="flex w-0 grow items-center justify-end gap-5">
        <div
          class={[
            'hidden shrink-0 items-center gap-5',
            page.data.isImpersonating ? 'md:flex' : 'sm:flex'
          ]}
        >
          {@render menuLinks()}
        </div>
        <ConsoleUserMenu />
      </div>
    </Header>
    {#if user}
      <nav
        aria-label="Console"
        class={[
          'flex flex-wrap justify-center gap-x-3 border-t border-gray-100 bg-white shadow-md',
          page.data.isImpersonating ? 'md:hidden' : 'sm:hidden'
        ]}
      >
        {@render menuLinks()}
      </nav>
    {/if}
  </div>
  <DotsPattern color="#d1d5db" opacity={0.9}>
    {@render pageChildren()}
  </DotsPattern>
</div>
