import { currentMapAnalysis } from './map-analysis.js'
import { currentThumbnailMetadata } from './thumbnails.js'
import { currentMapColors } from './map-processes.js'
import { asc, desc, eq, sql, type SQL } from 'drizzle-orm'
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

  // Most manifest annotation requests miss. Avoid planning the full map
  // query for an unknown manifest and reuse the check for empty pages.
  const checkManifestFirst =
    responseOptions.expectIiifResource && !!params.manifestId
  if (checkManifestFirst && !(await iiifScopeExists(db, params, imageId))) {
    throw new ResponseError(`Manifest not found: ${params.manifestId}`, 404)
  }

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
  const selection = {
    where: {
      archived: { eq: excludeArchived ? false : undefined },
      ...mapFilters(db, params),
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
              : (maps: typeof schema.maps) => eq(maps.imageId, imageId)
        },
        {
          latest: { eq: onlyLatest ? true : undefined }
        },
        {
          geoMask: { isNotNull: onlyLatest ? (true as const) : undefined }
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
    orderBy: (maps: typeof schema.maps) => {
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
  }

  // Keep selective IIIF joins in the original query so Postgres can start
  // with the requested publisher, manifest or canvas.
  const { image, ...mapWhere } = selection.where
  const spatialPage =
    isGeospatialQuery &&
    selection.limit !== undefined &&
    !responseOptions.singular &&
    !params.randomMapId &&
    !image.domain.eq &&
    !image.canvases &&
    !params.manifestDomain &&
    !image.organizationUrl
      ? spatialPageKeys(selection.limit)
      : undefined

  function spatialPageKeys(limit: number) {
    // Sort only map keys. Check images in that order until the page is full,
    // before loading canvases, manifests and other details.
    const candidates = db.query.maps.findMany({
      columns: {
        id: true,
        imageId: true,
        checksum: true,
        version: true,
        scale: true
      },
      where: mapWhere,
      orderBy: selection.orderBy
    })
    const visibleImage = db.query.images.findFirst({
      columns: { id: true },
      where: {
        ...image,
        RAW: (images) => eq(images.id, sql`candidate."imageId"`)
      }
    })
    const order = pagination
      ? sql`scale desc, id desc, "imageId" desc, checksum desc, version desc`
      : sql`scale desc`
    return sql`
      select candidate.id, candidate."imageId", candidate.checksum, candidate.version
      from (${candidates.getSQL()}) as candidate
      inner join lateral (${visibleImage.getSQL()}) as visible on true
      order by ${order}
      limit ${limit}
    `
  }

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
    orderBy: selection.orderBy,
    limit: selection.limit,
    where: spatialPage
      ? {
          RAW: (maps) =>
            sql`(${maps.id}, ${maps.imageId}, ${maps.checksum}, ${maps.version}) in (${spatialPage})`
        }
      : selection.where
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
        !checkManifestFirst &&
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
