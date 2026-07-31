import type { Screenshot, SkipReason, StoredAnalysis } from '@lucid/shared';

export interface AnalyzerInput {
  /** Already-sanitised URL. */
  url: string;
  host: string;
  title: string;
  screenshot: Screenshot;
}

export interface AnalyzerResult {
  analysis: StoredAnalysis | null;
  skipReason: SkipReason | null;
  latencyMs: number;
}

/**
 * A screen analyser. Two implementations exist: the Claude vision one, and a
 * metadata-only heuristic used when no API key is configured — so the extension
 * and dashboard remain fully functional (and demo-able) without a key.
 */
export interface ScreenAnalyzer {
  readonly provider: 'claude' | 'heuristic';
  readonly model: string | null;
  analyze(input: AnalyzerInput): Promise<AnalyzerResult>;
}
