import pg from 'pg';

const { Pool, types } = pg;

/**
 * Return `timestamptz` as an ISO-8601 string rather than a JS Date.
 *
 * Every timestamp in this system crosses a JSON boundary, and `new Date()`
 * round-tripping loses the original offset while adding nothing — the zod
 * contracts already require ISO strings.
 */
const TIMESTAMPTZ_OID = 1184;
const TIMESTAMP_OID = 1114;
types.setTypeParser(TIMESTAMPTZ_OID, (value) => new Date(value).toISOString());
types.setTypeParser(TIMESTAMP_OID, (value) => new Date(`${value}Z`).toISOString());

export type Db = pg.Pool;

export function createPool(connectionString: string): Db {
  return new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
}

/** Run `fn` inside a transaction, rolling back on any throw. */
export async function withTransaction<T>(db: Db, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {
      /* the original error is the useful one */
    });
    throw error;
  } finally {
    client.release();
  }
}
