import { currentMapAnalysis } from './map-analysis.js'
import { currentThumbnailMetadata } from './thumbnails.js'
import { currentMapColors } from './map-processes.js'
import { eq, sql, type SQL } from 'drizzle-orm'
import { schema } from '@allmaps/db/schema'
import { mapYear } from './map-year.js'
import { canonicalImageIdSql } from './image-aliases.js'
import { mapFilters, imageFilters } from './map-filters.js'

import {
  generateAnnotationPage,
  generateSingleAnnotation
} from '@allmaps/annotation'

import { ResponseError, clampLimit } from '@allmaps/api-shared'

import {
  generateFeature,
  generateFeatureCollection
} from '../shared/geojson.js'
import { fromDbRow } from '../shared/maps.js'

import type { Polygon } from 'geojson'

import { paginationWhere, cursorTimestamp } from '../shared/pagination.js'

import type { Db } from '@allmaps/db'

import type { DbRow, MapsQueryParams, ResponseOptions } from '../types.js'

function addRandomMapFilters(params: Partial<MapsQueryParams>) {
  return {
    gt: params.randomMapIdOp === 'gt' ? params.randomMapId : undefined,
    lte: params.randomMapIdOp === 'lte' ? params.randomMapId : undefined
  }
}

export async function queryMaps(
  annotationsBaseUrl: string,
  thumbnailsBaseUrl: string,
  db: Db,
  params: Partial<MapsQueryParams>,
  responseOptions?: Partial<ResponseOptions>
) {
  const defaultResponseOptions: ResponseOptions = {
    format: 'map',
    expectRows: false,
    singular: true,
    resultScope: 'bounded'
  }

  responseOptions = {
    ...defaultResponseOptions,
    ...responseOptions
  }

  const isGeospatialQuery =
    params.intersectsWith || params.containedBy ? true : false
  const onlyLatest = !(params.checksum || params.imageChecksum)
  const imageId =
    onlyLatest && params.imageId
      ? canonicalImageIdSql(params.imageId)
      : params.imageId
  // Explicit historical versions remain available even when archived.
  const excludeArchived = onlyLatest && responseOptions.excludeArchived

  const pagination =
    !responseOptions.singular &&
    responseOptions.resultScope === 'bounded' &&
    !params.randomMapId
      ? params.pagination
      : undefined
  const columns = (maps: typeof schema.maps) => [
    isGeospatialQuery ? maps.scale : maps.updatedAt,
    maps.id,
    maps.imageId,
    maps.checksum,
    maps.version
  ]
  let rows = await db.query.maps.findMany({
    columns: {
      id: true,
      imageId: true,
      version: true,
      map: true,
      checksum: true,
      imageChecksum: true,
      scale: true,
      area: true,
      createdAt: true,
      updatedAt: true
    },
    extras: {
      analysis: (map) => currentMapAnalysis(db, map),
      prominentColors: (map) => currentMapColors(db, map),
      year: (map) => mapYear(db, map.imageId),
      ...(pagination && !isGeospatialQuery
        ? {
            cursorTimestamp: (maps: typeof schema.maps) =>
              sql<string>`${maps.updatedAt}::text`.as('cursorTimestamp')
          }
        : {}),
      geoMask: (maps, { sql }) =>
        responseOptions.format === 'geojson'
          ? sql<Polygon>`ST_AsGeoJSON(${maps.geoMask})::json`.as('geoMask')
          : sql<Polygon>`NULL`.as('geoMask')
    },
    with: {
      image: {
        columns: {
          id: true,
          uri: true,
          embedded: true
        },
        extras: { thumbnails: (image) => currentThumbnailMetadata(db, image) },
        with: {
          canvases: {
            columns: {
              id: true,
              uri: true,
              label: true
            },
            where: params.canvasId
              ? {
                  id: {
                    eq: params.canvasId
                  }
                }
              : undefined,
            with: {
              manifests: {
                columns: {
                  id: true,
                  uri: true,
                  label: true
                },
                where: params.manifestId
                  ? {
                      id: {
                        eq: params.manifestId
                      }
                    }
                  : undefined
              }
            }
          },
          organizationUrl: {
            columns: {
              url: true
            },
            with: {
              organization: {
                columns: {
                  id: true,
                  name: true,
                  homepage: true,
                  plan: true,
                  slug: true
                }
              }
            }
          }
        }
      }
    },
    where: {
      archived: { eq: excludeArchived ? false : undefined },
      ...mapFilters(params),
      AND: [
        ...(pagination?.cursor
          ? [
              {
                RAW: (maps: typeof schema.maps) =>
                  paginationWhere(pagination, columns(maps), 'desc')!
              }
            ]
          : []),
        {
          id: {
            eq: params.mapId,
            ...addRandomMapFilters(params)
          }
        },
        {
          RAW:
            imageId === undefined
              ? undefined
              : (maps) => eq(maps.imageId, imageId)
        },
        {
          latest: { eq: onlyLatest ? true : undefined }
        },
        {
          geoMask: { isNotNull: onlyLatest ? true : undefined }
        },
        {
          imageChecksum: {
            eq: params.imageChecksum
          }
        },
        {
          checksum: {
            eq: params.checksum
          }
        }
      ],
      image: {
        archived: { eq: excludeArchived ? false : undefined },
        ...imageFilters(params),
        organizationUrl: params.organizationSlug
          ? {
              organization: {
                slug: {
                  eq: params.organizationSlug
                }
              }
            }
          : undefined
      }
    },
    orderBy: (maps, { asc, desc }) => {
      if (pagination) return columns(maps).map((column) => desc(column))
      if (params.randomMapId) {
        return asc(maps.id)
      } else if (isGeospatialQuery) {
        return desc(maps.scale)
      } else {
        return desc(maps.updatedAt)
      }
    },
    limit: responseOptions.singular
      ? 1
      : responseOptions.resultScope === 'complete'
        ? undefined
        : (pagination?.fetchLimit ?? clampLimit(params.limit, params.userRole))
  })

  if (pagination)
    rows = await pagination.finish(rows, (row) => [
      isGeospatialQuery ? row.scale : cursorTimestamp(row),
      row.id,
      row.imageId,
      row.checksum,
      row.version
    ])

  if (
    !pagination &&
    rows.length === 0 &&
    (responseOptions.expectRows ||
      (responseOptions.expectIiifResource &&
        !(await iiifScopeExists(db, params, imageId))))
  ) {
    let message = 'Not found'
    if (params.mapId) {
      if (params.checksum) {
        message = `Map not found: ${params.mapId} with version ${params.checksum}`
      } else {
        message = `Map not found: ${params.mapId}`
      }
    } else if (params.imageId) {
      if (params.imageChecksum) {
        message = `Image not found: ${params.imageId} with checksum ${params.imageChecksum}`
      } else {
        message = `Image not found: ${params.imageId}`
      }
    } else if (params.manifestId) {
      message = `Manifest not found: ${params.manifestId}`
    }

    throw new ResponseError(message, 404)
  }

  if (responseOptions.format === 'annotation') {
    const annotationFromRow = (row: DbRow) =>
      generateSingleAnnotation(
        fromDbRow(row, annotationsBaseUrl, thumbnailsBaseUrl)
      )

    if (responseOptions.singular) return annotationFromRow(rows[0])

    return {
      id: responseOptions.id,
      ...generateAnnotationPage(rows.map(annotationFromRow))
    }
  }

  const apiMaps = rows.map((row) =>
    fromDbRow(row, annotationsBaseUrl, thumbnailsBaseUrl)
  )
  if (responseOptions.format === 'map') {
    return responseOptions.singular ? apiMaps[0] : apiMaps
  } else if (responseOptions.format === 'geojson') {
    return responseOptions.singular
      ? generateFeature(apiMaps[0])
      : generateFeatureCollection(apiMaps)
  } else {
    throw new Error(`Invalid responseFormat: ${responseOptions.format}`)
  }
}

async function iiifScopeExists(
  db: Db,
  params: Partial<MapsQueryParams>,
  imageId: SQL<string> | string | undefined
) {
  const columns = { id: true } as const
  if (params.imageChecksum) {
    return db.query.maps.findFirst({
      columns,
      where: { imageId: params.imageId, imageChecksum: params.imageChecksum }
    })
  }
  if (imageId !== undefined)
    return db.query.images.findFirst({
      columns,
      where: { archived: false, RAW: (images) => eq(images.id, imageId) }
    })
  if (params.canvasId)
    return db.query.canvases.findFirst({
      columns,
      where: { id: params.canvasId }
    })
  if (params.manifestId)
    return db.query.manifests.findFirst({
      columns,
      where: { id: params.manifestId }
    })
}
