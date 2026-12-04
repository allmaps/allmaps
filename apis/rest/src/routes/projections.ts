import { t } from 'elysia'

import {
  getProjectionByDbId,
  getProjectionsByDbId,
  getProjectionWithFullId
} from '@allmaps/api-shared/projections'
import { setCacheControl } from '@allmaps/api-shared'

import { createElysia, error } from '../elysia.js'

export const projections = createElysia({ name: 'projections' })
  .decorate('projectionsById', getProjectionsByDbId())
  .get(
    '/projections',
    ({ env, projectionsById, set }) => {
      setCacheControl(set, 'public-long')
      return (
        // TODO: can't we cache this instead of recomputing it on every request?
        Object.values(projectionsById).map((projection) =>
          getProjectionWithFullId(projection, env.PUBLIC_REST_BASE_URL)
        )
      )
    },
    {
      detail: {
        summary: 'Get all projections',
        description:
          'Use `GET /projections` to list coordinate reference systems supported by Allmaps, including their Allmaps IDs, EPSG codes, projection definitions, and bounding boxes.',
        tags: ['Projections']
      }
    }
  )
  .get(
    '/projections/:projectionId',
    ({ env, params, projectionsById, set }) => {
      setCacheControl(set, 'public-long')
      const projection = getProjectionByDbId(
        projectionsById,
        params.projectionId
      )
      if (projection) {
        return getProjectionWithFullId(projection, env.PUBLIC_REST_BASE_URL)
      } else {
        return error(404, 'Projection not found')
      }
    },
    {
      params: t.Object({
        projectionId: t.String({
          description:
            'Allmaps projection ID. The example is Amersfoort / RD New (EPSG:28992).',
          examples: ['de58a8fba8a3b9d6']
        })
      }),
      detail: {
        summary: 'Get a single projection',
        description:
          'Retrieve one projection by its Allmaps projection ID. The response includes the associated EPSG code and projection definition.',
        tags: ['Projections']
      }
    }
  )
