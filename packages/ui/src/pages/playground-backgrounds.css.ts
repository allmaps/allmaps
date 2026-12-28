import { black, white } from '@allmaps/tailwind'
import { backgrounds } from '../starlight/components/playground-backgrounds'
import starlightLayers from '../../../../apps/docs/src/css/layers.css?raw'

export function GET() {
  const palette = backgrounds
    .map(({ name, color }) => {
      const foreground =
        name === 'theme'
          ? 'var(--allmaps-ui-foreground)'
          : name === 'black' || name === 'darkblue'
            ? white
            : black
      return `:root[data-playground-background="${name}"] {
      --playground-background: ${color};
      --playground-foreground: ${foreground};
    }`
    })
    .join('\n')
  return new Response(
    `${starlightLayers}
${palette}`,
    { headers: { 'Content-Type': 'text/css; charset=utf-8' } }
  )
}
