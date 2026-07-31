import type { Db } from './db/pool.ts';
import { deleteEvents } from './db/repository.ts';
import type { Logger } from './logger.ts';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export function cutoffFor(retentionDays: number, now = new Date()): string {
  return new Date(now.getTime() - retentionDays * ONE_DAY_MS).toISOString();
}

export async function runRetentionSweep(db: Db, logger: Logger, retentionDays: number): Promise<number> {
  const before = cutoffFor(retentionDays);
  const deleted = await deleteEvents(db, { before });

  if (deleted > 0) {
    logger.info('retention sweep deleted events', { before, deleted });
  }
  return deleted;
}

/**
 * Run the sweep now, then once a day. Retention is enforced by the server rather
 * than left to the operator, because "we keep it for 30 days" needs to be true by
 * default and not conditional on someone remembering to set up a cron job.
 *
 * Returns a stop function; the timer is unref'd so it never holds the process open.
 */
export function scheduleRetention(db: Db, logger: Logger, retentionDays: number): () => void {
  const sweep = () => {
    runRetentionSweep(db, logger, retentionDays).catch((error: unknown) => {
      logger.error('retention sweep failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  };

  sweep();
  const timer = setInterval(sweep, ONE_DAY_MS);
  timer.unref();

  return () => clearInterval(timer);
}
