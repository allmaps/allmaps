# @allmaps/ui

UI components and functions for Allmaps.

## Component styleguide

The [Allmaps UI styleguide](https://ui.allmaps.org) provides interactive
examples and usage notes for shared components, including
[RangeSlider](https://ui.allmaps.org/components/range-slider),
[MapControl](https://ui.allmaps.org/components/map-control) and
[LocateUser](https://ui.allmaps.org/components/locate-user).

Run `pnpm --filter @allmaps/ui dev` from the repository root to open the
Astro Starlight development server on port 5505. Component pages live in
`src/content/docs/components` and their Svelte playgrounds in `src/starlight/components`.
Run `pnpm --filter @allmaps/ui check` to check the Astro and Svelte sources.

### Production deployment

From the repository root, install the workspace and build the dependencies,
then build the static site and deploy it to the Cloudflare Worker named `ui`.

```sh
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter '@allmaps/ui^...'
pnpm --filter @allmaps/ui run build:styleguide
pnpm --filter @allmaps/ui run deploy:production
```

Wrangler serves `packages/ui/build/` at `ui.allmaps.org`. For Cloudflare
Workers Builds, use the repository root and the two build commands above,
followed by the deploy command. Use Node 24+ and the repository’s pinned pnpm version.
The library build writes the publishable Svelte package to `dist/`.

## New shared controls

Use `size="sm"` on `Select.Trigger` or `Combobox.Input` to fit a compact
toolbar. With a fine pointer the height drops from 40px to 32px. Touch
controls keep the default height.

<img src="./docs/compact-controls.png" width="559" alt="Default and small sizes of the Select and Combobox controls" />

The UI SDK-backed Select is available alongside the existing Allmaps Select:

```svelte
<script>
  import * as Select from '@allmaps/ui/select'

  const transformations = [
    { value: 'annotation', label: 'From annotation' },
    { value: 'thinPlateSpline', label: 'Thin plate spline' }
  ]
  let transformation = $state('annotation')
</script>

<label for="transformation" id="transformation-label">Transformation</label>
<Select.Root type="single" items={transformations} bind:value={transformation}>
  <Select.Trigger id="transformation" aria-labelledby="transformation-label">
    <Select.Value placeholder="Choose a transformation" />
  </Select.Trigger>
  <Select.Content>
    {#each transformations as option (option.value)}
      <Select.Item value={option.value} label={option.label} />
    {/each}
  </Select.Content>
</Select.Root>
```

The original `import { Select } from '@allmaps/ui'` is unchanged. The new entry
point follows shadcn-svelte's composable API, uses UI SDK for behavior and
Phosphor icons, and imports its own CSS. It does not require an app to scan the
package for Tailwind classes. See [the Select README](src/lib/components/ui/select/README.md).

### Place search

Import `Geocoder` and `createGeocodeEarthProvider` from `@allmaps/ui/geocoder`
to search for places with the shared Combobox. The `onselect` callback receives
the selected feature directly. See the [Geocoder playground](https://ui.allmaps.org/components/geocoder)
for setup and custom providers.

The original `Geocoder` from `@allmaps/ui` still uses its existing providers and
passes a `CustomEvent` to `onselect`.

### Range slider

`RangeSlider` uses the foreground color for the selected range. Set
`trackColor="darkblue"` or another Allmaps palette name to change it.
The rest of the track stays gray.

A custom `track` snippet draws its own background and selection behind the
two thumbs. The slider handles dragging, keyboard controls and accessible labels.

```svelte
<script lang="ts">
  import { RangeSlider } from '@allmaps/ui/range-slider'

  let range = $state<[number, number]>([20, 80])
</script>

<RangeSlider
  label="Distance"
  thumbLabels={['Minimum distance', 'Maximum distance']}
  min={0}
  max={100}
  draggableRange
  bind:value={range}
>
  {#snippet track()}
    <div
      class="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-gray-200"
    >
      <div
        class="absolute h-full rounded-full bg-darkblue"
        style:inset-inline-start={range[0] + '%'}
        style:inset-inline-end={100 - range[1] + '%'}
      ></div>
    </div>
  {/snippet}
</RangeSlider>
```

For nonlinear axes, supply a `scale` with `position(value)` returning a fraction
from 0 to 1 and `valueAt(fraction)` returning a valid stepped value. Use the
same positions when drawing the track. The values in `bind:value` stay in
the original units. Set `stacked` to place the label and values above the
track, or supply a `valueLabel` snippet to customize the readout.

### Map controls

Use `MapControl` for one floating button or a group of controls. It defaults
to a horizontal pill with a white background, subtle border and shadow.
Give a group a descriptive `label`. Use `orientation="vertical"` to stack
controls and `rounded="rounded"` for a rounded rectangle. Use `class` for
positioning, padding and responsive layout, such as `class="sm:flex-row"`
on a vertical group.

Use `variant="map"` on `Button`, `Toggle` and `OpacitySlider` inside the group.
Icon buttons are 32 px across with 22 px icons. On touch screens they are
44 px across with 26 px icons.
Use `Button` for actions and `Toggle` for options that stay pressed. For a menu
trigger, import `mapButtonClass` from `@allmaps/ui/map-control` and pass it
to the trigger’s `class` prop.

### Map pin

`@allmaps/ui/location` exports the decorative `MapPin` and `MapPinShadow`
SVG components. They accept SVG attributes and default to widths of 32 and 48
pixels, respectively. Anchor the pin at its bottom center and the shadow at its
left center. Omit the shadow for an inline icon.

### User location

`@allmaps/ui/location` provides `LocationState`, the `LocateUser` buttons and
a `LocationMarker` dot. These work without a map library. Create one state
per location session. The browser requests access on activation and needs
a secure context such as HTTPS or localhost.

```svelte
<script lang="ts">
  import { MapControl } from '@allmaps/ui/map-control'
  import { LocateUser, LocationState } from '@allmaps/ui/location'

  const location = new LocationState()
</script>

<MapControl label="My location">
  <LocateUser {location} />
</MapControl>

{#if location.position}
  {location.position.coords.latitude}, {location.position.coords.longitude}
{/if}
```

The crosshair starts following. Press it again to stop. When the user pans,
call `location.browse()` to keep receiving positions without moving the view.
The crosshair now resumes following and the × stops tracking in place.
`LocateUser` stops location updates when unmounted.

For MapLibre, add the following component alongside the control and pass it
the same state. It handles panning, marker updates and camera movement.
Pass an optional `getPadding` callback to reserve space for panels.

```svelte
<script lang="ts">
  import { UserLocation } from '@allmaps/ui/maplibre'
</script>

<UserLocation {map} {location} />
```

For use without buttons, call `start()` to watch the position.
Read `mode` (`off`, `following` or `browsing`), `pending`, `error` and
`position`. Call `stop()` when finished to clear the position and any watch.

### Shared Tailwind theme

Import the Allmaps preset in the app’s Tailwind stylesheet:

```css
@import '@allmaps/tailwind';
```

The preset includes Tailwind, the Allmaps palette, and light and dark UI colors.
Apps that load Tailwind’s layers individually can import
`@allmaps/tailwind/theme.css` alongside those layers. Include the UI output in
the app’s Tailwind sources so it generates the utilities used by the components.
Load `@allmaps/ui/css/fonts.css` if the app needs the Geograph and DM Mono fonts.

Override `--allmaps-ui-*` properties on the document root to customize controls
and menus portaled to the body. Button and Toggle use `rounded-md` by default
and `rounded-full` for the `full` option. The optional `rounded-ui` utility
follows `--allmaps-ui-radius`.

## Screenshot

Display a saved WebP screenshot in a simplified browser window:

```svelte
<script>
  import { Screenshot } from '@allmaps/ui'
</script>

<Screenshot
  url="https://viewer.allmaps.org/"
  slug="viewer"
  alt="Allmaps Viewer"
/>
```

The component renders a `<div>` without links or click handlers. `url` controls
the page to capture and the optional URL bar. Wrap the component in your own
`<a>` to link anywhere you choose:

```svelte
<a href="https://allmaps.org/">
  <Screenshot
    url="https://viewer.allmaps.org/"
    slug="viewer"
    alt="Allmaps Viewer"
  />
</a>
```

Set `showUrl` (default `false`) to display an inert URL bar beside the browser
controls. Long addresses truncate with an ellipsis. Use `urlDisplay` to choose
the displayed address:

```svelte
<Screenshot
  url="https://editor.allmaps.org/georeference?map=example#settings"
  slug="editor"
  alt="Allmaps Editor"
  showUrl
  urlDisplay="route"
/>
```

| `urlDisplay`     | Displayed address                                              |
| ---------------- | -------------------------------------------------------------- |
| `full` (default) | `https://editor.allmaps.org/georeference?map=example#settings` |
| `hostname`       | `editor.allmaps.org`                                           |
| `route`          | `editor.allmaps.org/georeference`                              |

`route` includes the host (and port, if present) and pathname, omitting the
scheme, query parameters, and fragment. Display modes never change capture
settings or add interactivity; use a surrounding `<a>` for links. Cropped
screenshots keep their frameless appearance, even with `showUrl` enabled.

The default image URL is
`https://files.allmaps.org/screenshots/viewer/v1.webp`. The component renders a
normal image with SVG browser controls, intrinsic dimensions, and lazy loading.
Use `loading="eager"` for a prominent image above the fold. `src` overrides the
image URL for local previews or existing images, and `filesBaseUrl` selects
another file host. `class` styles the outer container. The frame exposes
`--screenshot-border`, `--screenshot-background`, and `--screenshot-color` CSS
custom properties. The URL bar also exposes `--screenshot-url-border` and
`--screenshot-url-background`.

Pass `widths` to generate responsive WebP candidates and `sizes` to describe the
image's rendered width:

```svelte
<Screenshot
  url="https://viewer.allmaps.org"
  slug="viewer"
  alt="Allmaps Viewer"
  widths={[480, 960, 1920]}
  sizes="auto, (min-width: 768px) 448px, 100vw"
/>
```

`widths` lists exact output pixel widths, not browser viewport sizes. The capture
tool resizes the same frame into `v1-480w.webp`, `v1-960w.webp`, and
`v1-1920w.webp`; it rejects widths larger than the original capture. Capture and
publish these files before deploying a page that references them. The original
`v1.webp` remains the `src` fallback. Without `widths`, the component keeps its
single-image behavior. Repeated registrations of one capture merge their widths.

The default `sizes` is `auto, 100vw` for lazy images and `100vw` for eager images.
Provide layout-specific sizes for older browsers and eager loading. An explicit
`src` disables generated candidates; pass `srcset` alongside it for bundled or
externally managed variants. `sizes` is only emitted when there is a `srcset`.

Use `displayWidth` for the expected desktop display width in CSS pixels. The
capture viewport is about 1.67 times as wide, so captured UI appears at about
60% of its original size when displayed at that width. With the default
`displayWidth` of 640 and `aspectRatio` of 16:10, the viewport is 1067 × 667
CSS pixels. The default pixel density is 2×. Use `viewport` to override the
width, height, or density for a specific capture. The `sizes` prop still
controls responsive image selection in the browser.

Other capture props are `version` (default 1), `waitForSelector`,
`waitForRender` (observe Allmaps tile loading and wait for stable pixels), and
`delay` (milliseconds, default 1000). Slugs use lowercase words separated by
hyphens. Increment `version` to publish a new image URL without replacing
images used by older pages.

The component works without a collector and never captures or uploads images
from a visitor's browser. With the optional Vite plugin, instances register
their resolved capture settings during prerendering. In dev, the plugin previews
local captures automatically and falls back to the published URL when missing. See
[the screenshot tool](../../tools/screenshots/README.md) for collection, local
capture, and publishing through the Assets CLI.

### SVG highlights

Pass captured `geometry` and a `highlights` array of target names to draw SVG
outlines over the clean image. The overlay is included in server-rendered HTML
and scales with the image, independently of the capture's device pixel ratio.
Use `highlightPadding` (default 4) and the `--screenshot-highlight-color` and
`--screenshot-highlight-width` CSS variables to style it. Different instances can
highlight different targets from one capture without recapturing the image.

The capture props `steps` and `targets` prepare the page and record named element
bounds. Geometry is a separate versioned JSON asset, supplied by your server
loader or imported alongside the image. The screenshot tool provides
`loadScreenshotGeometry` to validate local image/metadata pairs. See its
[preparation and highlight documentation](../../tools/screenshots/README.md#preparing-a-page-and-capturing-highlight-targets)
for the complete workflow and examples.

## IIIF metadata

Use `@allmaps/ui/metadata` to prepare georeferenced maps for display without
loading a component. For example, given an array of georeferenced maps, you
can group them and derive a title for the first map.

```ts
import {
  getMapsHierarchy,
  getMapTitleParts,
  getOrganizationSummary
} from '@allmaps/ui/metadata'

const hierarchy = getMapsHierarchy(maps)
const title = getMapTitleParts(maps[0]).join(' — ')
const summary = getOrganizationSummary(maps)
```

`getMapsHierarchy` groups images by canvas and manifest. Standalone canvases
and images stay at the top level. Pass invalid annotations as a second argument
to group errors with the affected images. Annotations without a resource are
skipped.

`getMapTitleParts` accepts an optional catalog title and falls back to IIIF
labels or the annotation identifier. `getOrganizationSummary` accepts a
selected map ID. Without a selection it returns a common provider or, among
multiple providers, one covering at least 60% of all maps.

Use `parseRichTextValue` for metadata values containing links, spans or line
breaks. Render its text and link labels as plain text. Only absolute HTTP,
HTTPS and mailto links are supported. Unsupported markup falls back to text.

## Shared map example helpers

`@allmaps/ui/examples/source` provides `exampleCode`, `exampleSource`, and
`exampleLibraries` for the docs and homepage. The registry loads each mapping
library, Allmaps plugin, and stylesheet on demand. It also exports the shared
settings, code, and runtime types.

The documentation example components and their usage notes live in
[`apps/docs`](../../apps/docs/README.md#interactive-map-examples).

## Latest maps

Import the latest georeferenced maps component through its dedicated entry point:

```svelte
<script lang="ts">
  import { Latest } from '@allmaps/ui/latest'
</script>

<Latest count={12} showProperties={false} showUrls={false} />
```

| Prop             | Default | Description                                           |
| ---------------- | ------- | ----------------------------------------------------- |
| `count`          | `100`   | Number of maps requested when the component mounts.   |
| `showHeader`     | `false` | Show the heading and map/error counts.                |
| `showProperties` | `true`  | Show control point count, mask point count, and area. |
| `showUrls`       | `true`  | Show links to the editor, viewer, and annotation.     |

Use `organizationSlug` to request a partner's collection from the annotations
API, and `organizationName` to include its name in the heading. The consuming
app validates partner eligibility. `mapsApiBaseUrl` and `annotationsApiBaseUrl`
override the REST and annotations API base URLs respectively. The annotation
links also use `annotationsApiBaseUrl`. Set `editorBaseUrl` and `viewerBaseUrl`
to override the Editor and Viewer links.

The component fetches maps from `https://api.allmaps.org/maps` in the browser.
It owns its loading state and per-map error presentation. Consuming apps provide
routing and global styles. Use the Allmaps Tailwind theme and scan all UI output,
including the nested Latest components:

```ts
export default {
  content: [
    './src/**/*.{html,js,svelte,ts}',
    './node_modules/@allmaps/ui/dist/**/*.{html,js,svelte,ts}'
  ]
}
```

From the repository root, `pnpm --filter @allmaps/ui run prepack` packages the
library without building its demo app. `pnpm --filter @allmaps/ui run watch`
updates the package while developing a consumer. The [Latest app](../../apps/latest)
and homepage both consume `@allmaps/ui/latest`.

## License

MIT; see [LICENSE.md](LICENSE.md).
