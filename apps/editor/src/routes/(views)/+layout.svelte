<script lang="ts">
  import { page } from '$app/state'

  import { Banner, Loading } from '@allmaps/ui'

  import { setProjectionsState } from '@allmaps/ui/state'

  import { getErrorState } from '$lib/state/error.svelte.js'
  import { getUrlState } from '$lib/shared/params.js'
  import { setApiState } from '$lib/state/api.svelte.js'
  import { setHeadState } from '$lib/state/head.svelte.js'
  import { setMapsHistoryState } from '$lib/state/maps-history.svelte.js'
  import { setMapsMergedState } from '$lib/state/maps-merged.svelte.js'
  import { setMapsState } from '$lib/state/maps.svelte.js'
  import { setSessionState } from '$lib/state/session.svelte.js'
  import { setScopeState } from '$lib/state/scope.svelte.js'
  import { setSourceState } from '$lib/state/source.svelte.js'
  import { setUiState } from '$lib/state/ui.svelte.js'

  import { setViewportsState } from '$lib/state/viewports.svelte.js'
  // import { setWarpedMapLayerState } from '$lib/state/warpedmaplayer.svelte'

  import { gotoRoute, getViewUrl } from '$lib/shared/router.js'

  import Head from '$lib/components/Head.svelte'
  import Header from '$lib/components/Header.svelte'
  import Controls from '$lib/components/Controls.svelte'
  import EditorMapGuideController from '$lib/components/EditorMapGuideController.svelte'
  import EditorTour from '$lib/components/EditorTour.svelte'

  import About from '$lib/components/modals/About.svelte'
  import Annotation from '$lib/components/modals/Annotation.svelte'
  import Export from '$lib/components/modals/Export.svelte'
  import Keyboard from '$lib/components/modals/Keyboard.svelte'
  import Command from '$lib/components/modals/Command.svelte'

  import Error from '$lib/components/Error.svelte'
  import ReadOnlyNotice from '$lib/components/ReadOnlyNotice.svelte'

  const { children, data } = $props()

  const apiBaseUrl = $derived(data.env.PUBLIC_REST_BASE_URL)
  const annotationsApiBaseUrl = $derived(data.env.PUBLIC_ANNOTATIONS_BASE_URL)
  const previewUrl = $derived(data.env.PUBLIC_PREVIEW_BASE_URL)
  const apiWsUrl = $derived(data.env.PUBLIC_LIVE_BASE_URL)

  const errorState = getErrorState()
  const urlState = getUrlState()
  // svelte-ignore state_referenced_locally
  const sourceState = setSourceState(
    data.env.PUBLIC_ANNOTATIONS_BASE_URL,
    urlState,
    errorState
  )
  const uiState = setUiState(urlState, sourceState)
  // svelte-ignore state_referenced_locally
  const apiState = setApiState(apiBaseUrl, sourceState)

  setViewportsState(sourceState)

  // svelte-ignore state_referenced_locally
  const projectionsState = setProjectionsState(`${apiBaseUrl}/projections`)

  const mapsHistoryState = setMapsHistoryState(sourceState)

  // svelte-ignore state_referenced_locally
  const mapsState = setMapsState(
    apiWsUrl,
    sourceState,
    errorState,
    mapsHistoryState
  )

  // svelte-ignore state_referenced_locally
  const sessionState = setSessionState(apiBaseUrl)

  // Lineage: Live refuses edits from anyone not signed in with GitHub
  $effect(() => {
    mapsState.canEdit = sessionState.canEdit
  })

  // svelte-ignore state_referenced_locally
  const mapsMergedState = setMapsMergedState(
    apiBaseUrl,
    annotationsApiBaseUrl,
    mapsState,
    mapsHistoryState,
    apiState,
    projectionsState
  )

  // svelte-ignore state_referenced_locally
  setScopeState(
    apiBaseUrl,
    annotationsApiBaseUrl,
    sourceState,
    mapsState,
    mapsMergedState,
    projectionsState
  )

  // svelte-ignore state_referenced_locally
  setHeadState(previewUrl, sourceState)

  // setWarpedMapLayerState(
  //   mapsState,
  //   mapsMergedState,
  //   scopeState,
  //   projectionsState
  // )

  const bannerEnabled = $derived(data.env.PUBLIC_BANNER_ENABLED)
  const bannerText = $derived(data.env.PUBLIC_BANNER_TEXT)

  function shouldHandleKeyboardEvent(event: KeyboardEvent) {
    if (event.target instanceof Element) {
      if (['BUTTON', 'INPUT'].includes(event.target.nodeName)) {
        return false
      }
    }

    if (uiState.hasModalOpen) {
      return false
    }

    return true
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === 'k' && (event.metaKey || event.ctrlKey)) {
      uiState.modalOpen.command = !uiState.modalOpen.command
    }

    if (!shouldHandleKeyboardEvent(event)) {
      return
    }

    if (event.code === 'Space') {
      uiState.dispatchToggleVisible(false)
    }
  }

  function handleKeyUp(event: KeyboardEvent) {
    if (!shouldHandleKeyboardEvent(event)) {
      return
    }

    if (event.code === 'Space') {
      uiState.dispatchToggleVisible(true)
    }
  }

  function handleKeypress(event: KeyboardEvent) {
    if (!shouldHandleKeyboardEvent(event)) {
      return
    }

    if (event.key === '[') {
      const previousImageId = sourceState.getPreviousActiveImageId()

      gotoRoute(
        urlState.generateUrl(page.url.pathname, { imageId: previousImageId })
      )
    } else if (event.key === ']') {
      const nextImageId = sourceState.getNextActiveImageId()

      gotoRoute(
        urlState.generateUrl(page.url.pathname, { imageId: nextImageId })
      )
    } else if (event.key === '{') {
      const previousMapId = mapsState.previousMapId
      if (previousMapId) {
        uiState.lastClickedItem = {
          type: 'map',
          mapId: previousMapId
        }
        mapsState.activeMapId = previousMapId
      }
    } else if (event.key === '}') {
      const nextMapId = mapsState.nextMapId
      if (nextMapId) {
        uiState.lastClickedItem = {
          type: 'map',
          mapId: nextMapId
        }

        mapsState.activeMapId = nextMapId
      }
    } else if (event.key === '1') {
      gotoRoute(urlState.generateUrl(getViewUrl('images')))
    } else if (event.key === '2') {
      gotoRoute(urlState.generateUrl(getViewUrl('mask')))
    } else if (event.key === '3') {
      gotoRoute(urlState.generateUrl(getViewUrl('georeference')))
    } else if (event.key === '4') {
      gotoRoute(urlState.generateUrl(getViewUrl('results')))
    } else if (event.key === 'm') {
      uiState.dispatchToggleRenderMasks()
    }
  }
</script>

<svelte:body
  onkeypress={handleKeypress}
  onkeydown={handleKeyDown}
  onkeyup={handleKeyUp}
/>

<Head />
<div class="fixed grid h-dvh w-dvw grid-rows-[min-content_min-content_1fr]">
  <div>
    <Banner bannerTextEnabled={bannerEnabled} {bannerText} />
    <ReadOnlyNotice />
  </div>
  <div class="z-20">
    <Header />
  </div>
  <div class="grid h-full min-h-0 w-full">
    {#if errorState.error}
      <Error error={errorState.error} />
    {:else}
      <div class="col-span-full row-span-full min-h-0 min-w-0">
        {@render children()}
      </div>

      {#if sourceState.fetching}
        <div class="col-span-full row-span-full">
          <div class="flex h-full w-full items-center justify-center">
            <div class="z-50 rounded-lg bg-white p-1 shadow-lg">
              <Loading />
            </div>
          </div>
        </div>
      {/if}

      <div class="pointer-events-none z-10 col-span-full row-span-full min-h-0">
        <Controls />
      </div>
      <EditorMapGuideController />
      <EditorTour />
    {/if}
  </div>
</div>

<About />
<Annotation />
<Command />
<Export />
<Keyboard />
