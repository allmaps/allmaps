import { createWriteStream } from 'node:fs'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { once } from 'node:events'

import { generateAnnotation } from '@allmaps/annotation'
import { generateFeature } from '@allmaps/api-shared'

import {
  addMapDomain,
  getDomain,
  serializeDomainCounts,
  type DomainCounts
} from './domains.ts'
import { tileMetadata } from './tile-metadata.ts'
import { getTileBand, footprintBounds, outlineZoomRange } from './tile-bands.ts'

import type { ApiMap } from '@allmaps/api-shared/types'
import type { Writable } from 'node:stream'

type DataExportWritersOptions = {
  outputDirectory: string
  includeDomainCounts?: boolean
  tilesOnly?: boolean
}

type DataExportFile = {
  filename: string
  size: number
}

export type OrganizationMetadata = {
  organizationId: string
  organizationName?: string
  isPartner: boolean
}

export type DataExportWriters = {
  close: () => Promise<void>
  writeMap: (map: ApiMap, organization?: OrganizationMetadata) => Promise<void>
}

const dataExportFilenames = [
  'maps.json',
  'maps.ndjson',
  'maps.geojson',
  'maps.geojsonl',
  'maps-flattened.geojson',
  'annotations.json'
]

export async function createDataExportWriters({
  outputDirectory,
  tilesOnly = false,
  includeDomainCounts = true
}: DataExportWritersOptions): Promise<DataExportWriters> {
  await mkdir(outputDirectory, { recursive: true })

  const flattened = await createFlattenedGeojsonWriter(outputDirectory)
  const mapsNdjson = createWriteStream(join(outputDirectory, 'maps.ndjson'))
  if (tilesOnly) {
    return {
      async writeMap(map, organization) {
        await write(mapsNdjson, `${JSON.stringify(map)}\n`)
        await flattened.writeMap(map, organization)
      },
      async close() {
        await Promise.all([close(mapsNdjson), flattened.close()])
      }
    }
  }

  const mapsJson = createWriteStream(join(outputDirectory, 'maps.json'))
  const mapsGeojson = createWriteStream(join(outputDirectory, 'maps.geojson'))
  const mapsGeojsonl = createWriteStream(join(outputDirectory, 'maps.geojsonl'))
  const annotationsJson = createWriteStream(
    join(outputDirectory, 'annotations.json')
  )

  const domainCounts: DomainCounts = new Map()
  let isFirstMap = true

  await write(mapsJson, '[')
  await write(mapsGeojson, '{"type":"FeatureCollection","features":[')
  await write(
    annotationsJson,
    '{"@context":"http://www.w3.org/ns/anno.jsonld","type":"AnnotationPage","items":['
  )

  return {
    async writeMap(map, organization) {
      const separator = isFirstMap ? '' : ','
      const annotation = generateAnnotation(map)

      if (includeDomainCounts) {
        addMapDomain(domainCounts, map)
      }

      await write(mapsJson, `${separator}${JSON.stringify(map)}`)
      await write(mapsNdjson, `${JSON.stringify(map)}\n`)
      await write(
        mapsGeojson,
        `${separator}${JSON.stringify(generateFeature(map))}`
      )
      await write(mapsGeojsonl, `${JSON.stringify(generateFeature(map))}\n`)
      await flattened.writeMap(map, organization)
      await write(annotationsJson, `${separator}${JSON.stringify(annotation)}`)

      isFirstMap = false
    },
    async close() {
      await write(mapsJson, ']')
      await write(mapsGeojson, ']}')
      await write(annotationsJson, ']}')

      await Promise.all([
        close(mapsJson),
        close(mapsNdjson),
        close(mapsGeojson),
        close(mapsGeojsonl),
        flattened.close(),
        close(annotationsJson)
      ])

      if (includeDomainCounts) {
        await writeFile(
          join(outputDirectory, 'domains-counted.json'),
          `${JSON.stringify(serializeDomainCounts(domainCounts), null, 2)}\n`
        )
      }

      await writeFilesManifest(outputDirectory, includeDomainCounts)
    }
  }
}

async function createFlattenedGeojsonWriter(
  outputDirectory: string
): Promise<DataExportWriters> {
  const stream = createWriteStream(
    join(outputDirectory, 'maps-flattened.geojson')
  )
  await write(stream, '{"type":"FeatureCollection","features":[')
  let separator = ''

  return {
    async writeMap(map, organization) {
      await write(
        stream,
        `${separator}${JSON.stringify(generateFlattenedFeature(map, organization))}`
      )
      separator = ','
    },
    async close() {
      await write(stream, ']}')
      await close(stream)
    }
  }
}

async function write(stream: Writable, chunk: string) {
  if (!stream.write(chunk)) {
    await once(stream, 'drain')
  }
}

async function close(stream: Writable) {
  stream.end()
  await once(stream, 'finish')
}

function generateFlattenedFeature(
  map: ApiMap,
  organization?: OrganizationMetadata
) {
  const feature = generateFeature(map)
  const mapUrl = getRequiredString(map._allmaps?.id ?? map.id, 'map id')
  const modified = getRequiredString(map.modified, 'map modified date')
  const tileBand = getTileBand(map._allmaps?.area)
  const ring = map.geoMask?.coordinates[0]
  const extent = ring?.length ? footprintBounds(ring) : { width: 0, height: 0 }

  return {
    type: 'Feature',
    tippecanoe: {
      layer: tileBand.layer,
      ...outlineZoomRange(extent.width, extent.height)
    },
    properties: {
      mapId: getLastPathPart(mapUrl),
      tileBand: tileBand.id,
      modified: Math.floor(Date.parse(modified) / 1000),
      id: mapUrl,
      scale: map._allmaps?.scale,
      area: map._allmaps?.area,
      year: map._allmaps?.year,
      ...tileMetadata(map),
      ...organization,
      resourceId: map.resource.id,
      resourceType: map.resource.type,
      resourceWidth: map.resource.width,
      resourceHeight: map.resource.height,
      imageServiceDomain: getDomain(map.resource.id)
    },
    geometry: feature.geometry
  }
}

function getRequiredString(value: string | undefined, name: string) {
  if (!value) {
    throw new Error(`Missing ${name}`)
  }

  return value
}

function getLastPathPart(url: string) {
  try {
    const parsedUrl = new URL(url)
    const pathParts = parsedUrl.pathname.split('/').filter(Boolean)

    return pathParts.at(-1) ?? url
  } catch {
    return url
  }
}

async function writeFilesManifest(
  outputDirectory: string,
  includeDomainCounts: boolean
) {
  const filenames = includeDomainCounts
    ? [...dataExportFilenames, 'domains-counted.json']
    : dataExportFilenames

  const files: DataExportFile[] = await Promise.all(
    filenames.map(async (filename) => ({
      filename,
      size: (await stat(join(outputDirectory, filename))).size
    }))
  )

  await writeFile(
    join(outputDirectory, 'files.json'),
    `${JSON.stringify({ files }, null, 2)}\n`
  )
}
