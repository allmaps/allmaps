import express from 'express'
import http from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import cors from 'cors'
import { WebSocketServer } from 'ws'

import { validateGeoreferencedMap } from '@allmaps/annotation'
import AllmapsShareDB from './sharedb/sharedb.ts'

import packageJson from '../package.json' with { type: 'json' }

export { AllmapsShareDB }

export type LiveServerOptions = {
  // When true, POST and PATCH /maps need `Authorization: Bearer <token>`,
  // and are refused outright if no token is configured
  protectWrites: boolean
  internalToken?: string
}

function hasInternalToken(
  authorization: string | undefined,
  internalToken: string | undefined
) {
  if (!internalToken || !authorization?.startsWith('Bearer ')) {
    return false
  }
  const given = Buffer.from(authorization.slice('Bearer '.length))
  const expected = Buffer.from(internalToken)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export function createLiveServer(
  shareDb: AllmapsShareDB,
  options: LiveServerOptions = { protectWrites: false }
) {
  const app = express()
  app.use(cors())
  app.use(express.json())
  app.set('json spaces', 2)

  const requireInternalToken = <P>(
    req: express.Request<P>,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (
      options.protectWrites &&
      !hasInternalToken(req.headers.authorization, options.internalToken)
    ) {
      res.status(401).send({ error: 'Unauthorized' })
      return
    }
    next()
  }

  app.get('/', (_req, res) => {
    res.send({
      name: 'Allmaps Live API',
      version: packageJson.version
    })
  })

  app.post('/maps', requireInternalToken, async (req, res) => {
    const mapOrMaps = validateGeoreferencedMap(req.body)
    const maps = Array.isArray(mapOrMaps) ? mapOrMaps : [mapOrMaps]
    res.send(await shareDb.saveMaps(maps))
  })

  app.patch('/maps/:mapId', requireInternalToken, async (req, res) => {
    const mapId = req.params.mapId
    const mapOrMaps = validateGeoreferencedMap(req.body)
    if (Array.isArray(mapOrMaps)) {
      res.status(400).send({ error: 'body must be a single map' })
      return
    }
    res.send(await shareDb.updateMap(mapId, mapOrMaps))
  })

  const server = http.createServer(app)
  const wss = new WebSocketServer({ server })

  wss.on('connection', shareDb.onWebSocketConnection.bind(shareDb))

  return { server, wss }
}
