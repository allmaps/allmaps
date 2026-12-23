import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { readdir } from 'node:fs/promises'
import { postgis } from '@electric-sql/pglite-postgis'
import { drizzle } from 'drizzle-orm/pglite'
import { createElysia } from '@allmaps/api-shared/elysia'
import { nodeAdapter } from './node-adapter.ts'

import { relations, getPgContext } from '@allmaps/db'
import type { Db } from '@allmaps/db'
import { createAuth } from '@allmaps/db/auth'
import { parseRestEnv } from '@allmaps/env/rest'
import { createApp as createRestApp } from '@allmaps/api-rest'
import { createApp as createAnnotationsApp } from '@allmaps/api-annotations'
import { AllmapsShareDB, createSavedEditPublisher } from '@allmaps/api-live'

import { initializePglite, checkMigrations } from './migrations.ts'
import { seedDemoData, getSeedSummary } from '@allmaps/tools-seed'
import { loginSeedUser } from './local-auth.ts'

import {
  httpProcessingQueue,
  type ProcessingQueues,
  type ProcessingLane
} from '@allmaps/api-shared/processing'

type ApiEnvironment = ReturnType<typeof parseRestEnv>

function thumbnailPublisher(
  environment: Record<string, string | undefined>,
  queues?: ProcessingQueues
) {
  if (environment.THUMBNAILS_ENABLED !== 'true' || !queues) return
  return async (imageId: string, lane: ProcessingLane) => {
    await queues[lane].sendBatch([
      { body: { type: 'thumbnail', imageId }, contentType: 'json' }
    ])
  }
}

function createApps(db: Db, env: ApiEnvironment, queues?: ProcessingQueues) {
  const betterAuth = createAuth(env, db)
  const rest = createElysia<ApiEnvironment>({ adapter: nodeAdapter() })
    .decorate('env', env)
    .decorate('db', db)
    .use(createRestApp(env, betterAuth, queues))
  const annotations = createElysia<ApiEnvironment>({ adapter: nodeAdapter() })
    .decorate('env', env)
    .decorate('db', db)
    .use(createAnnotationsApp(env, betterAuth))
  return { betterAuth, rest, annotations }
}

async function closeShareDb(shareDb: AllmapsShareDB) {
  await shareDb.close()
  if (shareDb.persistErrors)
    throw new Error(
      'ShareDB reported persistence errors while closing the database'
    )
}

export async function createPgliteContext(options: {
  dataDir?: string
  loadDataDir?: Blob
  seed?: 'demo'
  processingQueues?: ProcessingQueues
  socketPort?: number
  fixturePort?: number
  environment: Record<string, string | undefined>
  migrationsDirectory?: string
}) {
  if (options.dataDir && options.dataDir !== 'memory://') {
    const files: string[] = await readdir(options.dataDir).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return []
        throw error
      }
    )
    if (files.length && !files.includes('PG_VERSION'))
      throw new Error(
        'PGLITE_DATA_DIR must be empty or contain an existing PGlite database'
      )
  }
  const client = await PGlite.create({
    dataDir: options.dataDir,
    loadDataDir: options.loadDataDir,
    extensions: { postgis }
  })
  const resources = new AsyncDisposableStack()
  resources.defer(() => client.close())
  try {
    await initializePglite(client, options.migrationsDirectory)
    let connection: ReturnType<typeof getPgContext> | undefined
    if (options.socketPort !== undefined) {
      const socket = new PGLiteSocketServer({
        db: client,
        host: '127.0.0.1',
        port: options.socketPort,
        maxConnections: 32
      })
      await socket.start()
      resources.defer(() => socket.stop())
      const address = socket.getServerConn()
      console.log(`PGlite listening on ${address}`)
      // Route the APIs and Wrangler through the same transaction queue.
      connection = getPgContext(
        `postgresql://postgres:postgres@${address}/postgres`
      )
      resources.defer(connection.close)
    }
    const db = connection?.db ?? drizzle({ client, relations })
    const seedClient = connection?.pool ?? client

    const env = parseRestEnv(options.environment)
    const { betterAuth, rest, annotations } = createApps(
      db,
      env,
      options.processingQueues
    )
    const shareDb = new AllmapsShareDB(
      { db },
      thumbnailPublisher(options.environment, options.processingQueues),
      createSavedEditPublisher(env, (req) => rest.handle(req))
    )
    resources.defer(() => closeShareDb(shareDb))

    const seedCatalog =
      options.seed === 'demo'
        ? await seedDemoData(
            { client: seedClient, db, shareDb },
            options.fixturePort
          )
        : undefined

    if (seedCatalog) {
      rest
        .get(
          '/__dev/seed',
          async () => ({
            ...seedCatalog,
            summary: await getSeedSummary(seedClient, seedCatalog)
          }),
          { detail: { hide: true } }
        )
        .post(
          '/__dev/login/:slug',
          async ({ params }) =>
            loginSeedUser(betterAuth, seedCatalog, params.slug),
          { detail: { hide: true } }
        )
    }
    rest.compile()
    annotations.compile()

    return {
      client,
      db,
      seedCatalog,
      env,
      betterAuth,
      shareDb,
      rest,
      annotations,
      close: () => resources.disposeAsync()
    }
  } catch (error) {
    await resources.disposeAsync()
    throw error
  }
}

export type PgliteContext = Awaited<ReturnType<typeof createPgliteContext>>

export async function createPostgresContext(
  environment: Record<string, string | undefined>
) {
  const env = parseRestEnv(environment)
  if (!env.DATABASE_URL)
    throw new Error('DATABASE_URL is required for the PostgreSQL API runner')
  const { pool, db, close } = getPgContext(env.DATABASE_URL, {
    logger: env.LOG_QUERIES
  })
  let shareDb: AllmapsShareDB | undefined
  try {
    await checkMigrations({
      query: async (query, values) => (await pool.query(query, values)).rows
    })
    const interactive = httpProcessingQueue(environment, 'interactive')
    const bulk = httpProcessingQueue(environment, 'bulk')
    const queues = interactive && bulk ? { interactive, bulk } : undefined
    const apps = createApps(db, env, queues)
    shareDb = new AllmapsShareDB(
      { db },
      thumbnailPublisher(environment, queues),
      createSavedEditPublisher(env, (req) => apps.rest.handle(req))
    )
    const sharedDatabase = shareDb
    return {
      ...apps,
      env,
      shareDb: sharedDatabase,
      async close() {
        try {
          await closeShareDb(sharedDatabase)
        } finally {
          await close()
        }
      }
    }
  } catch (error) {
    try {
      await shareDb?.close()
    } finally {
      await close()
    }
    throw error
  }
}

export type RunningContext =
  PgliteContext | Awaited<ReturnType<typeof createPostgresContext>>
