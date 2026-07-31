import { Router } from 'express';
import { statsQuerySchema } from '@lucid/shared';

import type { AppContext } from '../context.ts';
import { queryStats } from '../db/repository.ts';
import { asyncHandler } from '../middleware/errors.ts';

export function statsRouter(context: AppContext): Router {
  const router = Router();

  router.get(
    '/stats',
    asyncHandler(async (req, res) => {
      const query = statsQuerySchema.parse(req.query);
      res.json(await queryStats(context.db, query));
    }),
  );

  return router;
}
