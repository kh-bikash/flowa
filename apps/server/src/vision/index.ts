import type { AppConfig } from '../config.ts';
import type { Logger } from '../logger.ts';
import { HeuristicAnalyzer } from './heuristic.ts';
import type { ScreenAnalyzer } from './types.ts';

export type { AnalyzerInput, AnalyzerResult, ScreenAnalyzer } from './types.ts';
export { HeuristicAnalyzer } from './heuristic.ts';

/** Pick an analyser from configuration. */
export function createAnalyzer(_config: AppConfig, logger: Logger): ScreenAnalyzer {
  logger.info('using the metadata-only heuristic analyser');
  return new HeuristicAnalyzer();
}
