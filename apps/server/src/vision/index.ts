import type { AppConfig } from '../config.ts';
import type { Logger } from '../logger.ts';
import { ClaudeVisionAnalyzer } from './claude.ts';
import { HeuristicAnalyzer } from './heuristic.ts';
import type { ScreenAnalyzer } from './types.ts';

export type { AnalyzerInput, AnalyzerResult, ScreenAnalyzer } from './types.ts';
export { ClaudeVisionAnalyzer } from './claude.ts';
export { HeuristicAnalyzer } from './heuristic.ts';

/**
 * Pick an analyser from configuration.
 *
 * A missing ANTHROPIC_API_KEY degrades to the metadata-only heuristic rather than
 * failing startup, so the project can be cloned, run and demoed end-to-end with
 * no credentials — and so a key that expires mid-deployment downgrades the
 * timeline instead of taking the ingest path down.
 */
export function createAnalyzer(config: AppConfig, logger: Logger): ScreenAnalyzer {
  const { anthropicApiKey, model, effort, enableFallbacks } = config.vision;

  if (!anthropicApiKey) {
    logger.warn('ANTHROPIC_API_KEY is not set — using the metadata-only heuristic analyser', {
      effect: 'Screenshots are never sent anywhere; timeline rows are tagged source=heuristic.',
    });
    return new HeuristicAnalyzer();
  }

  logger.info('using the Claude vision analyser', { model, effort, fallbacks: enableFallbacks });
  return new ClaudeVisionAnalyzer({ apiKey: anthropicApiKey, model, effort, enableFallbacks, logger });
}
