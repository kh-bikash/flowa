import { readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Db } from './pool.ts';
import { withTransaction } from './pool.ts';
import type { Logger } from '../logger.ts';

/**
 * Walk up from this module looking for the `migrations` directory.
 *
 * Needed because the same code runs from `src/db/` under tsx and from a bundled
 * `dist/index.js` in production, and those sit at different depths relative to
 * the SQL files.
 */
export function findMigrationsDir(startDir = dirname(fileURLToPath(import.meta.url))): string {
  let dir = startDir;
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = join(dir, 'migrations');
    if (existsSync(candidate)) return candidate;
    const parent = resolve(dir, '..');
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`Could not locate a migrations directory above ${startDir}`);
}

async function ensureMigrationsTable(db: Db): Promise<void> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name       TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
}

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

/**
 * Apply every `.sql` file in the migrations directory that has not run yet, in
 * filename order, each in its own transaction. A failure aborts that file and
 * leaves the ones before it applied — so migrations must be independently valid,
 * which is why they are numbered and never edited after release.
 */
export async function migrate(db: Db, logger: Logger, migrationsDir = findMigrationsDir()): Promise<MigrationResult> {
  await ensureMigrationsTable(db);

  const { rows } = await db.query<{ name: string }>('SELECT name FROM schema_migrations');
  const alreadyApplied = new Set(rows.map((row) => row.name));

  const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.sql')).sort();

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const file of files) {
    if (alreadyApplied.has(file)) {
      skipped.push(file);
      continue;
    }

    const sql = await readFile(join(migrationsDir, file), 'utf8');
    await withTransaction(db, async (client) => {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    });

    applied.push(file);
    logger.info('migration applied', { file });
  }

  if (applied.length === 0) {
    logger.info('database schema up to date', { migrations: skipped.length });
  }

  return { applied, skipped };
}
