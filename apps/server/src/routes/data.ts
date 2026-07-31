import { Router } from 'express';
import type { DeleteDataResponse } from '@lucid/shared';
import { deleteDataRequestSchema } from '@lucid/shared';

import type { AppContext } from '../context.ts';
import { deleteEvents } from '../db/repository.ts';
import { asyncHandler } from '../middleware/errors.ts';

/**
 * Erasure endpoint. An agent that records someone's screen has to offer a way to
 * throw the recording away, so this is a first-class route rather than a psql
 * one-liner in the README.
 *
 * Requires `confirm: "DELETE"` in the body so that a mis-wired client cannot wipe
 * history by hitting the URL with an empty payload.
 */
export function dataRouter(context: AppContext): Router {
  const router = Router();

  router.delete(
    '/data',
    asyncHandler(async (req, res) => {
      const body = deleteDataRequestSchema.parse(req.body);

      const deleted = await deleteEvents(context.db, {
        deviceId: body.deviceId,
        before: body.before,
      });

      context.logger.warn('data deleted by request', {
        deviceId: body.deviceId ?? 'all',
        before: body.before ?? 'all',
        deletedEvents: deleted,
      });

      const response: DeleteDataResponse = { deletedEvents: deleted };
      res.json(response);
    }),
  );

  return router;
}
