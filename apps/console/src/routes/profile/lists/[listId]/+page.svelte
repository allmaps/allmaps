<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- annotation and viewer links are external */
  import { Button } from '@allmaps/ui/button'
  import { Input } from '@allmaps/ui/input'
  import { invalidateAll } from '$app/navigation'
  import { page } from '$app/state'
  import DetailHeading from '$lib/components/DetailHeading.svelte'

  import {
    addListItemByUrlForm,
    renameListForm,
    removeListItem as removeListItemCommand
  } from '$lib/lists.remote.js'

  import type { PageProps } from './$types'
  import type { LanguageString, ListItem } from '$lib/types.js'

  let { data }: PageProps = $props()

  const annotationsBaseUrl = $derived(page.data.env.PUBLIC_ANNOTATIONS_BASE_URL)
  const viewerBaseUrl = $derived(
    page.data.env.PUBLIC_VIEWER_BASE_URL.replace(/\/+$/, '')
  )

  const listId = $derived(data.listId)
  const list = $derived(data.list)

  let removingItem = $state<string | null>(null)

  let username = $derived(page.data.session?.user?.slug ?? null)
  let listUrl = $derived(
    username ? `${annotationsBaseUrl}/@${username}/lists/${listId}` : null
  )
  let listViewerUrl = $derived(
    listUrl ? `${viewerBaseUrl}/?url=${encodeURIComponent(listUrl)}` : null
  )

  function itemType(item: ListItem): string {
    if (item.mapId) {
      return 'map'
    } else if (item.imageId) {
      return 'image'
    } else if (item.canvasId) {
      return 'canvas'
    } else if (item.manifestId) {
      return 'manifest'
    } else {
      return 'unknown'
    }
  }

  function itemId(item: ListItem): string {
    return item.mapId ?? item.imageId ?? item.canvasId ?? item.manifestId ?? '?'
  }

  function labelToText(label?: LanguageString): string | undefined {
    if (!label) {
      return
    }

    const preferredKeys = ['en', 'none']
    for (const key of preferredKeys) {
      const values = label[key]
      if (values?.length) {
        return values.map(String).join(' ')
      }
    }

    const firstValues = Object.values(label).find((values) => values.length > 0)
    return firstValues ? firstValues.map(String).join(' ') : undefined
  }

  function itemAnnotationUrl(item: ListItem): string | undefined {
    if (item.mapId) {
      return `${annotationsBaseUrl}/maps/${item.mapId}`
    } else if (item.imageId) {
      return `${annotationsBaseUrl}/images/${item.imageId}`
    } else if (item.canvasId) {
      return `${annotationsBaseUrl}/canvases/${item.canvasId}`
    } else if (item.manifestId) {
      return `${annotationsBaseUrl}/manifests/${item.manifestId}`
    }
  }

  function itemViewerUrl(item: ListItem): string {
    const url = itemAnnotationUrl(item)
    return url ? `${viewerBaseUrl}/?url=${encodeURIComponent(url)}` : ''
  }

  async function removeItem(item: ListItem) {
    const key = itemId(item)
    removingItem = key

    try {
      await removeListItemCommand({
        listId,
        mapId: item.mapId ?? undefined,
        imageId: item.imageId ?? undefined,
        canvasId: item.canvasId ?? undefined,
        manifestId: item.manifestId ?? undefined
      })
      await invalidateAll()
    } finally {
      removingItem = null
    }
  }

  function itemTitle(item: ListItem): string | undefined {
    if (item.canvasId) {
      return labelToText(item.canvasLabel ?? undefined)
    } else if (item.manifestId) {
      return labelToText(item.manifestLabel ?? undefined)
    }
  }
</script>

<div class="max-w-4xl mx-auto px-4 py-8">
  <DetailHeading
    back="/profile/lists"
    title={list.label || list.name}
    subtitle={list.label ? list.name : undefined}
  />

  {#if listUrl && listViewerUrl}
    <div class="bg-white rounded-lg shadow p-6 mb-6">
      <h2 class="text-xl font-semibold mb-3">List URL</h2>
      <a
        href={listUrl}
        target="_blank"
        rel="noopener noreferrer"
        class="block text-sm font-mono text-blue-600 hover:underline break-all"
      >
        {listUrl}
      </a>
      <Button
        href={listViewerUrl}
        target="_blank"
        rel="noopener noreferrer"
        variant="primary"
        class="mt-4"
      >
        Open in Allmaps Viewer
      </Button>
    </div>
  {/if}

  {#if list.deletable}
    <!-- Rename list -->
    <div class="bg-white rounded-lg shadow p-6 mb-6">
      <h2 class="text-xl font-semibold mb-3">List Name</h2>
      <form {...renameListForm} class="space-y-3">
        <input type="hidden" name="listId" value={listId} />
        <Input
          type="text"
          name="name"
          value={list.name}
          required
          aria-label="List name"
        />
        <div class="flex items-center gap-3">
          <Button
            type="submit"
            disabled={!!renameListForm.pending}
            variant="primary"
          >
            {renameListForm.pending ? 'Saving...' : 'Save name'}
          </Button>
          {#if renameListForm.result}
            <p class="text-sm text-green-600">List name updated</p>
          {/if}
        </div>
      </form>
    </div>
  {/if}

  <!-- Add item by URL -->
  <div class="bg-white rounded-lg shadow p-6 mb-6">
    <h2 class="text-xl font-semibold mb-3">Add Item</h2>
    <p class="text-sm text-gray-500 mb-3">
      Paste an <code class="bg-gray-100 px-1 rounded"
        >annotations.allmaps.org</code
      > URL for a map, image, canvas, or manifest.
    </p>
    <form
      {...addListItemByUrlForm.enhance(async (form) => {
        if (await form.submit()) {
          form.element.reset()
        }
      })}
      class="flex gap-2"
    >
      <input type="hidden" name="listId" value={listId} />
      <Input
        type="url"
        name="url"
        required
        placeholder="https://annotations.allmaps.org/maps/d9474a8524a4309d"
        class="flex-1 font-mono text-sm"
        aria-label="Annotation URL"
      />
      <Button
        type="submit"
        disabled={!!addListItemByUrlForm.pending}
        variant="primary"
      >
        {addListItemByUrlForm.pending ? 'Adding...' : 'Add'}
      </Button>
    </form>
    {#if addListItemByUrlForm.result?.success}
      <p class="mt-2 text-sm text-green-600">Added successfully</p>
    {/if}
  </div>

  <!-- Items list -->
  <div class="bg-white rounded-lg shadow p-6">
    <h2 class="text-xl font-semibold mb-4">
      Items <span class="text-gray-400 font-normal text-base"
        >({list.items.length})</span
      >
    </h2>
    {#if list.items.length === 0}
      <p class="text-sm text-gray-500 italic">No items yet. Add one above.</p>
    {:else}
      <div class="space-y-2">
        {#each list.items as item (`${itemType(item)}:${itemId(item)}`)}
          {@const title = itemTitle(item)}
          {@const key = itemId(item)}
          <div
            class="flex flex-wrap items-center gap-3 px-3 py-2 rounded border border-gray-200"
          >
            <span
              class="text-xs px-2 py-0.5 rounded font-medium shrink-0 {itemType(
                item
              ) === 'map'
                ? 'bg-blue-100 text-blue-700'
                : itemType(item) === 'image'
                  ? 'bg-green-100 text-green-700'
                  : itemType(item) === 'canvas'
                    ? 'bg-purple-100 text-purple-700'
                    : 'bg-orange-100 text-orange-700'}"
            >
              {itemType(item)}
            </span>
            <div class="min-w-0 flex-1 basis-32">
              <p class="text-sm font-mono text-gray-700 truncate">{key}</p>
              {#if title}
                <p class="text-sm text-gray-600 truncate">{title}</p>
              {/if}
            </div>
            {#if item.createdAt}
              <span class="text-xs text-gray-400 shrink-0">
                {new Date(item.createdAt).toLocaleDateString()}
              </span>
            {/if}
            <a
              href={itemViewerUrl(item)}
              target="_blank"
              rel="noopener noreferrer"
              class="text-xs hover:text-pink shrink-0 whitespace-nowrap"
              title="Open in Allmaps Viewer"
            >
              View ↗
            </a>
            <Button
              onclick={() => removeItem(item)}
              disabled={removingItem === key}
              variant="destructive"
              title="Remove from list"
            >
              {removingItem === key ? '…' : 'Remove'}
            </Button>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>
