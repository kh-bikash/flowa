import cors from 'cors';
import express from 'express';
import helmet from 'helmet';

import type { AppContext } from './context.ts';
import { errorHandler, notFoundHandler } from './middleware/errors.ts';
import { requireAgentKey } from './middleware/auth.ts';
import { requestLog } from './middleware/requestLog.ts';
import { dataRouter } from './routes/data.ts';
import { eventsRouter } from './routes/events.ts';
import { healthRouter } from './routes/health.ts';
import { observationsRouter } from './routes/observations.ts';
import { statsRouter } from './routes/stats.ts';
import { timelineRouter } from './routes/timeline.ts';

/**
 * Screenshots arrive base64-encoded in a JSON body, which inflates them by ~4/3.
 * 12 MB leaves headroom above the 6 MB decoded ceiling enforced in the
 * observations route.
 */
const JSON_BODY_LIMIT = '12mb';

export function createApp(context: AppContext) {
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin: context.config.corsOrigins,
      allowedHeaders: ['Content-Type', 'x-agent-key'],
      methods: ['GET', 'POST', 'DELETE'],
    }),
  );
  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  app.use(requestLog(context.logger));

  // Health sits in front of auth so an orchestrator can probe without the key.
  app.use('/v1', healthRouter(context));

  app.use('/v1', requireAgentKey(context.config.agentApiKey));
  app.use('/v1', eventsRouter(context));
  app.use('/v1', observationsRouter(context));
  app.use('/v1', timelineRouter(context));
  app.use('/v1', statsRouter(context));
  app.use('/v1', dataRouter(context));

  app.use(notFoundHandler());
  app.use(errorHandler(context.logger));

  return app;
}
