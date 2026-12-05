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

/** Safe to call from several copies at once: they queue on an advisory lock. */
export async function runMigrations(url: string, migrationsFolder: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('select pg_advisory_lock(727001)');
    await migrate(drizzle(client), { migrationsFolder });
  } finally {
    // Closing the connection releases the lock.
    await client.end();
  }
}
