import { Router } from 'express';
import { timelineQuerySchema } from '@lucid/shared';

import type { AppContext } from '../context.ts';
import { getScreenshot, queryTimeline } from '../db/repository.ts';
import { asyncHandler, notFound } from '../middleware/errors.ts';

export function timelineRouter(context: AppContext): Router {
  const router = Router();

  router.get(
    '/timeline',
    asyncHandler(async (req, res) => {
      const query = timelineQuerySchema.parse(req.query);
      res.json(await queryTimeline(context.db, query));
    }),
  );

  /**
   * Serves a stored screenshot. Returns 404 rather than an empty body when
   * STORE_RAW_SCREENSHOTS is false, because in that configuration the bytes were
   * never written — there is nothing to distinguish from a bad id.
   */
  router.get(
    '/events/:eventId/screenshot',
    asyncHandler(async (req, res) => {
      const { eventId } = req.params;
      if (!eventId) throw notFound('Missing event id');

      const screenshot = await getScreenshot(context.db, eventId);
      if (!screenshot) throw notFound('No screenshot stored for this event');

      res.setHeader('Content-Type', screenshot.mediaType);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(screenshot.bytes);
    }),
  );

  return router;
}
