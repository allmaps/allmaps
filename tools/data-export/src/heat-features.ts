import { readFile } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'

import { createHeatIndex, interiorLongitude } from './heat-points.ts'
import { footprintBounds, outlineMaxZoom } from './tile-bands.ts'
import { sourceBands, readTileData } from './tile-data.ts'
import { latestFootprints } from './group-footprints.ts'

async function* heatFeatures(path: string, dataPath: string) {
  const data = await readTileData(dataPath)
  const collection = JSON.parse(await readFile(path, 'utf8'))
  const heat = createHeatIndex(outlineMaxZoom)
  for (const [, feature] of latestFootprints(collection.features)) {
    const rings = feature.geometry!.coordinates
    const { id, year, organizationId, isPartner, hasAnalysisIssues } =
      feature.properties
    const { south, north, width, height } = footprintBounds(rings[0])
    if (!(width > 0 && height > 0)) continue
    const latitude = (south + north) / 2
    const longitude = interiorLongitude(rings, latitude)
    if (longitude !== undefined) {
      // Dimensions are Web Mercator pixels at zoom zero.
      yield* heat.add(
        {
          id,
          longitude: ((((longitude + 180) % 360) + 360) % 360) - 180,
          latitude,
          year,
          hasAnalysisIssues,
          ...sourceBands(data.get(id)?.counts),
          organizationId: isPartner ? organizationId : undefined,
          width,
          height
        },
        rings
      )
    }
  }
  yield* heat.aggregates()
}

await pipeline(heatFeatures(process.argv[2], process.argv[3]), process.stdout)
