import { AsyncLocalStorage } from 'node:async_hooks';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema';

function safeNumber(text: string): number {
  const value = Number(text);
  if (!Number.isSafeInteger(value)) throw new RangeError('Database integer outside safe range');
  return value;
}
pg.types.setTypeParser(20, safeNumber);
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, allowExitOnIdle: true });
pool.on('error', err => console.error('PostgreSQL pool error', err.message));
export const db = drizzle(pool, { schema });
export { schema };
export { withStorageLock } from './storageLock';
const active = new AsyncLocalStorage<pg.PoolClient>();

export function statement(sql: string, names?: string[]) {
  function execute(args: unknown[]) {
    const values = names ? names.map(name => (args[0] as Record<string, unknown>)[name]) : args;
    return (active.getStore() ?? pool).query(sql, values);
  }
  return {
    async first(...args: unknown[]) { return (await execute(args)).rows[0]; },
    async rows(...args: unknown[]) { return (await execute(args)).rows; },
    async write(...args: unknown[]) { return { changes: (await execute(args)).rowCount ?? 0 }; },
  };
}

const RETRYABLE = new Set(['40001', '40P01']);
const MAX_ATTEMPTS = 5;

// Retries replay the entire transaction. Keep external side effects outside it.
// Only statement() joins this transaction. Drizzle db queries run outside it.
export function transaction<A extends unknown[], R>(operation: (...args: A) => Promise<R>) {
  return async (...args: A): Promise<R> => {
    if (active.getStore()) return operation(...args);
    for (let attempt = 1; ; attempt++) {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query('BEGIN');
        const result = await active.run(client, () => operation(...args));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          broken = rollbackError as Error;
        }
        const code = (error as { code?: string }).code;
        if (!broken && code && RETRYABLE.has(code) && attempt < MAX_ATTEMPTS) {
          await new Promise((r) => setTimeout(r, 5 * attempt + Math.random() * 20));
          continue;
        }
        throw error;
      } finally {
        client.release(broken);
      }
    }
  };
}

await transaction(async () => {
  await statement("SELECT pg_advisory_xact_lock(hashtextextended('lonosync:schema-init', 0))").first();
  const { users } = await statement("SELECT to_regclass('public.users') AS users").first();
  if (!users) {
    const ddl = await readFile(new URL('../../schema.sql', import.meta.url), 'utf8');
    await statement(ddl).write();
  }
})();
