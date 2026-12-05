import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import type { DatabaseHealthStatus } from '@surto/shared'
import * as schema from './schema.js'

const DEFAULT_MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url))

export interface DatabaseHealthCheck {
  status: DatabaseHealthStatus
  migrationsApplied: number
}

export interface DatabaseClient {
  db: BetterSQLite3Database<typeof schema>
  sqlite: Database.Database
  checkHealth: () => DatabaseHealthCheck
  close: () => void
}

export interface CreateDatabaseOptions {
  migrationsFolder?: string
}

export function createDatabase(
  databasePath: string,
  options: CreateDatabaseOptions = {},
): DatabaseClient {
  if (databasePath !== ':memory:') {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true })
  }

  const sqlite = new Database(databasePath)
  sqlite.pragma('foreign_keys = ON')
  if (databasePath !== ':memory:') {
    sqlite.pragma('journal_mode = WAL')
  }

  const db = drizzle(sqlite, { schema })
  const migrationsFolder = options.migrationsFolder ?? DEFAULT_MIGRATIONS_FOLDER
  migrate(db, { migrationsFolder })

  const checkHealth = (): DatabaseHealthCheck => {
    try {
      const ping = sqlite.prepare('SELECT 1 as ok').get() as { ok: number } | undefined
      if (ping?.ok !== 1) {
        return { status: 'down', migrationsApplied: 0 }
      }

      const row = sqlite
        .prepare('SELECT COUNT(*) as count FROM __drizzle_migrations')
        .get() as { count: number } | undefined

      return {
        status: 'up',
        migrationsApplied: Number(row?.count ?? 0),
      }
    } catch {
      return {
        status: 'down',
        migrationsApplied: 0,
      }
    }
  }

  const close = () => {
    if (sqlite.open) {
      sqlite.close()
    }
  }

  return { db, sqlite, checkHealth, close }
}
