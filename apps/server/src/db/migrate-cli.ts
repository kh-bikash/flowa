/** `npm run db:migrate` entry point. Applies migrations, then exits. */
import { loadConfig } from '../config.ts';
import { createLogger } from '../logger.ts';
import { migrate } from './migrate.ts';
import { createPool } from './pool.ts';

const logger = createLogger('info');
const config = loadConfig();
const db = createPool(config.databaseUrl);

try {
  const result = await migrate(db, logger);
  logger.info('migrations complete', { applied: result.applied, alreadyApplied: result.skipped.length });
} catch (error) {
  logger.error('migrations failed', { error: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
} finally {
  await db.end();
}
