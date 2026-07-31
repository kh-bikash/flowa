import Anthropic from '@anthropic-ai/sdk';
import type { SkipReason, StoredAnalysis } from '@lucid/shared';
import { SCREEN_ANALYSIS_JSON_SCHEMA, redactSecrets, screenAnalysisSchema, truncate } from '@lucid/shared';

import type { Logger } from '../logger.ts';
import { buildUserPrompt, SCREEN_ANALYSIS_SYSTEM_PROMPT } from './prompt.ts';
import type { AnalyzerInput, AnalyzerResult, ScreenAnalyzer } from './types.ts';

type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type CreateResult = Anthropic.Beta.Messages.BetaMessage;

/**
 * The one SDK call this analyser needs, as a function type. Depending on the
 * function rather than the client class is what lets the tests drive every branch
 * — refusal, malformed JSON, rate limit — without a network or a fake HTTP layer.
 */
export type BetaMessagesCreate = (params: CreateParams) => Promise<CreateResult>;

/**
 * Beta header for `fallbacks: "default"`.
 *
 * Opus 5's safety classifiers can decline a request outright, and benign screens
 * do occasionally trip them — a terminal full of `curl` and base64 reads a lot
 * like the cyber category. `"default"` lets Anthropic route the retry by refusal
 * category instead of hard-coding a substitute model here, which would become
 * stale the moment that model is deprecated.
 */
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/**
 * Generous relative to the ~2 sentences we ask for, because thinking tokens count
 * against the same ceiling. Adaptive thinking is on by default on Opus 5, and
 * a truncated response is a wasted call.
 */
const MAX_TOKENS = 4096;

/** A screenshot analysis is worthless once the user has moved on. */
const REQUEST_TIMEOUT_MS = 30_000;

/** Pull an HTTP status off an SDK error without depending on which error class it is. */
function statusOf(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = (error as { status: unknown }).status;
    if (typeof status === 'number') return status;
  }
  return undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface ClaudeVisionAnalyzerOptions {
  apiKey: string;
  model: string;
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  enableFallbacks: boolean;
  logger: Logger;
  /** Injected by tests; defaults to a real client built from `apiKey`. */
  create?: BetaMessagesCreate;
}

export class ClaudeVisionAnalyzer implements ScreenAnalyzer {
  readonly provider = 'claude' as const;
  readonly model: string;

  private readonly create: BetaMessagesCreate;
  private readonly effort: ClaudeVisionAnalyzerOptions['effort'];
  private readonly enableFallbacks: boolean;
  private readonly logger: Logger;

  constructor(options: ClaudeVisionAnalyzerOptions) {
    this.model = options.model;
    this.effort = options.effort;
    this.enableFallbacks = options.enableFallbacks;
    this.logger = options.logger;

    if (options.create) {
      this.create = options.create;
    } else {
      const client = new Anthropic({ apiKey: options.apiKey, timeout: REQUEST_TIMEOUT_MS });
      this.create = (params) => client.beta.messages.create(params);
    }
  }

  private buildParams(input: AnalyzerInput): CreateParams {
    const params: CreateParams = {
      model: this.model,
      max_tokens: MAX_TOKENS,
      system: SCREEN_ANALYSIS_SYSTEM_PROMPT,
      output_config: {
        effort: this.effort,
        // Structured outputs rather than "reply with JSON" plus a parser: the
        // schema is enforced server-side, so a malformed body is an API-level
        // failure instead of something to defend against on every response.
        format: { type: 'json_schema', schema: SCREEN_ANALYSIS_JSON_SCHEMA as Record<string, unknown> },
      },
      // No temperature/top_p/top_k — removed on Opus 5, and sending any of them
      // is a 400. Behaviour is steered through the prompt instead.
      //
      // `thinking` is deliberately left unset. It defaults to adaptive on Opus 5,
      // and disabling it is what makes the model leak <thinking> tags into the
      // response body — which would break the JSON contract above.
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: {
                type: 'base64',
                media_type: input.screenshot.mediaType,
                data: input.screenshot.dataBase64,
              },
            },
            { type: 'text', text: buildUserPrompt(input) },
          ],
        },
      ],
    };

    if (this.enableFallbacks) {
      params.betas = [FALLBACK_BETA];
      params.fallbacks = 'default';
    }

    return params;
  }

  async analyze(input: AnalyzerInput): Promise<AnalyzerResult> {
    const startedAt = Date.now();

    let response: CreateResult;
    try {
      response = await this.create(this.buildParams(input));
    } catch (error) {
      return { analysis: null, skipReason: this.classifyError(error), latencyMs: Date.now() - startedAt };
    }

    const latencyMs = Date.now() - startedAt;

    // A refusal is an HTTP 200 with an empty or partial body — checking
    // stop_reason before reading content is what keeps this from throwing.
    if (response.stop_reason === 'refusal') {
      this.logger.info('vision call refused by safety classifiers', {
        host: input.host,
        category: response.stop_details?.category ?? null,
      });
      return { analysis: null, skipReason: 'refused_by_model', latencyMs };
    }

    const text = response.content.find((block) => block.type === 'text')?.text;
    if (!text) {
      this.logger.warn('vision response contained no text block', { host: input.host, stopReason: response.stop_reason });
      return { analysis: null, skipReason: 'analysis_failed', latencyMs };
    }

    const parsed = this.parse(text, input.host);
    if (!parsed) {
      return { analysis: null, skipReason: 'analysis_failed', latencyMs };
    }

    return {
      analysis: this.toStoredAnalysis(parsed, response.model),
      skipReason: null,
      latencyMs,
    };
  }

  private classifyError(error: unknown): SkipReason {
    const status = statusOf(error);

    if (status === 429) {
      this.logger.warn('vision call rate limited', { status });
      return 'quota_exceeded';
    }

    this.logger.error('vision call failed', { status, error: messageOf(error) });
    return 'analysis_failed';
  }

  /**
   * `output_config.format` guarantees the body is JSON matching the schema, so
   * this should not fail. It is still validated: the bounds the API subset cannot
   * express (string lengths, `topics` max length) live only in the zod schema, and
   * a silently over-long summary would be written straight to the database.
   */
  private parse(text: string, host: string) {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (error) {
      this.logger.error('vision response was not valid JSON', { host, error: messageOf(error) });
      return null;
    }

    const result = screenAnalysisSchema.safeParse(json);
    if (!result.success) {
      this.logger.error('vision response did not match the analysis schema', {
        host,
        issues: result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
      });
      return null;
    }

    return result.data;
  }

  /**
   * Redact on the way out. The prompt tells the model not to transcribe secrets,
   * but a prompt is a request, not a guarantee — and this text is about to be
   * stored and indexed for full-text search.
   */
  private toStoredAnalysis(analysis: ReturnType<typeof screenAnalysisSchema.parse>, model: string): StoredAnalysis {
    const summary = redactSecrets(analysis.summary);
    const activity = redactSecrets(analysis.activity);
    const appOrSite = redactSecrets(analysis.appOrSite);
    const topics = analysis.topics.map((topic) => redactSecrets(topic));

    const redacted =
      summary.matched.length > 0 ||
      activity.matched.length > 0 ||
      appOrSite.matched.length > 0 ||
      topics.some((topic) => topic.matched.length > 0);

    if (redacted) {
      this.logger.warn('redacted secrets out of a vision summary', {
        patterns: [...new Set([...summary.matched, ...activity.matched, ...appOrSite.matched, ...topics.flatMap((t) => t.matched)])],
      });
    }

    return {
      ...analysis,
      summary: truncate(summary.text, 600),
      activity: truncate(activity.text, 120),
      appOrSite: truncate(appOrSite.text, 120),
      topics: topics.map((topic) => truncate(topic.text, 60)),
      source: 'claude',
      // The model that actually answered, which is not necessarily the one asked
      // for: with fallbacks enabled a refusal is re-served by another model.
      model,
      redacted,
    };
  }
}
