import { Router } from 'express';
import type { ActivityEvent, IngestEventsResponse } from '@lucid/shared';
import { ingestEventsRequestSchema, redactSecrets, sanitizeUrl, truncate } from '@lucid/shared';

import type { AppContext } from '../context.ts';
import { insertEvents, upsertDevice } from '../db/repository.ts';
import { asyncHandler } from '../middleware/errors.ts';

/**
 * Second redaction pass. The extension already sanitised these fields before
 * sending; doing it again here means a stale extension build, or anything posting
 * to the API by hand, cannot write a raw token into the database.
 */
function scrub(event: ActivityEvent): ActivityEvent {
  const cleaned: ActivityEvent = { ...event };

  if (event.url) {
    const sanitized = sanitizeUrl(event.url);
    cleaned.url = sanitized.url;
    cleaned.host = sanitized.host || event.host;
  }

  if (event.title) {
    cleaned.title = truncate(redactSecrets(event.title).text, 500);
  }

  return cleaned;
}

export function eventsRouter(context: AppContext): Router {
  const router = Router();

  router.post(
    '/events',
    asyncHandler(async (req, res) => {
      const body = ingestEventsRequestSchema.parse(req.body);

      await upsertDevice(context.db, body.deviceId, body.agentVersion);
      const result = await insertEvents(context.db, body.deviceId, body.events.map(scrub));

      const response: IngestEventsResponse = result;
      context.logger.debug('events ingested', {
        deviceId: body.deviceId,
        accepted: result.accepted,
        duplicates: result.duplicates,
      });

      res.status(202).json(response);
    }),
  );

  return router;
}
