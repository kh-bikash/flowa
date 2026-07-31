import type { RequestHandler } from 'express';

import type { Logger } from '../logger.ts';

/**
 * One line per completed request. Logs the route path and status only — never the
 * body, which on the observation endpoint is a screenshot of the user's screen.
 */
export function requestLog(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const startedAt = process.hrtime.bigint();

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      logger.info('request', {
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Math.round(durationMs),
      });
    });

    next();
  };
}
