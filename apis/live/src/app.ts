export { createSavedEditPublisher } from './saved-edit.ts'
import express, { type ErrorRequestHandler, type RequestHandler } from 'express'
import { matchesServiceAuthorization } from '@allmaps/api-shared/service-auth'
import type { LiveEnv } from '@allmaps/env/live'
import http from 'node:http'
import cors from 'cors'
import { WebSocketServer } from 'ws'

import { ResponseError } from '@allmaps/api-shared'
import { validateGeoreferencedMap } from '@allmaps/annotation'
import AllmapsShareDB from './sharedb/sharedb.ts'

import packageJson from '../package.json' with { type: 'json' }

export { AllmapsShareDB }

export function createLiveServer(
  shareDb: AllmapsShareDB,
  env: Pick<LiveEnv, 'LIVE_IMPORT_SECRET'>
) {
  const requireImportSecret: RequestHandler = (request, response, next) => {
    response.set('Cache-Control', 'private, no-store')
    if (!env.LIVE_IMPORT_SECRET) {
      response
        .status(503)
        .json({ error: 'Georeference imports are not configured' })
      return
    }

    if (
      !matchesServiceAuthorization(
        request.get('authorization'),
        env.LIVE_IMPORT_SECRET
      )
    ) {
      response.status(401).json({ error: 'Unauthorized' })
      return
    }

    next()
  }

  const app = express()
  app.use(cors())
  const parseImportBody = express.json()
  app.set('json spaces', 2)

  app.get('/', (_req, res) => {
    res.send({
      name: 'Allmaps Live API',
      version: packageJson.version
    })
  })

  app.post('/maps', requireImportSecret, parseImportBody, async (req, res) => {
    const mapOrMaps = validateGeoreferencedMap(req.body)
    const maps = Array.isArray(mapOrMaps) ? mapOrMaps : [mapOrMaps]
    res.send(await shareDb.saveMaps(maps))
  })

  app.post(
    '/maps/if-empty',
    requireImportSecret,
    parseImportBody,
    async (req, res) => {
      const input = validateGeoreferencedMap(req.body)
      const saved = await shareDb.saveMaps(
        Array.isArray(input) ? input : [input],
        true
      )
      res.json(saved.flatMap((image) => image.submittedImageUris ?? []))
    }
  )

  app.patch<{ mapId: string }>(
    '/maps/:mapId',
    requireImportSecret,
    parseImportBody,
    async (req, res) => {
      const mapId = req.params.mapId
      const mapOrMaps = validateGeoreferencedMap(req.body)
      if (Array.isArray(mapOrMaps)) {
        res.status(400).send({ error: 'body must be a single map' })
        return
      }
      res.send(await shareDb.updateMap(mapId, mapOrMaps))
    }
  )

  const handleResponseError: ErrorRequestHandler = (error, _req, res, next) => {
    if (error instanceof ResponseError) {
      res.status(error.status).json({ error: error.message })
    } else {
      next(error)
    }
  }
  app.use(handleResponseError)

  const server = http.createServer(app)
  const wss = new WebSocketServer({ server })

  wss.on('connection', shareDb.onWebSocketConnection.bind(shareDb))

  return { server, wss }
}
