# Allmaps Tile Server

Allmaps Tile Server is a proxy server that turns [Georeference Annotations](https://iiif.io/api/extension/georef/) into [XYZ map tiles](https://en.wikipedia.org/wiki/Tiled_web_map).

Allmaps Tile Server runs on [Cloudflare Workers](https://workers.cloudflare.com/). Cloudflare Workers let you run tiny JavaScript programs on Cloudflare's global CDN. [Cloudflare is working on publishing the Workers system as open source](https://blog.cloudflare.com/workers-open-source-announcement/).

For more information, see https://observablehq.com/@allmaps/allmaps-tile-server.

![](screenshot.jpg)

Some example URLs:

- https://allmaps.xyz/maps/a38b4ed7ea01a36a/16/33583/21671.png
- https://allmaps.xyz/maps/135dfd2d58dc26ec/6/30/19.png?transformation.type=thin-plate-spline
- https://allmaps.xyz/images/03c17f5180f3a705/16/33572/21876.png
- https://allmaps.xyz/manifests/a0d6d3379cfd9f0a/15/16833/10770.png
- https://allmaps.xyz/manifests/a0d6d3379cfd9f0a/tiles.json
- https://allmaps.xyz/manifests/a0d6d3379cfd9f0a/{z}/{x}/{y}.png
- https://allmaps.xyz/{z}/{x}/{y}.png?url=https://annotations.allmaps.org/images/ea443ffaabb121e2
- https://allmaps.xyz/{z}/{x}/{y}.png?url=https://annotations.allmaps.org/maps/9845523343c39447
- https://allmaps.xyz/{z}/{x}/{y}.png?url=https://annotations.allmaps.org/maps/135dfd2d58dc26ec&transformation.type=thin-plate-spline

## Development

Run locally with [Miniflare](https://miniflare.dev/):

    pnpm run dev

A local version of Allmaps Tile Server is now running on http://localhost:5504.

Some example URLs for local development:

- http://localhost:5504/maps/a38b4ed7ea01a36a/16/33583/21671.png
- http://localhost:5504/maps/135dfd2d58dc26ec/6/30/19.png?transformation.type=thin-plate-spline
- http://localhost:5504/images/03c17f5180f3a705/16/33572/21876.png
- http://localhost:5504/manifests/a0d6d3379cfd9f0a/15/16833/10770.png
- http://localhost:5504/manifests/a0d6d3379cfd9f0a/tiles.json
- http://localhost:5504/manifests/a0d6d3379cfd9f0a/{z}/{x}/{y}.png
- http://localhost:5504/{z}/{x}/{y}.png?url=https://annotations.allmaps.org/images/ea443ffaabb121e2
- http://localhost:5504/{z}/{x}/{y}.png?url=https://annotations.allmaps.org/maps/9845523343c39447
- http://localhost:5504/{z}/{x}/{y}.png?url=https://annotations.allmaps.org/maps/135dfd2d58dc26ec&transformation.type=thin-plate-spline

Publish to Cloudflare Workers:

    wrangler publish

## Deployment (Cloudflare Pages)

This worker uses **Cloudflare Pages** for automatic deployments, which builds the WASM renderer from Rust source during deployment.

### Configure in Cloudflare Dashboard

1. Go to your Cloudflare Pages project settings
2. Navigate to **Settings** → **Builds & deployments**
3. Configure the build settings:

```
Framework preset:        None
Build command:          ./build.sh
Build output directory: dist
Root directory:         workers/tileserver
```

4. Set environment variables in **Settings** → **Environment variables**:

```
NODE_VERSION=24
```

5. Save and trigger a new deployment

### What Happens During Build

The `build.sh` script automatically:
- Installs Rust and wasm-pack (cached after first build)
- Adds wasm32-unknown-unknown target
- Builds all dependencies including `@allmaps/render-wasm`
- Compiles the WASM renderer from Rust source
- Builds the tileserver worker

**Build times:**
- First build: ~3-5 minutes (installs Rust toolchain)
- Subsequent builds: ~1-2 minutes (Rust is cached)

### Local Build Testing

To test the full build process locally:

```bash
./build.sh
```

This mimics what Cloudflare Pages does during deployment.

## API

### Supplying a Georeference Annotation

To generate XYZ map tiles, Allmaps Tile Server needs a Georeference Annotation. You can supply a Georeference Annotation in three ways:

1. [By using the URL of a Georeference Annotation](#by-using-the-url-of-a-georeference-annotation)
2. [By using the Allmaps ID of a georeferenced map](#by-using-the-allmaps-id-of-a-georeferenced-map)
3. [By supplying a complete URL-encoded Georeference Annotation](#by-supplying-a-complete-url-encoded-georeference-annotation)

The different ways of supplying a Georeference Annotation are explained in detail below.

#### By using the URL of a Georeference Annotation

We can download an example Georeference Annotation of a map of [Coney Island from the NYPL](https://digitalcollections.nypl.org/items/bdde3640-8624-0137-35d0-37ca81be9adc) from Allmaps API:

- https://annotations.allmaps.org/images/ea443ffaabb121e2

You can turn this Georeference Annotation into XYZ tiles like this:

- https://allmaps.xyz/{z}/{x}/{y}.png?url=https://annotations.allmaps.org/images/ea443ffaabb121e2

Allmaps Tile Server also supports [TileJSON](https://github.com/mapbox/tilejson-spec):

- https://allmaps.xyz/tiles.json?url=https://annotations.allmaps.org/images/ea443ffaabb121e2

_Note: Allmaps Tile Server does not depend on https://annotations.allmaps.org. You can use Georeference Annotations from any URL._

#### By using the Allmaps ID of a georeferenced map

If Allmaps has georeference data available about a certain IIIF resource and you know its Allmaps ID, you can also use this ID directly. If you don't know its Allmaps ID, you can use https://annotations.allmaps.org to search for the URL of a specific IIIF resource:

- https://annotations.allmaps.org/?url=https://iiif.nypl.org/iiif/2/58009096

You can find out the Allmaps ID of all the maps in a georeferenced image like this:

- https://api.allmaps.org/images/ea443ffaabb121e2/maps

This image contains one map, with ID `25b0d49e1b659498`. The XYZ tile URL of this map is:

- https://allmaps.xyz/maps/25b0d49e1b659498/{z}/{x}/{y}.png

And for TileJSON:

- https://allmaps.xyz/maps/25b0d49e1b659498/tiles.json

#### By supplying a complete URL-encoded Georeference Annotation

Instead of the URL of a Georeference Annotation, you can also supply the URL-encoded contents of the Georeference Annotation using the `annotation` URL parameter:

- [https://allmaps.xyz/{z}/{x}/{y}.png?annotation=%7B%22type%22%3A%22AnnotationPage…](https://allmaps.xyz/{z}/{x}/{y}.png?annotation=%7B%22type%22%3A%22AnnotationPage%22%2C%22%40context%22%3A%5B%22http%3A%2F%2Fwww.w3.org%2Fns%2Fanno.jsonld%22%5D%2C%22items%22%3A%5B%7B%22id%22%3A%229e8b16102ca3f159%22%2C%22type%22%3A%22Annotation%22%2C%22%40context%22%3A%5B%22http%3A%2F%2Fwww.w3.org%2Fns%2Fanno.jsonld%22%2C%22http%3A%2F%2Fgeojson.org%2Fgeojson-ld%2Fgeojson-context.jsonld%22%2C%22http%3A%2F%2Fiiif.io%2Fapi%2Fpresentation%2F3%2Fcontext.json%22%5D%2C%22motivation%22%3A%22georeferencing%22%2C%22target%22%3A%7B%22type%22%3A%22Image%22%2C%22source%22%3A%22https%3A%2F%2Fiiif.digitalcommonwealth.org%2Fiiif%2F2%2Fcommonwealth%3A9s161b03w%2Ffull%2Ffull%2F0%2Fdefault.jpg%22%2C%22service%22%3A%5B%7B%22%40id%22%3A%22https%3A%2F%2Fiiif.digitalcommonwealth.org%2Fiiif%2F2%2Fcommonwealth%3A9s161b03w%22%2C%22type%22%3A%22ImageService2%22%7D%5D%2C%22selector%22%3A%7B%22type%22%3A%22SvgSelector%22%2C%22value%22%3A%22%3Csvg%20width%3D%5C%222589%5C%22%20height%3D%5C%224088%5C%22%3E%3Cpolygon%20points%3D%5C%220%2C0%202589%2C0%202589%2C4088%200%2C4088%5C%22%20%2F%3E%3C%2Fsvg%3E%22%7D%7D%2C%22body%22%3A%7B%22type%22%3A%22FeatureCollection%22%2C%22purpose%22%3A%22gcp-georeferencing%22%2C%22transformation%22%3A%7B%22type%22%3A%22polynomial%22%2C%22order%22%3A0%7D%2C%22features%22%3A%5B%7B%22type%22%3A%22Feature%22%2C%22properties%22%3A%7B%22pixelCoords%22%3A%5B835.25%2C1667.5%5D%7D%2C%22geometry%22%3A%7B%22type%22%3A%22Point%22%2C%22coordinates%22%3A%5B-71.0643878699%2C42.3593524428%5D%7D%7D%2C%7B%22type%22%3A%22Feature%22%2C%22properties%22%3A%7B%22pixelCoords%22%3A%5B768.75%2C1725%5D%7D%2C%22geometry%22%3A%7B%22type%22%3A%22Point%22%2C%22coordinates%22%3A%5B-71.0650771976%2C42.3588351454%5D%7D%7D%2C%7B%22type%22%3A%22Feature%22%2C%22properties%22%3A%7B%22pixelCoords%22%3A%5B1782.25%2C1091.25%5D%7D%2C%22geometry%22%3A%7B%22type%22%3A%22Point%22%2C%22coordinates%22%3A%5B-71.0539218904%2C42.3643190737%5D%7D%7D%2C%7B%22type%22%3A%22Feature%22%2C%22properties%22%3A%7B%22pixelCoords%22%3A%5B1884.125%2C873.25%5D%7D%2C%22geometry%22%3A%7B%22type%22%3A%22Point%22%2C%22coordinates%22%3A%5B-71.0527578117%2C42.3662473526%5D%7D%7D%2C%7B%22type%22%3A%22Feature%22%2C%22properties%22%3A%7B%22pixelCoords%22%3A%5B1403.375%2C750.25%5D%7D%2C%22geometry%22%3A%7B%22type%22%3A%22Point%22%2C%22coordinates%22%3A%5B-71.0580404223%2C42.3672679489%5D%7D%7D%2C%7B%22type%22%3A%22Feature%22%2C%22properties%22%3A%7B%22pixelCoords%22%3A%5B1534.625%2C635.5%5D%7D%2C%22geometry%22%3A%7B%22type%22%3A%22Point%22%2C%22coordinates%22%3A%5B-71.0566295803%2C42.3682191695%5D%7D%7D%2C%7B%22type%22%3A%22Feature%22%2C%22properties%22%3A%7B%22pixelCoords%22%3A%5B1445.375%2C706%5D%7D%2C%22geometry%22%3A%7B%22type%22%3A%22Point%22%2C%22coordinates%22%3A%5B-71.0573966921%2C42.3677514879%5D%7D%7D%2C%7B%22type%22%3A%22Feature%22%2C%22properties%22%3A%7B%22pixelCoords%22%3A%5B918.75%2C1656.5%5D%7D%2C%22geometry%22%3A%7B%22type%22%3A%22Point%22%2C%22coordinates%22%3A%5B-71.0635577262%2C42.3594277577%5D%7D%7D%5D%7D%7D%5D%7D)

And for TileJSON:

- [https://allmaps.xyz/tiles.json?annotation=%7B%22type%22%3A%22AnnotationPage…](https://allmaps.xyz/tiles.json?annotation=%7B%22type%22%3A%22AnnotationPage%22%2C%22%40context%22%3A%5B%22http%3A%2F%2Fwww.w3.org%2Fns%2Fanno.jsonld%22%5D%2C%22items%22%3A%5B%7B%22id%22%3A%229e8b16102ca3f159%22%2C%22type%22%3A%22Annotation%22%2C%22%40context%22%3A%5B%22http%3A%2F%2Fwww.w3.org%2Fns%2Fanno.jsonld%22%2C%22http%3A%2F%2Fgeojson.org%2Fgeojson-ld%2Fgeojson-context.jsonld%22%2C%22http%3A%2F%2Fiiif.io%2Fapi%2Fpresentation%2F3%2Fcontext.json%22%5D%2C%22motivation%22%3A%22georeferencing%22%2C%22target%22%3A%7B%22type%22%3A%22Image%22%2C%22source%22%3A%22https%3A%2F%2Fiiif.digitalcommonwealth.org%2Fiiif%2F2%2Fcommonwealth%3A9s161b03w%2Ffull%2Ffull%2F0%2Fdefault.jpg%22%2C%22service%22%3A%5B%7B%22%40id%22%3A%22https%3A%2F%2Fiiif.digitalcommonwealth.org%2Fiiif%2F2%2Fcommonwealth%3A9s161b03w%22%2C%22type%22%3A%22ImageService2%22%7D%5D%2C%22selector%22%3A%7B%22type%22%3A%22SvgSelector%22%2C%22value%22%3A%22%3Csvg%20width%3D%5C%222589%5C%22%20height%3D%5C%224088%5C%22%3E%3Cpolygon%20points%3D%5C%220%2C0%202589%2C0%202589%2C4088%200%2C4088%5C%22%20%2F%3E%3C%2Fsvg%3E%22%7D%7D%2C%22body%22%3A%7B%22type%22%3A%22FeatureCollection%22%2C%22purpose%22%3A%22gcp-georeferencing%22%2C%22transformation%22%3A%7B%22type%22%3A%22polynomial%22%2C%22order%22%3A0%7D%2C%22features%22%3A%5B%7B%22type%22%3A%22Feature%22%2C%22properties%22%3A%7B%22pixelCoords%22%3A%5B835.25%2C1667.5%5D%7D%2C%22geometry%22%3A%7B%22type%22%3A%22Point%22%2C%22coordinates%22%3A%5B-71.0643878699%2C42.3593524428%5D%7D%7D%2C%7B%22type%22%3A%22Feature%22%2C%22properties%22%3A%7B%22pixelCoords%22%3A%5B768.75%2C1725%5D%7D%2C%22geometry%22%3A%7B%22type%22%3A%22Point%22%2C%22coordinates%22%3A%5B-71.0650771976%2C42.3588351454%5D%7D%7D%2C%7B%22type%22%3A%22Feature%22%2C%22properties%22%3A%7B%22pixelCoords%22%3A%5B1782.25%2C1091.25%5D%7D%2C%22geometry%22%3A%7B%22type%22%3A%22Point%22%2C%22coordinates%22%3A%5B-71.0539218904%2C42.3643190737%5D%7D%7D%2C%7B%22type%22%3A%22Feature%22%2C%22properties%22%3A%7B%22pixelCoords%22%3A%5B1884.125%2C873.25%5D%7D%2C%22geometry%22%3A%7B%22type%22%3A%22Point%22%2C%22coordinates%22%3A%5B-71.0527578117%2C42.3662473526%5D%7D%7D%2C%7B%22type%22%3A%22Feature%22%2C%22properties%22%3A%7B%22pixelCoords%22%3A%5B1403.375%2C750.25%5D%7D%2C%22geometry%22%3A%7B%22type%22%3A%22Point%22%2C%22coordinates%22%3A%5B-71.0580404223%2C42.3672679489%5D%7D%7D%2C%7B%22type%22%3A%22Feature%22%2C%22properties%22%3A%7B%22pixelCoords%22%3A%5B1534.625%2C635.5%5D%7D%2C%22geometry%22%3A%7B%22type%22%3A%22Point%22%2C%22coordinates%22%3A%5B-71.0566295803%2C42.3682191695%5D%7D%7D%2C%7B%22type%22%3A%22Feature%22%2C%22properties%22%3A%7B%22pixelCoords%22%3A%5B1445.375%2C706%5D%7D%2C%22geometry%22%3A%7B%22type%22%3A%22Point%22%2C%22coordinates%22%3A%5B-71.0573966921%2C42.3677514879%5D%7D%7D%2C%7B%22type%22%3A%22Feature%22%2C%22properties%22%3A%7B%22pixelCoords%22%3A%5B918.75%2C1656.5%5D%7D%2C%22geometry%22%3A%7B%22type%22%3A%22Point%22%2C%22coordinates%22%3A%5B-71.0635577262%2C42.3594277577%5D%7D%7D%5D%7D%7D%5D%7D)

### Retina tiles

All PNG and TileJSON URLs are also available in a 512 × 512 pixel retina version. To get retina tiles, add `@2x` to the end of the URL:

- https://allmaps.xyz/manifests/a0d6d3379cfd9f0a/15/16833/10770@2x.png
- https://allmaps.xyz/manifests/a0d6d3379cfd9f0a/tiles@2x.json

### URL parameters

| Parameter             | Description         | Allowed values                          | Example                           |
| :-------------------- | :------------------ | :-------------------------------------- | :-------------------------------- |
| `transformation.type` | Transformation type | `"polynomial"` \| `"thin-plate-spline"` | `?transformation.type=polynomial` |

### Tile errors

By default, a failed tile request returns HTTP `200` with a diagnostic PNG or
WebP so map clients can display the error. Add `?error=status` to a tile URL to
receive the same diagnostic image with an HTTP error status. Use `&error=status`
if the URL already has query parameters. You can also add it to a TileJSON URL
to include it in the generated tile URLs. Successful tiles still return HTTP
`200`.

Diagnostic tiles include these headers in both modes. Browser JavaScript can
read them on cross-origin responses.

- `X-Allmaps-Error` gives a machine-readable error code, such as `source-info`
  or `source-image`.
- `X-Allmaps-Error-Message` gives a human-readable description.
- `X-Allmaps-Error-Status` gives the HTTP status assigned by Allmaps. This is
  the response status with `error=status`.
- `X-Allmaps-Upstream-Status` gives the HTTP status returned by the source
  server, when available.

For example, if a IIIF server returns `403`, a tile requested with `error=status`
returns HTTP `502`, with `403` in `X-Allmaps-Upstream-Status`. Diagnostic tiles
use `Cache-Control: no-store` in both modes. Some map clients discard images
with HTTP error statuses, so use the default mode if the diagnostic image needs
to appear in those clients.
