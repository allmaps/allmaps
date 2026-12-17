<script lang="ts">
  import { Button } from '../../src/lib/button.js'
  import { Dropzone } from '../../src/lib/dropzone.js'

  let source = $state('')
</script>

{#snippet review()}
  <p>{source}</p>
  <Button onclick={() => (source = '')}>Cancel</Button>
{/snippet}

<Dropzone
  onUrl={(url) => (source = url)}
  onFile={(file) => (source = file.name)}
  review={source ? review : undefined}
/>
