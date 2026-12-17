<script lang="ts">
  import MapImport from '$lib/components/MapImport.svelte'
  import type { PageProps } from './$types.js'

  let { data }: PageProps = $props()
</script>

<svelte:head>
  <title>Import · Allmaps Console</title>
</svelte:head>

<div class="mx-auto max-w-5xl p-4 sm:px-6 sm:py-12">
  <h1 class="mb-5 text-3xl font-semibold max-sm:sr-only">Import</h1>
  <MapImport
    allowAnnotations={data.isAdmin}
    annotationsBaseUrl={data.env.PUBLIC_ANNOTATIONS_BASE_URL}
    viewerBaseUrl={data.env.PUBLIC_VIEWER_BASE_URL}
  />
</div>
