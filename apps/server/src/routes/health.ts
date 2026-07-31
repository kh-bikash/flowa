import { Router } from 'express';
import type { HealthResponse } from '@lucid/shared';

import type { AppContext } from '../context.ts';
import { ping } from '../db/repository.ts';
import { asyncHandler } from '../middleware/errors.ts';

/**
 * Unauthenticated on purpose: a container healthcheck should not need the agent
 * key. It reveals configuration shape (which model, retention, whether pixels are
 * kept) but no user data — and that shape is exactly what an operator needs to
 * confirm the privacy settings they think they deployed.
 */
export function healthRouter(context: AppContext): Router {
  const router = Router();

  router.get(
    '/health',
    asyncHandler(async (_req, res) => {
      const databaseUp = await ping(context.db);

      const body: HealthResponse = {
        status: databaseUp ? 'ok' : 'degraded',
        version: context.config.version,
        database: databaseUp ? 'up' : 'down',
        vision: {
          provider: context.analyzer.provider,
          model: context.analyzer.model,
        },
        retentionDays: context.config.retentionDays,
        storesRawScreenshots: context.config.storeRawScreenshots,
      };

      res.status(databaseUp ? 200 : 503).json(body);
    }),
  );

  return router;
}
