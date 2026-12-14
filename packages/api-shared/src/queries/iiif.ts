import {
  and,
  arrayContains,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  lt,
  lte,
  ne,
  notExists,
  sql,
  type SQL
} from 'drizzle-orm'
import { alias, unionAll } from 'drizzle-orm/pg-core'

import { generateId } from '@allmaps/id'
import {
  generateRandomId,
  generateId as generateImageHash
} from '@allmaps/id/sync'
import {
  fetchJson,
  fetchUrl,
  isValidHttpUrl,
  ResourceFetchError
} from '@allmaps/stdlib'
import { Manifest, Image, generateIiifChecksum } from '@allmaps/iiif-parser'

import { schema } from '@allmaps/db/schema'

import { ResponseError, clampLimit } from '@allmaps/api-shared'
import { parseStoredNullableLanguageString } from '../shared/stored-json.js'

import type { LanguageString } from '@allmaps/iiif-parser'
import {
  EditedImageAliasError,
  canonicalImageIdSql,
  editedImageGroups,
  hasImageEdits,
  repointImageGroup,
  lockImageIds,
  registerImageAliases
} from './image-aliases.js'
import type { Db, DbOrTx, DbTransaction } from '@allmaps/db'
import { paginationWhere } from '../shared/pagination.js'
import type { Pagination } from '../shared/pagination.js'
import type { UserRole } from '../shared/limits.js'

const iiifRequestOptions = {
  headers: { 'User-Agent': 'Allmaps API (+https://allmaps.org/)' }
}

type DbManifest = {
  id: string
  uri: string
  createdAt: Date
  updatedAt: Date
  label: LanguageString | null
  fetched: boolean
  organizationUrl: {
    organization: {
      id: string
    } | null
  } | null
  canvases: {
    id: string
    uri: string
    imageServicesIndexed?: boolean
    images: {
      id: string
      uri: string
      containsMaps: boolean | null
      maps: {
        id: string
      }[]
    }[]
  }[]
}

type DbCanvas = {
  id: string
  uri: string
  label: LanguageString | null
  width: number
  height: number
  updatedAt: Date
  createdAt: Date
  organizationUrl: {
    organization: {
      id: string
    } | null
  } | null
  images: {
    id: string
    uri: string
    containsMaps: boolean | null
    maps: {
      id: string
    }[]
  }[]
  manifests: {
    id: string
    uri: string
    label: LanguageString | null
  }[]
}

type DbImage = {
  id: string
  uri: string
  width: number | null
  height: number | null
  embedded: boolean
  containsMaps: boolean | null
  updatedAt: Date
  createdAt: Date
  fetched: boolean
  organizationUrl: {
    organization: {
      id: string
    } | null
  } | null
  maps: {
    id: string
  }[]
  canvases: {
    id: string
    uri: string
    label: LanguageString | null
    manifests: {
      id: string
      uri: string
      label: LanguageString | null
    }[]
  }[]
}

type CreateIiifOptions = {
  signal?: AbortSignal
  editedImage?: { uri: string; serviceUri?: string }
  verifiedSource?: { url: string; data: unknown }
  allowedUrlDomains?: string[]
  allowedParsedUriDomains?: string[]
}

function getHttpUrlDomain(url: string) {
  let parsedUrl: URL

  try {
    parsedUrl = new URL(url)
  } catch {
    throw new ResponseError('Invalid URL', 400)
  }

  // TODO: maybe only accept HTTPS URLs? Here and in other parts of the codebase?
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new ResponseError('URL must use http or https', 400)
  }

  return parsedUrl.hostname.toLowerCase()
}

function assertAllowedDomain(
  domain: string,
  allowedDomains: string[] | undefined
) {
  if (allowedDomains && !allowedDomains.includes(domain)) {
    throw new ResponseError(`Domain not allowed: ${domain}`, 403)
  }
}

// Publisher URLs can include signed query strings. Keep credentials out of errors.
function diagnosticUrl(value: string) {
  const url = new URL(value)
  return url.origin + url.pathname + (url.search ? '?…' : '')
}

export function describeIiifResponse(
  requested: string,
  response: Response,
  final = response.url || requested
) {
  return `requested ${diagnosticUrl(requested)}, final ${diagnosticUrl(final)}, HTTP ${response.status}, content-type ${response.headers.get('content-type') || '(missing)'}`
}

export function looksLikeHtml(prefix: string) {
  return /^\s*(?:<!doctype\s+html\b|<html\b|<head\b|<body\b)/i.test(prefix)
}

export type PublisherFetch = (
  url: string,
  init: RequestInit
) => Promise<Response>

export class PublisherHtmlError extends Error {
  readonly challenge: boolean

  constructor(message: string, html: string) {
    super(message)
    this.challenge = isPublisherChallenge(html)
  }
}

export function isPublisherChallenge(html: string) {
  return /(?:class=["'][^"']*(?:g-recaptcha|h-captcha|cf-turnstile)|\/cdn-cgi\/challenge-platform\/|<title[^>]*>[^<]*captcha|verify (?:that )?you are human)/i.test(
    html.slice(0, 8192)
  )
}

// Scoped imports must validate redirects before making another request.
export async function fetchIiifResource(
  url: string,
  allowedDomains?: string[],
  signal?: AbortSignal,
  publisherFetch?: PublisherFetch
) {
  const requestOptions = { ...iiifRequestOptions, signal }
  const requested = url

  const maxRedirects = 5
  for (let redirects = 0; redirects <= maxRedirects; redirects++) {
    if (allowedDomains)
      assertAllowedDomain(getHttpUrlDomain(url), allowedDomains)
    const manualRedirect = Boolean(allowedDomains || publisherFetch)
    const init: RequestInit = {
      ...requestOptions,
      redirect: manualRedirect ? 'manual' : 'follow'
    }
    let response: Response
    try {
      response = await (publisherFetch ?? fetch)(url, init)
    } catch (error) {
      if (publisherFetch) throw error
      // Preserve the usual IIIF network error handling.
      return fetchUrl(diagnosticUrl(url), requestOptions, () =>
        Promise.reject(error)
      )
    }
    const location = response.headers.get('Location')
    if (
      !manualRedirect ||
      !location ||
      ![301, 302, 303, 307, 308].includes(response.status)
    ) {
      if (response.ok) return response
      await response.body?.cancel()
      throw new ResourceFetchError('http', requested, {
        status: response.status,
        statusText: response.statusText,
        message:
          'IIIF publisher request failed: ' +
          describeIiifResponse(requested, response, response.url || url)
      })
    }
    await response.body?.cancel()
    try {
      const target = new URL(location, url)
      if (!['http:', 'https:'].includes(target.protocol)) throw new Error()
      url = target.href
    } catch {
      throw new ResponseError('Invalid IIIF redirect URL', 502)
    }
  }
  throw new ResponseError('Too many IIIF redirects', 502)
}

export async function fetchIiifDocument(
  url: string,
  kind: 'manifest' | 'image',
  allowedDomains?: string[],
  signal?: AbortSignal,
  publisherFetch?: PublisherFetch
) {
  const response = await fetchIiifResource(
    url,
    allowedDomains,
    signal,
    publisherFetch
  )
  const text = await response.text()
  try {
    const data: unknown = JSON.parse(text)
    return { data, url: response.url || url }
  } catch {
    const expected =
      kind === 'manifest' ? 'a IIIF manifest' : 'IIIF image information'
    const html =
      looksLikeHtml(text) ||
      response.headers.get('content-type')?.includes('text/html')
    const message = `Expected ${expected}, received ${html ? 'HTML' : 'invalid JSON'}: ${describeIiifResponse(url, response)}`
    if (html) throw new PublisherHtmlError(message, text)
    throw new Error(message)
  }
}

function fromDbManifest(restBaseUrl: string, dbManifest: DbManifest) {
  return {
    ...dbManifest,
    label: parseStoredNullableLanguageString(dbManifest.label),
    organization: dbManifest.organizationUrl?.organization
      ? {
          id: `${restBaseUrl}/organizations/${dbManifest.organizationUrl.organization.id}`
        }
      : undefined,
    canvases: dbManifest.canvases.map((canvas) => ({
      ...canvas,
      id: `${restBaseUrl}/canvases/${canvas.id}`,
      images: canvas.images.map((image) => ({
        ...image,
        id: `${restBaseUrl}/images/${image.id}`,
        maps: image.maps.map((map) => ({
          id: `${restBaseUrl}/maps/${map.id}`
        }))
      }))
    })),
    organizationUrl: undefined,
    id: `${restBaseUrl}/manifests/${dbManifest.id}`
  }
}

function fromDbImage(restBaseUrl: string, dbImage: DbImage) {
  return {
    ...dbImage,
    organization: dbImage.organizationUrl?.organization
      ? {
          id: `${restBaseUrl}/organizations/${dbImage.organizationUrl.organization.id}`
        }
      : undefined,
    id: `${restBaseUrl}/images/${dbImage.id}`,
    maps: dbImage.maps.map((map) => ({
      id: `${restBaseUrl}/maps/${map.id}`
    })),
    canvases: dbImage.canvases.map((canvas) => ({
      ...canvas,
      label: parseStoredNullableLanguageString(canvas.label),
      id: `${restBaseUrl}/canvases/${canvas.id}`,
      manifests: canvas.manifests.map((manifest) => ({
        ...manifest,
        label: parseStoredNullableLanguageString(manifest.label),
        id: `${restBaseUrl}/manifests/${manifest.id}`
      }))
    })),
    organizationUrl: undefined
  }
}

function fromDbCanvas(restBaseUrl: string, dbCanvas: DbCanvas) {
  return {
    ...dbCanvas,
    label: parseStoredNullableLanguageString(dbCanvas.label),
    organization: dbCanvas.organizationUrl?.organization
      ? {
          id: `${restBaseUrl}/organizations/${dbCanvas.organizationUrl.organization.id}`
        }
      : undefined,
    id: `${restBaseUrl}/canvases/${dbCanvas.id}`,
    images: dbCanvas.images.map((image) => ({
      ...image,
      id: `${restBaseUrl}/images/${image.id}`,
      maps: image.maps.map((map) => ({
        id: `${restBaseUrl}/maps/${map.id}`
      }))
    })),
    manifests: dbCanvas.manifests.map((manifest) => ({
      ...manifest,
      label: parseStoredNullableLanguageString(manifest.label),
      id: `${restBaseUrl}/manifests/${manifest.id}`
    })),
    organizationUrl: undefined
  }
}

export async function queryImage(restBaseUrl: string, db: Db, imageId: string) {
  const details = db.query.images.findFirst({
    columns: {
      id: true,
      uri: true,
      width: true,
      height: true,
      embedded: true,
      containsMaps: true,
      updatedAt: true,
      createdAt: true
    },
    extras: {
      hasEdits: (image) =>
        sql<boolean>`${hasImageEdits(db, image.id)}`.as('has_edits'),
      fetched: (images, { sql }) =>
        sql<boolean>`${images.data} IS NOT NULL`.as('fetched')
    },
    where: { id: imageId },
    with: {
      organizationUrl: {
        columns: {},
        with: {
          organization: {
            columns: {
              id: true
            }
          }
        }
      },
      maps: {
        columns: {
          id: true
        },
        where: {
          latest: true
        }
      },
      canvases: {
        columns: {
          id: true,
          uri: true,
          label: true
        },
        with: {
          manifests: {
            columns: {
              id: true,
              uri: true,
              label: true
            }
          }
        }
      }
    }
  })

  // A redirect only needs the alias row. Evaluate the detail query (including
  // maps and canvases) only when the requested ID serves the image itself.
  const { imageAliases } = schema
  type ImageDetails = Omit<
    NonNullable<Awaited<typeof details>>,
    'createdAt' | 'updatedAt'
  > & {
    createdAt: string
    updatedAt: string
  }
  const [result] = await db
    .select({
      redirectId: imageAliases.canonicalImageId,
      image: sql<ImageDetails | null>`case when ${imageAliases.imageId} is null
        then (select row_to_json(detail) from (${details.getSQL()}) detail)
      end`
    })
    .from(sql`(values (${imageId}::text)) as requested(id)`)
    .leftJoin(
      imageAliases,
      and(
        eq(imageAliases.imageId, sql`requested.id`),
        ne(imageAliases.canonicalImageId, imageId)
      )
    )
  if (result.redirectId) return { redirectId: result.redirectId }
  if (!result.image) throw new ResponseError(`Image not found: ${imageId}`, 404)
  const image = fromDbImage(restBaseUrl, {
    ...result.image,
    createdAt: new Date(result.image.createdAt),
    updatedAt: new Date(result.image.updatedAt)
  })
  return { ...image, hasEdits: result.image.hasEdits }
}

export async function queryImages(
  restBaseUrl: string,
  db: Db,
  params: {
    imageId?: string
    imageIds?: string[]
    organizationId?: string
    georeferenced?: boolean
    pagination?: Pagination
    limit?: number
    randomImageId?: string
    randomImageIdOp?: 'gt' | 'lte'
    userRole?: UserRole
  },
  responseOptions: {
    expectRows: boolean
    singular: boolean
  } = { expectRows: false, singular: false }
) {
  const pagination =
    responseOptions.singular || params.randomImageId
      ? undefined
      : params.pagination
  let rows = await db.query.images.findMany({
    columns: {
      id: true,
      uri: true,
      width: true,
      height: true,
      embedded: true,
      containsMaps: true,
      updatedAt: true,
      createdAt: true
    },
    extras: {
      fetched: (images, { sql }) =>
        sql<boolean>`${images.data} IS NOT NULL`.as('fetched')
    },
    where: {
      RAW: (image) =>
        and(
          sql`NOT EXISTS (
            SELECT 1 FROM ${schema.imageAliases} WHERE ${schema.imageAliases.imageId} = ${image.id}
            AND ${schema.imageAliases.canonicalImageId} <> ${image.id}
          )`,
          pagination
            ? paginationWhere(pagination, [image.id], 'asc')
            : undefined,
          params.georeferenced === false
            ? sql`${image.containsMaps} IS NOT FALSE`
            : undefined
        )!,
      id: {
        eq: params.imageId,
        in: params.imageIds,
        ...(params.randomImageIdOp === 'gt'
          ? { gt: params.randomImageId }
          : params.randomImageIdOp === 'lte'
            ? { lte: params.randomImageId }
            : {})
      },
      ...(params.georeferenced !== undefined
        ? params.georeferenced
          ? {
              maps: {
                latest: true
              }
            }
          : {
              NOT: {
                maps: {
                  latest: true
                }
              }
            }
        : {}),
      organizationUrl: params.organizationId
        ? {
            organizationId: {
              eq: params.organizationId
            }
          }
        : undefined
    },
    with: {
      organizationUrl: {
        columns: {},
        with: {
          organization: {
            columns: {
              id: true
            }
          }
        }
      },
      maps: {
        columns: {
          id: true
        },
        where: {
          latest: true
        }
      },
      canvases: {
        columns: {
          id: true,
          uri: true,
          label: true
        },
        with: {
          manifests: {
            columns: {
              id: true,
              uri: true,
              label: true
            }
          }
        }
      }
    },
    orderBy:
      pagination || params.randomImageId
        ? (images, { asc }) => asc(images.id)
        : undefined,
    limit: responseOptions.singular
      ? 1
      : (pagination?.fetchLimit ?? clampLimit(params.limit, params.userRole))
  })

  if (pagination) rows = await pagination.finish(rows, (row) => [row.id])

  if (responseOptions.expectRows && rows.length === 0) {
    const message = params.imageId
      ? `Image not found: ${params.imageId}`
      : 'Images not found'
    throw new ResponseError(message, 404)
  }

  if (!pagination && params.imageIds) {
    const rowsById = new Map(rows.map((row) => [row.id, row]))
    rows = params.imageIds
      .map((imageId) => rowsById.get(imageId))
      .filter((row): row is NonNullable<typeof row> => row !== undefined)
  }
  const apiImages = rows.map((image) => fromDbImage(restBaseUrl, image))
  return responseOptions.singular ? apiImages[0] : apiImages
}

export async function queryRandomImagesByOrganizationIds(
  restBaseUrl: string,
  db: Db,
  params: {
    organizationIds: string[]
    georeferenced?: boolean
    limitPerOrganization: number
    requireOrganizationManifest?: boolean
    userRole?: UserRole
  }
) {
  const {
    images,
    organizationUrls,
    maps,
    canvasesToImages,
    manifestsToCanvases,
    manifests
  } = schema
  const requestedValues = sql.join(
    params.organizationIds.map(
      (organizationId, organizationIndex) =>
        sql`(
          ${organizationId}::text,
          ${generateRandomId()}::text,
          ${organizationIndex}::integer
        )`
    ),
    sql`, `
  )
  const requestedOrganizations = db.$with('requested_organizations').as(
    db.select({
      organizationId: sql<string>`organization_id`.as('organization_id'),
      randomId: sql<string>`random_id`.as('random_id'),
      organizationIndex: sql<number>`organization_index`.as(
        'organization_index'
      )
    }).from(sql`(VALUES ${requestedValues}) AS requested_organization (
        organization_id, random_id, organization_index
      )`)
  )
  const latestMaps = db
    .select({ id: maps.id })
    .from(maps)
    .where(and(eq(maps.imageId, images.id), eq(maps.latest, true)))
  const georeferencedFilter =
    params.georeferenced === undefined
      ? undefined
      : params.georeferenced
        ? exists(latestMaps)
        : and(notExists(latestMaps), sql`${images.containsMaps} IS NOT FALSE`)

  const manifestOrganizationUrls = alias(
    organizationUrls,
    'manifest_organization_url'
  )
  // Probe for one matching manifest per candidate. An EXISTS join can make
  // Postgres start from every manifest in the organization before limiting.
  const organizationManifestFilter = params.requireOrganizationManifest
    ? isNotNull(
        db
          .select({ id: manifests.id })
          .from(canvasesToImages)
          .innerJoin(
            manifestsToCanvases,
            eq(manifestsToCanvases.canvasId, canvasesToImages.canvasId)
          )
          .innerJoin(
            manifests,
            eq(manifests.id, manifestsToCanvases.manifestId)
          )
          .innerJoin(
            manifestOrganizationUrls,
            eq(manifestOrganizationUrls.url, manifests.domain)
          )
          .where(
            and(
              eq(canvasesToImages.imageId, images.id),
              eq(manifestOrganizationUrls.type, 'domain'),
              eq(
                manifestOrganizationUrls.organizationId,
                requestedOrganizations.organizationId
              )
            )
          )
          .limit(1)
      )
    : undefined

  function selectCandidateImages(wrap: 0 | 1, condition?: SQL) {
    // Use the (domain, id) index and stop after enough eligible images on
    // each domain. Merge the domains in ID order before limiting per organization.
    const domainImages = db
      .select({ id: images.id })
      .from(images)
      .where(
        and(
          eq(images.domain, organizationUrls.url),
          wrap === 0
            ? gt(images.id, requestedOrganizations.randomId)
            : lte(images.id, requestedOrganizations.randomId),
          notExists(
            db
              .select({ id: schema.imageAliases.imageId })
              .from(schema.imageAliases)
              .where(
                and(
                  eq(schema.imageAliases.imageId, images.id),
                  sql`${schema.imageAliases.canonicalImageId} <> ${images.id}`
                )
              )
          ),
          georeferencedFilter,
          organizationManifestFilter
        )
      )
      .orderBy(images.id)
      .limit(params.limitPerOrganization)
      .as('domain_images')

    return db
      .select({
        id: domainImages.id,
        wrap: sql<number>`${wrap}::integer`.as('wrap')
      })
      .from(organizationUrls)
      .crossJoinLateral(domainImages)
      .where(
        and(
          eq(
            organizationUrls.organizationId,
            requestedOrganizations.organizationId
          ),
          condition
        )
      )
      .orderBy(domainImages.id)
      .limit(params.limitPerOrganization)
  }

  // Only scan the start of the ID range if this organization needs more images.
  const firstImages = db.$with('first_images').as(selectCandidateImages(0))
  const candidates = unionAll(
    db.select().from(firstImages),
    selectCandidateImages(
      1,
      lt(db.$count(firstImages), params.limitPerOrganization)
    )
  ).as('candidate')
  const randomImages = db
    .with(firstImages)
    .select({ id: candidates.id, wrap: candidates.wrap })
    .from(candidates)
    .orderBy(candidates.wrap, candidates.id)
    .limit(params.limitPerOrganization)
    .as('random_image')
  const candidateRows = await db
    .with(requestedOrganizations)
    .select({ id: randomImages.id })
    .from(requestedOrganizations)
    .crossJoinLateral(randomImages)
    .orderBy(
      requestedOrganizations.organizationIndex,
      randomImages.wrap,
      randomImages.id
    )
  const imageIds = candidateRows.map(({ id }) => id)

  if (imageIds.length === 0) {
    if (params.requireOrganizationManifest) {
      return []
    }

    throw new ResponseError('Images not found', 404)
  }

  return queryImages(
    restBaseUrl,
    db,
    {
      imageIds,
      limit: imageIds.length,
      userRole: params.userRole
    },
    { expectRows: true, singular: false }
  )
}

export async function queryCanvases(
  restBaseUrl: string,
  db: Db,
  params: {
    canvasId?: string
    organizationId?: string
    georeferenced?: boolean
    limit?: number
    randomCanvasId?: string
    randomCanvasIdOp?: 'gt' | 'lte'
    userRole?: UserRole
  },
  responseOptions: {
    expectRows: boolean
    singular: boolean
  } = { expectRows: false, singular: false }
) {
  const hasCurrentMap = { images: { maps: { latest: true } } }

  const rows = await db.query.canvases.findMany({
    columns: {
      id: true,
      uri: true,
      label: true,
      width: true,
      height: true,
      updatedAt: true,
      createdAt: true
    },
    where: {
      id: {
        eq: params.canvasId,
        ...(params.randomCanvasIdOp === 'gt'
          ? { gt: params.randomCanvasId }
          : params.randomCanvasIdOp === 'lte'
            ? { lte: params.randomCanvasId }
            : {})
      },
      // The current map and organization can match different images.
      AND: params.georeferenced === true ? [hasCurrentMap] : undefined,
      NOT: params.georeferenced === false ? hasCurrentMap : undefined,
      images: params.organizationId
        ? {
            organizationUrl: {
              organizationId: {
                eq: params.organizationId
              }
            }
          }
        : undefined
    },
    with: {
      organizationUrl: {
        columns: {},
        with: {
          organization: {
            columns: {
              id: true
            }
          }
        }
      },
      images: {
        columns: {
          id: true,
          uri: true,
          containsMaps: true
        },
        with: {
          maps: {
            columns: {
              id: true
            },
            where: {
              latest: true
            }
          }
        }
      },
      manifests: {
        columns: {
          id: true,
          uri: true,
          label: true
        }
      }
    },
    orderBy: params.randomCanvasId
      ? (canvases, { asc }) => asc(canvases.id)
      : undefined,
    limit: responseOptions.singular
      ? 1
      : clampLimit(params.limit, params.userRole)
  })

  if (responseOptions.expectRows && rows.length === 0) {
    const message = params.canvasId
      ? `Canvas not found: ${params.canvasId}`
      : 'Canvases not found'
    throw new ResponseError(message, 404)
  }

  const apiCanvases = rows.map((c) => fromDbCanvas(restBaseUrl, c))
  return responseOptions.singular ? apiCanvases[0] : apiCanvases
}

export async function queryManifests(
  restBaseUrl: string,
  db: Db,
  params: {
    manifestId?: string
    organizationId?: string
    georeferenced?: boolean
    limit?: number
    randomManifestId?: string
    randomManifestIdOp?: 'gt' | 'lte'
    userRole?: UserRole
  },
  responseOptions: {
    expectRows: boolean
    singular: boolean
  } = { expectRows: false, singular: false }
) {
  const links = schema.manifestsToCanvases
  const rows = await db.query.manifests.findMany({
    columns: {
      id: true,
      uri: true,
      label: true,
      updatedAt: true,
      createdAt: true
    },
    extras: {
      fetched: (manifests, { sql }) =>
        sql<boolean>`${manifests.data} IS NOT NULL`.as('fetched')
    },
    where: {
      id: {
        eq: params.manifestId,
        ...(params.randomManifestIdOp === 'gt'
          ? { gt: params.randomManifestId }
          : params.randomManifestIdOp === 'lte'
            ? { lte: params.randomManifestId }
            : {})
      },
      ...(params.georeferenced !== undefined
        ? params.georeferenced
          ? {
              canvases: {
                images: {
                  maps: {
                    latest: true
                  }
                }
              }
            }
          : {
              NOT: {
                canvases: {
                  images: {
                    maps: {
                      latest: true
                    }
                  }
                }
              }
            }
        : {}),
      organizationUrl: params.organizationId
        ? {
            organizationId: {
              eq: params.organizationId
            }
          }
        : undefined
    },
    with: {
      organizationUrl: {
        columns: {},
        with: {
          organization: {
            columns: {
              id: true
            }
          }
        }
      },
      canvases: {
        columns: {
          id: true,
          uri: true
        },
        extras: params.manifestId
          ? {
              imageServicesIndexed: (canvas) =>
                sql<boolean>`exists (
                  select 1 from ${links}
                  where ${links.manifestId} = ${params.manifestId}
                    and ${links.canvasId} = ${canvas.id}
                    and ${links.imageServiceUris} is not null
                )`.as('imageServicesIndexed')
            }
          : undefined,
        with: {
          images: {
            columns: {
              id: true,
              uri: true,
              containsMaps: true
            },
            with: {
              maps: {
                columns: {
                  id: true
                },
                where: {
                  latest: true
                }
              }
            }
          }
        }
      }
    },
    orderBy: params.randomManifestId
      ? (manifests, { asc }) => asc(manifests.id)
      : undefined,
    limit: responseOptions.singular
      ? 1
      : clampLimit(params.limit, params.userRole)
  })

  if (responseOptions.expectRows && rows.length === 0) {
    const message = params.manifestId
      ? `Manifest not found: ${params.manifestId}`
      : 'Manifests not found'
    throw new ResponseError(message, 404)
  }

  const apiManifests = rows.map((m) => fromDbManifest(restBaseUrl, m))
  return responseOptions.singular ? apiManifests[0] : apiManifests
}

export async function storeImage(
  db: DbOrTx,
  newImageData: unknown,
  options: CreateIiifOptions = {}
) {
  const newImageChecksum = await generateIiifChecksum('image', newImageData)
  const newParsedImage = Image.parse(newImageData)
  const newImageId = await generateId(newParsedImage.uri)

  assertAllowedDomain(
    getHttpUrlDomain(newParsedImage.uri),
    options.allowedParsedUriDomains
  )

  await db.transaction(async (tx) => {
    await tx
      .insert(schema.images)
      .values({
        id: newImageId,
        uri: newParsedImage.uri,
        width: newParsedImage.width,
        height: newParsedImage.height,
        data: newImageData,
        checksum: newImageChecksum,
        embedded: false
      })
      .onConflictDoUpdate({
        target: schema.images.id,
        set: {
          width: newParsedImage.width,
          height: newParsedImage.height,
          data: newImageData,
          checksum: newImageChecksum,
          embedded: false
        }
      })

    // R2 keys are reused. After a partial upload, reverting the source must
    // not make an older publication look ready again.
    const { derivedMetadata } = schema
    await tx
      .delete(derivedMetadata)
      .where(
        and(
          eq(derivedMetadata.imageId, newImageId),
          eq(derivedMetadata.kind, 'thumbnails'),
          ne(derivedMetadata.sourceChecksum, newImageChecksum)
        )
      )
  })

  return {
    id: newImageId,
    uri: newParsedImage.uri,
    width: newParsedImage.width,
    height: newParsedImage.height,
    type: `ImageService${newParsedImage.majorVersion}` as const
  }
}

function serviceUri(url: string) {
  return url.replace(/\/info\.json$/, '')
}

export async function querySavedImageInfo(db: Db, imageId: string) {
  const record = await db.query.images.findFirst({
    where: { RAW: (images) => eq(images.id, canonicalImageIdSql(imageId)) },
    columns: { data: true }
  })
  return record?.data
}

export async function getSavedImageResource(db: Db, uri: string) {
  const data = await querySavedImageInfo(db, generateImageHash(uri))
  if (!data) {
    throw new ResponseError(
      `No saved info.json for ${uri}. Import the image through the REST API first.`,
      409
    )
  }
  const image = Image.parse(data)
  return {
    id: image.uri,
    type: `ImageService${image.majorVersion}` as const,
    width: image.width,
    height: image.height
  }
}

export async function resolveImageServices(
  db: DbOrTx,
  serviceUris: readonly string[],
  options: CreateIiifOptions & {
    sourceUrl?: string
    publisherDomains?: Set<string>
  } = {}
) {
  let publisherDomains = options.publisherDomains
  if (serviceUris.length === 1) {
    const links = schema.manifestsToCanvases
    const [group] = await db
      .select({ services: links.imageServiceUris })
      .from(links)
      .where(arrayContains(links.imageServiceUris, [serviceUris[0]]))
      // Sort matches as a pair so Postgres can use the URI GIN index.
      // Ordering by separate columns can scan the entire ID index on a miss.
      .orderBy(sql`row(${links.manifestId}, ${links.canvasId})`)
      .limit(1)
    if (group?.services) {
      serviceUris = group.services
      publisherDomains = new Set(serviceUris.map(getHttpUrlDomain))
    }
  }
  const ids = new Set(serviceUris.map((uri) => generateImageHash(uri)))
  const aliases = schema.imageAliases
  const existing = await db
    .select()
    .from(aliases)
    .where(inArray(aliases.imageId, [...ids]))
  const targets = new Set(existing.map((row) => row.canonicalImageId))
  const publisherServices =
    serviceUris.length > 1 &&
    publisherDomains &&
    serviceUris.every((uri) => publisherDomains.has(getHttpUrlDomain(uri)))
  if (targets.size > 1 && !publisherServices)
    throw new ResponseError('Conflicting image aliases', 409)

  const preferredId = generateImageHash(serviceUris[0])
  const knownId =
    existing.find((row) => row.imageId === preferredId)?.canonicalImageId ??
    preferredId
  const known = await db.query.images.findFirst({ where: { id: knownId } })
  if (
    known?.data &&
    targets.size === 1 &&
    existing.length === ids.size &&
    !options.sourceUrl
  ) {
    const parsed = Image.parse(known.data)
    assertAllowedDomain(
      getHttpUrlDomain(parsed.uri),
      options.allowedParsedUriDomains
    )
    return {
      id: known.id,
      uri: parsed.uri,
      width: parsed.width,
      height: parsed.height,
      type: `ImageService${parsed.majorVersion}` as const
    }
  }
  const candidates: { serviceUri: string; data: unknown }[] = []
  const refresh =
    options.verifiedSource ||
    (options.sourceUrl && known?.uri === serviceUris[0])
  if (known?.data && !refresh)
    candidates.push({ serviceUri: known.uri, data: known.data })
  for (const uri of serviceUris) {
    if (
      !refresh &&
      known?.data &&
      (known.uri === uri ||
        existing.some((row) => row.imageId === generateImageHash(uri)))
    )
      continue
    getHttpUrlDomain(uri)
    try {
      const sourceUrl = options.sourceUrl
      const isSource = sourceUrl && serviceUri(sourceUrl) === uri
      const requestedUrl = isSource
        ? sourceUrl
        : `${uri.replace(/\/$/, '')}/info.json`
      const domains = isSource
        ? options.allowedUrlDomains
        : (options.allowedParsedUriDomains ?? options.allowedUrlDomains)
      const data: unknown =
        options.verifiedSource?.url === requestedUrl
          ? options.verifiedSource.data
          : (
              await fetchIiifDocument(
                requestedUrl,
                'image',
                domains,
                options.signal
              )
            ).data
      const parsed = Image.parse(data)
      if (options.allowedParsedUriDomains) {
        assertAllowedDomain(
          getHttpUrlDomain(parsed.uri),
          options.allowedParsedUriDomains
        )
      }
      // Independent services may only contribute an additional alias on a
      // domain whose publisher vouched for the association.
      if (
        !candidates.length ||
        !publisherDomains ||
        publisherDomains.has(getHttpUrlDomain(parsed.uri))
      ) {
        ids.add(await generateId(parsed.uri))
      }
      candidates.push({ serviceUri: uri, data })
    } catch (error) {
      if (
        serviceUris.length === 1 ||
        (error instanceof ResponseError && error.status === 403)
      )
        throw error
    }
  }
  if (!candidates.length)
    throw new ResponseError('Image information unavailable', 502)
  // The declared ID may itself have moved since the manifest was published.
  const [preferred] = candidates
  const canonicalUri = Image.parse(preferred.data).uri
  const declared = await generateId(canonicalUri)
  const [target] = await db
    .select()
    .from(aliases)
    .where(eq(aliases.imageId, declared))
  let data = preferred.data
  if (target && target.canonicalImageId !== declared) {
    const current = await db.query.images.findFirst({
      where: { id: target.canonicalImageId }
    })
    if (!current?.data)
      throw new ResponseError('Missing canonical image information', 409)
    data = current.data
  } else if (preferred.serviceUri !== canonicalUri) {
    // A proxy can declare the canonical ID while reporting different dimensions.
    const canonical = candidates.find(
      (candidate) => candidate.serviceUri === canonicalUri
    )
    if (canonical) {
      data = canonical.data
    } else {
      assertAllowedDomain(
        getHttpUrlDomain(canonicalUri),
        options.allowedParsedUriDomains
      )
      const response = await fetchIiifDocument(
        `${canonicalUri.replace(/\/$/, '')}/info.json`,
        'image',
        options.allowedParsedUriDomains ?? options.allowedUrlDomains,
        options.signal
      )
      data = response.data
    }
    if (Image.parse(data).uri !== canonicalUri)
      throw new ResponseError('Inconsistent canonical image ID', 409)
  }
  return db.transaction(async (tx) => {
    const dataId = generateImageHash(Image.parse(data).uri)
    ids.add(dataId)
    let image
    if (publisherServices && publisherDomains) {
      image = await reconcilePublisherServices(
        tx,
        [...ids],
        dataId,
        data,
        publisherDomains,
        options
      )
    } else {
      await lockImageIds(tx, [...ids])
      image = await storeImage(tx, data, options)
    }
    await registerImageAliases(tx, [...ids], image.id)
    return image
  })
}

async function reconcilePublisherServices(
  tx: DbTransaction,
  ids: string[],
  preferredId: string,
  data: unknown,
  publisherDomains: Set<string>,
  options: CreateIiifOptions
) {
  const { imageAliases, images } = schema
  // info.json can introduce IDs beyond the ones originally listed in the manifest.
  const readAliases = () =>
    tx.select().from(imageAliases).where(inArray(imageAliases.imageId, ids))
  const beforeLock = await readAliases()
  const locked = new Set([
    ...ids,
    ...beforeLock.map((row) => row.canonicalImageId)
  ])
  await lockImageIds(tx, [...locked])
  const rows = await readAliases()
  const groups = new Set([
    preferredId,
    ...rows.map((row) => row.canonicalImageId)
  ])
  if (
    [...groups].some((id) => !locked.has(id)) ||
    rows.some(
      (row) =>
        row.imageId === preferredId && row.canonicalImageId !== preferredId
    )
  ) {
    throw new ResponseError('Image alias group changed', 409)
  }

  if (groups.size === 1) return storeImage(tx, data, options)

  const records = await tx
    .select({ id: images.id, uri: images.uri, data: images.data })
    .from(images)
    .where(inArray(images.id, [...groups]))
  if (
    !publisherDomains.has(getHttpUrlDomain(Image.parse(data).uri)) ||
    records.some((row) => !publisherDomains.has(getHttpUrlDomain(row.uri)))
  ) {
    throw new ResponseError(
      'Conflicting image aliases outside publisher domains',
      409
    )
  }
  const edited = await editedImageGroups(tx, [...groups])
  if (edited.length > 1) {
    throw new EditedImageAliasError(
      edited,
      'Multiple image services have edits requiring reconciliation'
    )
  }
  const canonical = edited[0] ?? preferredId
  const canonicalData =
    canonical === preferredId
      ? data
      : records.find((row) => row.id === canonical)?.data
  if (!canonicalData)
    throw new ResponseError('Missing canonical image information', 409)

  const image = await storeImage(tx, canonicalData, options)
  for (const group of groups) {
    if (group !== canonical) await repointImageGroup(tx, group, canonical)
  }
  return image
}

export async function createParsedManifest(
  db: DbOrTx,
  newManifestData: unknown,
  manifestUrl: string,
  expectedManifestId?: string,
  options: CreateIiifOptions = {}
) {
  const newManifestChecksum = await generateIiifChecksum(
    'manifest',
    newManifestData
  )
  const newParsedManifest = Manifest.parse(newManifestData)
  const newManifestId = await generateId(newParsedManifest.uri)

  if (options.allowedParsedUriDomains) {
    assertAllowedDomain(
      getHttpUrlDomain(newParsedManifest.uri),
      options.allowedParsedUriDomains
    )
    for (const canvas of newParsedManifest.canvases) {
      assertAllowedDomain(
        getHttpUrlDomain(canvas.uri),
        options.allowedParsedUriDomains
      )
      for (const uri of [canvas.image.uri, ...canvas.image.serviceUris]) {
        assertAllowedDomain(
          getHttpUrlDomain(uri),
          options.allowedParsedUriDomains
        )
      }
    }
  }

  if (expectedManifestId && newManifestId !== expectedManifestId) {
    throw new ResponseError(
      "Manifest downloaded, but doesn't IDs don't match",
      409
    )
  }

  const manifestLabel = newParsedManifest.label

  const publisher = getHttpUrlDomain(manifestUrl)
  let domains: Set<string> | undefined
  const canvases = newParsedManifest.canvases
  if (canvases.some((canvas) => canvas.image.serviceUris.length > 1)) {
    domains = new Set([publisher])
    const { organizations, organizationUrls } = schema
    const hosts = await db
      .select({ domain: organizationUrls.url })
      .from(organizationUrls)
      .innerJoin(
        organizations,
        eq(organizations.id, organizationUrls.organizationId)
      ).where(sql`${organizationUrls.organizationId} IN (
              SELECT organization_id FROM organization_urls WHERE url = ${publisher}
            ) OR lower(split_part(split_part(${organizations.homepage}, '://', 2), '/', 1)) = ${publisher}`)
    for (const row of hosts) domains.add(row.domain)
  }

  // Link the actual editing document even when the canvas prefers a different
  // service. Keep distinct editing histories intact.
  const edited = options.editedImage
  const editedId = edited && generateImageHash(edited.uri)
  const editedServices = new Set<string>()
  if (edited && editedId) {
    editedServices.add(editedId)
    const aliases = await db
      .select({ id: schema.imageAliases.imageId })
      .from(schema.imageAliases)
      .where(eq(schema.imageAliases.canonicalImageId, editedId))
    for (const alias of aliases) editedServices.add(alias.id)
    if (
      !canvases.some((canvas) =>
        canvas.image.serviceUris.some((uri) =>
          editedServices.has(generateImageHash(uri))
        )
      )
    ) {
      // A new proxy may name the edited service only in its info.json.
      const service = edited.serviceUri
      if (
        !service ||
        !canvases.some((canvas) => canvas.image.serviceUris.includes(service))
      )
        throw new ResponseError(
          'Edited image is missing from this manifest',
          422
        )
      const response = await fetchIiifDocument(
        service.replace(/\/$/, '') + '/info.json',
        'image',
        undefined,
        options.signal
      )
      if (
        !editedServices.has(generateImageHash(Image.parse(response.data).uri))
      )
        throw new ResponseError(
          'Canvas service does not identify the edited image',
          422
        )
      editedServices.add(generateImageHash(service))
    }
  }

  const preferredIds = canvases.map((canvas) =>
    generateImageHash(canvas.image.uri)
  )
  await db.transaction(async (tx) => {
    const { imageAliases, images } = schema
    const readKnown = () =>
      tx
        .select({
          imageId: imageAliases.imageId,
          canonicalId: imageAliases.canonicalImageId
        })
        .from(imageAliases)
        .where(
          sql`${imageAliases.imageId} IN (SELECT jsonb_array_elements_text(${JSON.stringify(preferredIds)}::jsonb))`
        )
    const before = await readKnown()
    const locked = new Set([
      ...preferredIds,
      ...before.map((row) => row.canonicalId)
    ])
    if (editedId) locked.add(editedId)
    await lockImageIds(tx, [...locked])
    const known = await readKnown()
    if (known.some(({ canonicalId }) => !locked.has(canonicalId))) {
      throw new ResponseError(
        'Image alias group changed; retry manifest registration',
        409
      )
    }
    const canonicalIds = new Map(
      known.map(({ imageId, canonicalId }) => [imageId, canonicalId])
    )
    await tx
      .insert(schema.manifests)
      .values({
        id: newManifestId,
        uri: newParsedManifest.uri,
        data: newManifestData,
        checksum: newManifestChecksum,
        label: manifestLabel
      })
      .onConflictDoUpdate({
        target: schema.manifests.id,
        set: {
          data: newManifestData,
          checksum: newManifestChecksum,
          label: manifestLabel ?? null,
          updatedAt: sql`NOW()`
        }
      })

    await tx
      .delete(schema.manifestsToCanvases)
      .where(
        and(
          eq(schema.manifestsToCanvases.manifestId, newManifestId),
          sql`canvas_id NOT IN (SELECT jsonb_array_elements_text(${JSON.stringify(canvases.map((canvas) => generateImageHash(canvas.uri)))}::jsonb))`
        )
      )
    // Bound the number of SQL parameters even for very large manifests.
    for (let offset = 0; offset < canvases.length; offset += 500) {
      const chunk = canvases.slice(offset, offset + 500)
      const canvasRows = new Map<string, typeof schema.canvases.$inferInsert>()
      const placeholders = new Map<string, typeof images.$inferInsert>()
      const imageLinks = []
      const manifestLinks = new Map<
        string,
        typeof schema.manifestsToCanvases.$inferInsert
      >()
      for (const [index, canvas] of chunk.entries()) {
        const canvasId = generateImageHash(canvas.uri)
        const preferredId = preferredIds[offset + index]
        const canonicalId = canonicalIds.get(preferredId)
        const imageId = canonicalId ?? preferredId
        if (!canonicalId)
          placeholders.set(imageId, { id: imageId, uri: canvas.image.uri })
        canvasRows.set(canvasId, {
          id: canvasId,
          uri: canvas.uri,
          width: canvas.width,
          height: canvas.height,
          label: canvas.label
        })
        imageLinks.push({ canvasId, imageId })
        const services = canvas.image.serviceUris.filter(
          (uri) => uri === canvas.image.uri || isValidHttpUrl(uri)
        )
        if (
          edited &&
          editedId &&
          imageId !== editedId &&
          services.some((uri) => editedServices.has(generateImageHash(uri)))
        ) {
          placeholders.set(editedId, { id: editedId, uri: edited.uri })
          imageLinks.push({ canvasId, imageId: editedId })
        }
        manifestLinks.set(canvasId, {
          canvasId,
          manifestId: newManifestId,
          imageServiceUris:
            services.length > 1 &&
            domains &&
            services.every((uri) => domains.has(getHttpUrlDomain(uri)))
              ? services
              : []
        })
      }
      if (placeholders.size)
        await tx
          .insert(images)
          .values([...placeholders.values()])
          .onConflictDoNothing()
      await tx
        .insert(schema.canvases)
        .values([...canvasRows.values()])
        .onConflictDoUpdate({
          target: schema.canvases.id,
          set: {
            label: sql`excluded.label`,
            width: sql`excluded.width`,
            height: sql`excluded.height`,
            updatedAt: sql`NOW()`
          }
        })
      await tx
        .insert(schema.canvasesToImages)
        .values(imageLinks)
        .onConflictDoNothing()
      await tx
        .insert(schema.manifestsToCanvases)
        .values([...manifestLinks.values()])
        .onConflictDoUpdate({
          target: [
            schema.manifestsToCanvases.manifestId,
            schema.manifestsToCanvases.canvasId
          ],
          set: { imageServiceUris: sql`excluded.image_service_uris` }
        })
    }
  })

  return { id: newManifestId, uri: newParsedManifest.uri }
}

export async function createImageFromUrl(
  db: DbOrTx,
  newImageUrl: string,
  options: CreateIiifOptions = {}
) {
  assertAllowedDomain(getHttpUrlDomain(newImageUrl), options.allowedUrlDomains)
  return resolveImageServices(db, [serviceUri(newImageUrl)], {
    ...options,
    sourceUrl: newImageUrl
  })
}

export async function resolveImageWithMetadata(
  db: Db,
  imageId: string,
  infoUrl: string
) {
  const uri = serviceUri(infoUrl)
  let image
  try {
    image = await resolveImageServices(db, [uri])
  } catch (error) {
    if (
      !(error instanceof EditedImageAliasError) ||
      !error.imageIds.includes(imageId)
    )
      throw error
    // Open the requested edited document without reconciling its aliases.
    const record = await db.query.images.findFirst({
      where: { id: imageId },
      columns: { uri: true, data: true }
    })
    const data = record?.data ?? (await fetchJson(infoUrl, iiifRequestOptions))
    const parsed = Image.parse(data)
    return {
      id: imageId,
      uri: record?.uri ?? uri,
      width: parsed.width,
      height: parsed.height,
      type: `ImageService${parsed.majorVersion}`,
      data
    }
  }
  const record = await db.query.images.findFirst({
    where: { id: image.id },
    columns: { data: true }
  })
  return { ...image, data: record?.data }
}

export async function createManifestFromUrl(
  db: Db,
  newManifestUrl: string,
  options: CreateIiifOptions = {}
) {
  assertAllowedDomain(
    getHttpUrlDomain(newManifestUrl),
    options.allowedUrlDomains
  )
  const response = await fetchIiifDocument(
    newManifestUrl,
    'manifest',
    options.allowedUrlDomains,
    options.signal
  )

  return createParsedManifest(
    db,
    response.data,
    response.url,
    undefined,
    options
  )
}

export async function createManifest(
  db: DbOrTx,
  newManifestId: string,
  newManifestUrl: string,
  signal?: AbortSignal,
  editedImage?: CreateIiifOptions['editedImage']
) {
  getHttpUrlDomain(newManifestUrl)
  const response = await fetchIiifDocument(
    newManifestUrl,
    'manifest',
    undefined,
    signal
  )
  let data = response.data
  let publisherUrl = response.url || newManifestUrl
  const uri = Manifest.parse(data).uri
  if ((await generateId(uri)) !== newManifestId)
    throw new ResponseError('Canonical resource ID mismatch', 422)

  // A submitted proxy URL may declare a different publisher as its authority.
  if (uri !== newManifestUrl && uri !== response.url) {
    getHttpUrlDomain(uri)
    const canonical = await fetchIiifDocument(
      uri,
      'manifest',
      undefined,
      signal
    )
    data = canonical.data
    publisherUrl = canonical.url || uri
  }
  return createParsedManifest(db, data, publisherUrl, newManifestId, {
    editedImage,
    signal
  })
}
