import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import dotenv from 'dotenv'
import { createAppRuntime } from './app.js'
import { loadEnv } from './config/env.js'
import { createDatabase } from './db/client.js'

const workspaceRootEnv = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../.env',
)
if (fs.existsSync(workspaceRootEnv)) {
  dotenv.config({ path: workspaceRootEnv })
} else {
  dotenv.config()
}

const env = loadEnv()
const dbClient = createDatabase(env.DATABASE_PATH)
const { app, worker } = createAppRuntime({ dbClient, env })

const server = serve(
  {
    fetch: app.fetch,
    port: env.API_PORT,
  },
  (info) => {
    console.info(`[surto-api] Escuchando en http://0.0.0.0:${info.port}`)
  },
)

const shutdown = () => {
  console.info('[surto-api] Cerrando servidor, worker y base de datos SQLite...')
  void worker.stop().finally(() => {
    server.close(() => {
      dbClient.close()
      process.exit(0)
    })
  })
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
