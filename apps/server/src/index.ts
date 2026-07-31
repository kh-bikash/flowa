import { createApp } from './app.ts';
import { ConfigError, loadConfig } from './config.ts';
import { migrate } from './db/migrate.ts';
import { createPool } from './db/pool.ts';
import { createLogger } from './logger.ts';
import { scheduleRetention } from './retention.ts';
import { createAnalyzer } from './vision/index.ts';

const logger = createLogger(process.env.LOG_LEVEL === 'debug' ? 'debug' : 'info');

let config;
try {
  config = loadConfig();
} catch (error) {
  if (error instanceof ConfigError) {
    logger.error('startup aborted', { reason: error.message });
    process.exit(1);
  }
  throw error;
}

const db = createPool(config.databaseUrl);

// Migrate before serving. A half-migrated schema serving ingest traffic loses
// data in ways that are hard to reconstruct, so this is fail-fast on purpose.
await migrate(db, logger);

const analyzer = createAnalyzer(config, logger);
const app = createApp({ config, db, logger, analyzer });

const server = app.listen(config.port, () => {
  logger.info('server listening', {
    port: config.port,
    env: config.nodeEnv,
    visionProvider: analyzer.provider,
    visionModel: analyzer.model,
    retentionDays: config.retentionDays,
    storesRawScreenshots: config.storeRawScreenshots,
  });
});

const stopRetention = scheduleRetention(db, logger, config.retentionDays);

/**
 * Drain in-flight requests before closing the pool — an observation POST holds a
 * transaction, and killing the pool underneath it would roll back work the
 * extension has already dequeued.
 */
async function shutdown(signal: string): Promise<void> {
  logger.info('shutting down', { signal });
  stopRetention();

  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  await db.end();

  process.exit(0);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void shutdown(signal);
  });
}
