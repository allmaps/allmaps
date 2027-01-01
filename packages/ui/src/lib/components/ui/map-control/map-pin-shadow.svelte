<script lang="ts">
  import type { SVGAttributes } from 'svelte/elements'

  let props: SVGAttributes<SVGSVGElement> = $props()
</script>

<svg aria-hidden="true" width="48" viewBox="0 0 825 260" {...props}>
  <g opacity="0.3">
    <path
      d="M589.823 260C719.531 260 825 201.7 825 130C825 58.3005 719.531 0 589.823 0C460.114 0 369.602 50.318 356.193 115.033H14V144.967H356.193C369.602 209.682 469.398 260 589.823 260Z"
      fill="black"
    />
    <path
      d="M30 130C30 138.284 23.2843 145 15 145C6.71573 145 0 138.284 0 130C0 121.716 6.71573 115 15 115C23.2843 115 30 121.716 30 130Z"
      fill="black"
    />
  </g>
</svg>
