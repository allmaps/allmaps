<script lang="ts">
  import { prefersReducedMotion } from 'svelte/motion'
  import { masks } from './masks.js'

  let { active }: { active: boolean } = $props()

  const borderCount = 12
  const shapes = Array.from({ length: 48 }, (_, index) => {
    const slot = index % borderCount
    const horizontal = slot < 8
    const side = slot % 2 ? 99 : 1
    const offset = (index * 0.618) % 1
    const along = horizontal
      ? 8 + Math.floor(slot / 2) * 26 + offset * 8
      : 19 + Math.floor((slot - 8) / 2) * 46 + offset * 18
    return {
      x: horizontal ? along : side,
      y: horizontal ? side : along,
      size: 0.7 + offset * 0.55,
      angle: index * 137,
      rate: 0.65 + offset * 0.55,
      path: masks[index % masks.length]
    }
  })

  let nextId = 0
  function border(progress = 0) {
    return shapes.slice(0, borderCount).map((shape) => ({
      shape,
      id: nextId++,
      progress,
      opacity: 1
    }))
  }

  let particles = $state.raw(border())
  let intensity = $state(0)
  let speed = 0
  let spawnCredit = 0

  $effect(() => {
    const flowing = active
    if (prefersReducedMotion.current) {
      speed = intensity = 0
      particles = border()
      return
    }
    if (!flowing && speed === 0) return
    const firstBorderId = nextId
    let previous = performance.now()
    let frame = requestAnimationFrame(move)
    function move(now: number) {
      const elapsed = Math.max(0, Math.min(0.06, (now - previous) / 1000))
      previous = now
      speed = flowing
        ? Math.min(1, Math.max(0.2, speed) + elapsed * 0.55)
        : speed * Math.exp(-3.2 * elapsed)
      const distance = speed * elapsed
      intensity = Math.min(1, speed * 2)

      // Coast inward until the old masks fade. Only fresh masks stop at the edge.
      const moving = particles.flatMap((particle) => {
        if (!flowing && particle.id >= firstBorderId) {
          return {
            ...particle,
            progress: Math.min(0, particle.progress + elapsed * 0.32)
          }
        }
        const progress = particle.progress + distance * particle.shape.rate
        const opacity = flowing
          ? particle.opacity
          : particle.opacity - elapsed * 1.4
        if (progress >= 1 || opacity <= 0) return []
        return { ...particle, progress, opacity }
      })

      if (flowing) {
        spawnCredit += distance * 32
        while (spawnCredit >= 1) {
          const id = nextId++
          moving.push({
            shape: shapes[id % shapes.length],
            id,
            progress: -0.22,
            opacity: 1
          })
          spawnCredit--
        }
      } else if (nextId === firstBorderId) {
        moving.push(...border(-0.25))
      }

      particles = moving
      if (!flowing && speed < 0.005) {
        speed = intensity = 0
        return
      }
      frame = requestAnimationFrame(move)
    }
    return () => cancelAnimationFrame(frame)
  })
</script>

<svg
  aria-hidden="true"
  class="pointer-events-none absolute inset-0 size-full overflow-hidden text-pink"
>
  <rect
    width="100%"
    height="100%"
    fill="currentColor"
    opacity={0.05 + intensity * 0.25}
  />
  {#each particles as { shape, progress, opacity, id } (id)}
    {@const inward = Math.max(0, progress)}
    {@const outside = Math.max(0, -progress) * 480}
    <svg
      x={shape.x + (50 - shape.x) * inward + '%'}
      y={shape.y + (50 - shape.y) * inward + '%'}
      width="1"
      height="1"
      overflow="visible"
    >
      <path
        d={shape.path}
        fill="currentColor"
        fill-opacity="0.21"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linejoin="round"
        opacity={opacity * (1 - inward ** 2)}
        transform={`translate(${((shape.x - 50) * outside) / 50} ${((shape.y - 50) * outside) / 50}) rotate(${shape.angle + progress * 70}) scale(${shape.size * (1 - inward * 0.75)}) translate(-50 -50)`}
      />
    </svg>
  {/each}
</svg>
