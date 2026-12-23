export { directoryOrderingSchema } from './elysia/ordering.js'
export {
  mapsQuerySchema,
  documentMapQueryParameters,
  intersectsDescription,
  containedByDescription,
  mapFiltersDescription,
  mapSortDescription
} from './elysia/maps-query.js'
export { apiExamples } from './elysia/openapi-examples.js'
import type { ElysiaConfig } from 'elysia'
import type { BetterAuthContext } from '@allmaps/db/auth'

import { createElysia as createBaseElysia } from './elysia/app.js'
import {
  createBetterAuthPlugin as createBaseBetterAuthPlugin,
  createBetterAuthRoutes as createBaseBetterAuthRoutes
} from './elysia/auth.js'

export { createElysia } from './elysia/app.js'
export {
  createBetterAuthPlugin,
  createBetterAuthRoutes,
  getLoginProviders,
  getLoginMethods
} from './elysia/auth.js'
export { error, redirect } from './elysia/response.js'
export { handleApiError } from './elysia/errors.js'
export { RegExpRoute } from './elysia/routes.js'
export { setCacheControl } from './elysia/cache.js'

export type { DecoratedElysia } from './elysia/app.js'
export type { CacheControlPreset } from './elysia/cache.js'

export function createTagsSorter(
  tags: Array<{ name: string }>,
  lastTagName = 'Authentication'
) {
  return function tagsSorter(tagA: { name: string }, tagB: { name: string }) {
    if (tagA.name === lastTagName) {
      return 1
    }

    if (tagB.name === lastTagName) {
      return -1
    }

    return (
      tags.findIndex((tag) => tag.name === tagA.name) -
      tags.findIndex((tag) => tag.name === tagB.name)
    )
  }
}

export function createTypedElysiaHelpers<TEnv>() {
  return {
    createElysia<const BasePath extends string = ''>(
      config?: ElysiaConfig<BasePath>
    ) {
      return createBaseElysia<TEnv, BasePath>(config)
    },
    createBetterAuthPlugin(betterAuth: BetterAuthContext) {
      return createBaseBetterAuthPlugin<TEnv>(betterAuth)
    },
    createBetterAuthRoutes(betterAuth: BetterAuthContext) {
      return createBaseBetterAuthRoutes<TEnv>(betterAuth)
    }
  }
}

export { createCachePolicy } from './elysia/cache-policy.js'
