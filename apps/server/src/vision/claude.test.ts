import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type Anthropic from '@anthropic-ai/sdk';
import type { ScreenAnalysis } from '@lucid/shared';

import { silentLogger } from '../logger.ts';
import { ClaudeVisionAnalyzer, type BetaMessagesCreate } from './claude.ts';
import type { AnalyzerInput } from './types.ts';

type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type CreateResult = Anthropic.Beta.Messages.BetaMessage;

const INPUT: AnalyzerInput = {
  url: 'https://github.com/kh-bikash/flowa/pull/7',
  host: 'github.com',
  title: 'Add retention sweep',
  screenshot: { mediaType: 'image/jpeg', dataBase64: 'AAAA', width: 1280, height: 800 },
};

const VALID_ANALYSIS: ScreenAnalysis = {
  summary: 'The user is reading a diff on a pull request that adds a retention sweep.',
  activity: 'Reviewing a pull request',
  category: 'code_review',
  appOrSite: 'GitHub',
  topics: ['retention sweep', 'flowa'],
  focusLevel: 'focused',
  containsSensitiveContent: false,
  sensitiveReason: null,
  confidence: 0.86,
};

/** Minimal BetaMessage carrying one text block. */
function textResponse(text: string, overrides: Partial<CreateResult> = {}): CreateResult {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5',
    content: [{ type: 'text', text, citations: null }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 100, output_tokens: 50 },
    ...overrides,
  } as unknown as CreateResult;
}

function analyzer(create: BetaMessagesCreate, options: { enableFallbacks?: boolean } = {}) {
  return new ClaudeVisionAnalyzer({
    apiKey: 'sk-ant-test',
    model: 'claude-opus-5',
    effort: 'low',
    enableFallbacks: options.enableFallbacks ?? true,
    logger: silentLogger,
    create,
  });
}

/** Capture the request without caring about the response. */
function capturing(response: CreateResult = textResponse(JSON.stringify(VALID_ANALYSIS))) {
  const calls: CreateParams[] = [];
  const create: BetaMessagesCreate = async (params) => {
    calls.push(params);
    return response;
  };
  return { calls, create };
}

describe('ClaudeVisionAnalyzer request shape', () => {
  it('sends the screenshot as a base64 image block alongside the text prompt', async () => {
    const { calls, create } = capturing();
    await analyzer(create).analyze(INPUT);

    const content = calls[0]?.messages[0]?.content;
    assert.ok(Array.isArray(content));

    const image = content.find((block) => block.type === 'image');
    assert.ok(image && image.type === 'image');
    assert.deepEqual(image.source, { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' });

    const text = content.find((block) => block.type === 'text');
    assert.ok(text && text.type === 'text');
    assert.match(text.text, /github\.com\/kh-bikash\/flowa\/pull\/7/);
    assert.match(text.text, /Add retention sweep/);
  });

  it('requests structured output against the shared JSON schema', async () => {
    const { calls, create } = capturing();
    await analyzer(create).analyze(INPUT);

    const format = calls[0]?.output_config?.format;
    assert.equal(format?.type, 'json_schema');

    const schema = format?.schema as { required?: string[]; additionalProperties?: boolean };
    assert.equal(schema.additionalProperties, false);
    assert.ok(schema.required?.includes('containsSensitiveContent'));
  });

  it('omits sampling parameters and thinking config, which Opus 5 rejects or mishandles', async () => {
    const { calls, create } = capturing();
    await analyzer(create).analyze(INPUT);

    const params = calls[0];
    assert.equal(params?.temperature, undefined);
    assert.equal(params?.top_p, undefined);
    assert.equal(params?.top_k, undefined);
    assert.equal(params?.thinking, undefined);
  });

  it('opts into server-side refusal fallbacks by default', async () => {
    const { calls, create } = capturing();
    await analyzer(create).analyze(INPUT);

    assert.deepEqual(calls[0]?.betas, ['server-side-fallback-2026-07-01']);
    assert.equal(calls[0]?.fallbacks, 'default');
  });

  it('omits the fallback beta when fallbacks are disabled', async () => {
    const { calls, create } = capturing();
    await analyzer(create, { enableFallbacks: false }).analyze(INPUT);

    assert.equal(calls[0]?.betas, undefined);
    assert.equal(calls[0]?.fallbacks, undefined);
  });
});

describe('ClaudeVisionAnalyzer response handling', () => {
  it('returns the parsed analysis tagged with the answering model', async () => {
    const { create } = capturing(
      textResponse(JSON.stringify(VALID_ANALYSIS), { model: 'claude-opus-4-8' } as Partial<CreateResult>),
    );
    const result = await analyzer(create).analyze(INPUT);

    assert.equal(result.skipReason, null);
    assert.equal(result.analysis?.category, 'code_review');
    assert.equal(result.analysis?.source, 'claude');
    // With fallbacks on, a refusal is re-served by a different model — record the
    // one that actually answered, not the one requested.
    assert.equal(result.analysis?.model, 'claude-opus-4-8');
    assert.equal(result.analysis?.redacted, false);
  });

  it('treats stop_reason "refusal" as a skip rather than reading content', async () => {
    const create: BetaMessagesCreate = async () =>
      ({
        ...textResponse(''),
        content: [],
        stop_reason: 'refusal',
        stop_details: { type: 'refusal', category: 'cyber', explanation: 'declined' },
      }) as unknown as CreateResult;

    const result = await analyzer(create).analyze(INPUT);
    assert.equal(result.analysis, null);
    assert.equal(result.skipReason, 'refused_by_model');
  });

  it('skips when the response carries no text block', async () => {
    const create: BetaMessagesCreate = async () =>
      ({ ...textResponse(''), content: [] }) as unknown as CreateResult;

    const result = await analyzer(create).analyze(INPUT);
    assert.equal(result.skipReason, 'analysis_failed');
  });

  it('skips on malformed JSON instead of throwing', async () => {
    const { create } = capturing(textResponse('{"summary": "truncated'));
    const result = await analyzer(create).analyze(INPUT);

    assert.equal(result.analysis, null);
    assert.equal(result.skipReason, 'analysis_failed');
  });

  it('skips when the payload does not satisfy the zod contract', async () => {
    // Structured outputs cannot express a max length, so an over-long summary is
    // schema-valid to the API and must be caught here.
    const { create } = capturing(
      textResponse(JSON.stringify({ ...VALID_ANALYSIS, summary: 'x'.repeat(900) })),
    );
    const result = await analyzer(create).analyze(INPUT);
    assert.equal(result.skipReason, 'analysis_failed');
  });

  it('rejects a category the enum does not contain', async () => {
    const { create } = capturing(textResponse(JSON.stringify({ ...VALID_ANALYSIS, category: 'gaming' })));
    const result = await analyzer(create).analyze(INPUT);
    assert.equal(result.skipReason, 'analysis_failed');
  });

  it('preserves the sensitive flag and reason for the route to act on', async () => {
    const { create } = capturing(
      textResponse(
        JSON.stringify({
          ...VALID_ANALYSIS,
          containsSensitiveContent: true,
          sensitiveReason: 'banking details',
        }),
      ),
    );

    const result = await analyzer(create).analyze(INPUT);
    assert.equal(result.analysis?.containsSensitiveContent, true);
    assert.equal(result.analysis?.sensitiveReason, 'banking details');
  });
});

describe('ClaudeVisionAnalyzer redaction', () => {
  it('scrubs a secret the model transcribed despite the prompt', async () => {
    const { create } = capturing(
      textResponse(
        JSON.stringify({
          ...VALID_ANALYSIS,
          summary: 'The user is pasting the key sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAA into a terminal.',
          topics: ['jane.doe@example.com'],
        }),
      ),
    );

    const result = await analyzer(create).analyze(INPUT);

    assert.ok(result.analysis);
    assert.doesNotMatch(result.analysis.summary, /sk-ant/);
    assert.doesNotMatch(result.analysis.topics.join(' '), /jane\.doe/);
    assert.equal(result.analysis.redacted, true, 'the row must be flagged so the dashboard can say so');
  });
});

describe('ClaudeVisionAnalyzer error handling', () => {
  it('maps a 429 to quota_exceeded so the extension can back off', async () => {
    const create: BetaMessagesCreate = async () => {
      throw Object.assign(new Error('rate limited'), { status: 429 });
    };

    const result = await analyzer(create).analyze(INPUT);
    assert.equal(result.skipReason, 'quota_exceeded');
    assert.equal(result.analysis, null);
  });

  it('maps other failures to analysis_failed', async () => {
    for (const status of [400, 401, 500, 529, undefined]) {
      const create: BetaMessagesCreate = async () => {
        throw Object.assign(new Error('boom'), status === undefined ? {} : { status });
      };

      const result = await analyzer(create).analyze(INPUT);
      assert.equal(result.skipReason, 'analysis_failed', `status ${status}`);
    }
  });

  it('never lets an API failure propagate — the ingest request must still succeed', async () => {
    const create: BetaMessagesCreate = async () => {
      throw new Error('socket hang up');
    };

    await assert.doesNotReject(() => analyzer(create).analyze(INPUT));
  });

  it('reports latency even on the failure path', async () => {
    const create: BetaMessagesCreate = async () => {
      throw new Error('nope');
    };

    const result = await analyzer(create).analyze(INPUT);
    assert.ok(result.latencyMs >= 0);
  });
});
