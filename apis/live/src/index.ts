import AllmapsShareDB from './sharedb/sharedb.ts'
import { createLiveServer } from './app.ts'

import { getPgContext } from '@allmaps/db'
import { createAuth } from '@allmaps/db/auth'
import { parseLiveEnv } from '@allmaps/env/live'

const env = parseLiveEnv(process.env)

if (!env.DATABASE_URL) {
  throw new Error('Missing DATABASE_URL')
}

const database = getPgContext(env.DATABASE_URL)
const betterAuth = createAuth(env, database.db)
const authContext = await betterAuth.auth.$context

// Lineage: only people signed in with GitHub may edit
const shareDb = new AllmapsShareDB(database, {
  auth: {
    getEditor: betterAuth.getEditor,
    isTrustedOrigin: async (origin) => authContext.isTrustedOrigin(origin)
  }
})

if (!env.LIVE_INTERNAL_TOKEN) {
  console.warn(
    'LIVE_INTERNAL_TOKEN is not set: POST and PATCH /maps will refuse every request'
  )
}

const { server, wss } = createLiveServer(shareDb, {
  protectWrites: true,
  internalToken: env.LIVE_INTERNAL_TOKEN
})

console.log(`⚡ Allmaps Live API starting...`)

const port = Number(process.env.PORT)

if (!Number.isInteger(port) || port <= 0) {
  throw new Error('Missing or invalid PORT')
}

server.listen(port, () => {
  console.log(`⚡ Allmaps Live API ready at: http://localhost:${port}`)
})

let isShuttingDown = false
let cleanupPromise: Promise<void> | undefined

function closeWebSocketServer() {
  return new Promise<void>((resolve, reject) => {
    wss.close((err) => {
      if (err) {
        reject(err)
        return
      }

      resolve()
    })
  })
}

function closeHttpServer() {
  return new Promise<void>((resolve, reject) => {
    server.close((err) => {
      if (err) {
        reject(err)
        return
      }

      resolve()
    })
    server.closeIdleConnections()
    server.closeAllConnections()
  })
}

function cleanupResources() {
  if (!cleanupPromise) {
    cleanupPromise = (async () => {
      try {
        await shareDb.close()
      } finally {
        await database.close()
      }
    })()
  }

  return cleanupPromise
}

server.on('close', () => {
  void cleanupResources().catch((err) => {
    console.error('Failed to cleanup Allmaps Live API resources', err)
  })
})

async function shutdown(signal: NodeJS.Signals) {
  if (isShuttingDown) {
    return
  }

  isShuttingDown = true
  console.log(`Received ${signal}, shutting down Allmaps Live API...`)

  for (const client of wss.clients) {
    client.terminate()
  }

  const forceShutdownTimeout = setTimeout(() => {
    console.error(
      'Forcing shutdown of Allmaps Live API after waiting 10 seconds'
    )
    for (const client of wss.clients) {
      client.terminate()
    }
    server.closeAllConnections()
    process.exit(1)
  }, 10_000)
  forceShutdownTimeout.unref()

  try {
    await closeWebSocketServer()
    await closeHttpServer()
    await cleanupResources()
    process.exit(0)
  } catch (err) {
    console.error('Failed to shutdown Allmaps Live API cleanly', err)
    process.exit(1)
  } finally {
    clearTimeout(forceShutdownTimeout)
  }
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

export default server
