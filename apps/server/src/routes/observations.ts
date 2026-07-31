import { Router } from 'express';
import type { IngestObservationResponse, SkipReason, StoredAnalysis } from '@lucid/shared';
import {
  ingestObservationRequestSchema,
  isBlockedHost,
  redactSecrets,
  sanitizeUrl,
  truncate,
} from '@lucid/shared';

import type { AppContext } from '../context.ts';
import { insertObservation, upsertDevice } from '../db/repository.ts';
import { asyncHandler, badRequest } from '../middleware/errors.ts';

/** Decoded screenshot ceiling. A visible tab at 2x DPI compresses well below this. */
const MAX_SCREENSHOT_BYTES = 6 * 1024 * 1024;

/**
 * What replaces the model's own words when it reports the screen as sensitive.
 * The row is kept so the timeline has no unexplained gap, but the description is
 * discarded — a summary of a bank statement is still a bank statement.
 */
function suppress(analysis: StoredAnalysis): StoredAnalysis {
  return {
    ...analysis,
    summary: 'Sensitive content detected on screen; description withheld.',
    activity: 'Sensitive content',
    topics: [],
    appOrSite: '',
    redacted: true,
  };
}

export function observationsRouter(context: AppContext): Router {
  const router = Router();

  router.post(
    '/observations',
    asyncHandler(async (req, res) => {
      const body = ingestObservationRequestSchema.parse(req.body);
      const sanitized = sanitizeUrl(body.url);
      const title = truncate(redactSecrets(body.title ?? '').text, 500);

      await upsertDevice(context.db, body.deviceId, body.agentVersion);

      const respond = async (
        analysis: StoredAnalysis | null,
        skipReason: SkipReason | null,
        latencyMs: number,
        keepScreenshot: boolean,
      ) => {
        await insertObservation(context.db, {
          eventId: body.eventId,
          deviceId: body.deviceId,
          occurredAt: body.occurredAt,
          url: sanitized.url,
          host: sanitized.host || null,
          title: title || null,
          tabId: body.tabId ?? null,
          analysis,
          skipReason,
          latencyMs,
          screenshot:
            keepScreenshot && context.config.storeRawScreenshots
              ? {
                  mediaType: body.screenshot.mediaType,
                  bytes: Buffer.from(body.screenshot.dataBase64, 'base64'),
                  width: body.screenshot.width,
                  height: body.screenshot.height,
                }
              : null,
        });

        const response: IngestObservationResponse = {
          eventId: body.eventId,
          analysis,
          skipReason,
          latencyMs,
        };
        res.status(201).json(response);
      };

      // The extension enforces this too, but the server is the last line: a
      // screenshot of an identity provider must never reach the vision model.
      if (sanitized.host && isBlockedHost(sanitized.host)) {
        context.logger.info('observation skipped', { reason: 'blocked_host', host: sanitized.host });
        await respond(null, 'blocked_host', 0, false);
        return;
      }

      if (!sanitized.host) {
        await respond(null, 'unsupported_scheme', 0, false);
        return;
      }

      const decodedBytes = Buffer.byteLength(body.screenshot.dataBase64, 'base64');
      if (decodedBytes > MAX_SCREENSHOT_BYTES) {
        throw badRequest(`Screenshot exceeds ${MAX_SCREENSHOT_BYTES} bytes when decoded`, { decodedBytes });
      }

      const result = await context.analyzer.analyze({
        url: sanitized.url,
        host: sanitized.host,
        title,
        screenshot: body.screenshot,
      });

      if (!result.analysis) {
        await respond(null, result.skipReason ?? 'refused_by_model', result.latencyMs, false);
        return;
      }

      const sensitive = result.analysis.containsSensitiveContent;
      const stored = sensitive ? suppress(result.analysis) : result.analysis;

      await respond(stored, result.skipReason, result.latencyMs, !sensitive);
    }),
  );

  return router;
}
