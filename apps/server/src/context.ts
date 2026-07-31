import type { AppConfig } from './config.ts';
import type { Db } from './db/pool.ts';
import type { Logger } from './logger.ts';
import type { ScreenAnalyzer } from './vision/types.ts';

/**
 * Everything a route needs, passed explicitly rather than imported from module
 * singletons. That is what makes the integration tests able to spin up an app
 * against a throwaway schema and a stub analyser.
 */
export interface AppContext {
  config: AppConfig;
  db: Db;
  logger: Logger;
  analyzer: ScreenAnalyzer;
}
