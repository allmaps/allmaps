<script module lang="ts">
  import { svelteExample } from './playground-usage.js'

  export function formatUsage() {
    return svelteExample(
      [
        "import { Dropzone } from '@allmaps/ui/dropzone'",
        "import { Button } from '@allmaps/ui/button'",
        '',
        "let source = $state('')"
      ],
      `{#snippet review()}
  <p class="wrap-anywhere">{source}</p>
  <Button onclick={() => source = ''}>Cancel</Button>
{/snippet}

<Dropzone
  accept={['.json', '.jsonld']}
  hint="JSON or JSON-LD"
  onFile={file => source = file.name}
  onUrl={url => source = url}
  review={source ? review : undefined}
/>`
    )
  }
</script>

<script lang="ts">
  import { Dropzone } from '$lib/dropzone.js'
  import { Button } from '$lib/button.js'
  import Playground from './Playground.svelte'

  let source = $state('')
</script>

{#snippet review()}
  <p class="wrap-anywhere">{source}</p>
  <Button onclick={() => (source = '')}>Cancel</Button>
{/snippet}

<Playground usage={formatUsage()}>
  {#snippet preview()}
    <div class="w-full">
      <Dropzone
        accept={['.json', '.jsonld']}
        hint="JSON or JSON-LD"
        onFile={(file) => (source = file.name)}
        onUrl={(url) => (source = url)}
        review={source ? review : undefined}
      />
    </div>
  {/snippet}
</Playground>
