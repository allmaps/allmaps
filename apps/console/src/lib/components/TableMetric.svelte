<script lang="ts" module>
  const colors = {
    maps: 'bg-blue',
    images: 'bg-purple',
    manifests: 'bg-orange'
  }
  const formatCount = new Intl.NumberFormat('en').format
  const formatPercentage = new Intl.NumberFormat('en', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  }).format
</script>

<script lang="ts">
  let {
    field,
    value,
    maximum
  }: {
    field: keyof typeof colors | 'georeferencedPercentage'
    value: number | null | undefined
    maximum?: number
  } = $props()
</script>

{#if value == null}
  —
{:else if field === 'georeferencedPercentage'}
  <span class="relative inline-block w-full max-w-16">
    {formatPercentage(value)}%
    <span
      aria-hidden="true"
      class="absolute inset-x-0 -bottom-1 h-1 overflow-hidden rounded-full bg-gray-100"
    >
      <span class="block h-full rounded-full bg-green" style:width={value + '%'}
      ></span>
    </span>
  </span>
{:else if maximum != null && maximum > 0}
  <span class="relative inline-block w-full max-w-20 font-medium">
    {formatCount(value)}
    <span
      aria-hidden="true"
      class={[
        'absolute end-0 -bottom-1 h-0.5 rounded-full',
        value > 0 && 'min-w-px',
        colors[field]
      ]}
      style:width={(100 * value) / maximum + '%'}
    ></span>
  </span>
{:else}
  {formatCount(value)}
{/if}
