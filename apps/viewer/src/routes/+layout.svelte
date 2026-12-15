<script lang="ts">
  import { browser } from '$app/env'
  import { page } from '$app/state'
  import { onNavigate, afterNavigate } from '$app/navigation'

  import { Stats } from '@allmaps/ui'

  import { setUrlState } from '$lib/state/url.svelte.js'
  import { setUiState } from '$lib/state/ui.svelte.js'
  import { StarredState, setStarredState } from '$lib/state/starred.svelte.js'
  import { authClient } from '$lib/shared/auth.js'

  import { searchParams } from '$lib/shared/params.js'

  import Header from '$lib/components/app/Header.svelte'
  import Modals from '$lib/components/app/Modals.svelte'
  import RootHead from '$lib/components/app/RootHead.svelte'
  import View from '$lib/components/app/View.svelte'

  import type { LayoutProps } from './$types'

  import './layout.css'
  import '@allmaps/ui/css/fonts.css'

  let { data, children }: LayoutProps = $props()

  const urlState = setUrlState(new URL(page.url.href), searchParams)
  setUiState()

  const session = authClient.useSession()
  const starredState = setStarredState(new StarredState())
  $effect.pre(() => {
    const user = $session.data?.user
    starredState.setAccount(
      user?.isAnonymous ? undefined : (user?.slug ?? undefined)
    )
  })

  let currentUrlParam = $state<string | undefined>(urlState.params.url)

  onNavigate((navigation) => {
    if (!document.startViewTransition) {
      return
    }

    const toUrlParam = navigation.to?.url.searchParams.get('url') || undefined
    const shouldTransition = currentUrlParam !== toUrlParam

    if (!shouldTransition) {
      return
    }

    return new Promise((resolve) => {
      document.startViewTransition(async () => {
        resolve()
        await navigation.complete
      })
    })
  })

  afterNavigate(() => {
    urlState.updateUrl(new URL(page.url.href))
    currentUrlParam = urlState.params.url
  })
</script>

<RootHead />
<Stats statsWebsiteId={data.env.PUBLIC_STATS_WEBSITE_ID || ''} />

{#if page.error}
  <View>
    {#snippet header()}
      <Header appName="Viewer" />
    {/snippet}

    {@render children()}
  </View>
{:else}
  {@render children()}
{/if}

{#if browser}
  <Modals
    mapsApiBaseUrl={data.env.PUBLIC_REST_BASE_URL}
    annotationsApiBaseUrl={data.env.PUBLIC_ANNOTATIONS_BASE_URL}
    viewerBaseUrl={data.env.PUBLIC_VIEWER_BASE_URL}
    showAttributionFallback={!!page.error}
  />
{/if}
