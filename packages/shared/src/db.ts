import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { log } from './logger';

export type Db = NodePgDatabase<Record<string, never>>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export function createDb(url: string, max = 10) {
  const pool = new pg.Pool({ connectionString: url, max });
  // An idle connection dying (Postgres restart) must not crash the process.
  pool.on('error', (err) => log.warn({ err }, 'idle postgres connection lost'));
  const db: Db = drizzle(pool);
  return { db, close: () => pool.end() };
}

export const runMigrations = (db: Db, migrationsFolder: string) => migrate(db, { migrationsFolder });
