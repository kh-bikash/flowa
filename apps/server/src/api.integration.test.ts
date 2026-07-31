/**
 * End-to-end HTTP tests against a real Postgres.
 *
 * Skipped unless TEST_DATABASE_URL is set, so `npm test` stays green on a clone
 * with no database. CI sets it; locally `npm run db:up` then
 * `TEST_DATABASE_URL=postgresql://lucid:lucid@localhost:5433/lucid_test npm test`.
 *
 * Uses a real listening socket and `fetch` rather than supertest — one fewer
 * dependency, and it exercises the actual HTTP stack including helmet and CORS.
 */
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';

import type { Server } from 'node:http';
import type { HealthResponse, StatsResponse, StoredAnalysis, TimelineResponse } from '@lucid/shared';

import { createApp } from './app.ts';
import type { AppConfig } from './config.ts';
import { migrate } from './db/migrate.ts';
import { createPool, type Db } from './db/pool.ts';
import { silentLogger } from './logger.ts';
import type { AnalyzerInput, AnalyzerResult, ScreenAnalyzer } from './vision/types.ts';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const AGENT_KEY = 'integration-test-agent-key';

/** A 1x1 transparent PNG — the smallest thing that is a real image. */
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

function baseAnalysis(overrides: Partial<StoredAnalysis> = {}): StoredAnalysis {
  return {
    source: 'claude',
    model: 'stub-model',
    summary: 'The user is reviewing a pull request that changes the ingest route.',
    activity: 'Reviewing a pull request',
    category: 'code_review',
    appOrSite: 'GitHub',
    topics: ['pull request', 'ingest route'],
    focusLevel: 'focused',
    containsSensitiveContent: false,
    sensitiveReason: null,
    confidence: 0.9,
    redacted: false,
    ...overrides,
  };
}

/** Analyser stub whose next result the test controls. */
class StubAnalyzer implements ScreenAnalyzer {
  readonly provider = 'claude' as const;
  readonly model = 'stub-model';
  next: AnalyzerResult = { analysis: baseAnalysis(), skipReason: null, latencyMs: 12 };
  lastInput: AnalyzerInput | null = null;

  async analyze(input: AnalyzerInput): Promise<AnalyzerResult> {
    this.lastInput = input;
    return this.next;
  }
}

function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    nodeEnv: 'test',
    port: 0,
    databaseUrl: TEST_DATABASE_URL ?? '',
    agentApiKey: AGENT_KEY,
    corsOrigins: ['http://localhost:5173'],
    vision: { anthropicApiKey: undefined, model: 'stub-model', effort: 'low', enableFallbacks: false },
    retentionDays: 30,
    storeRawScreenshots: false,
    version: 'test',
    ...overrides,
  };
}

describe('HTTP API', { skip: TEST_DATABASE_URL ? false : 'TEST_DATABASE_URL not set' }, () => {
  let db: Db;
  let server: Server;
  let baseUrl: string;
  let analyzer: StubAnalyzer;
  let config: AppConfig;

  const deviceId = randomUUID();

  /**
   * `Response.json()` is typed `Promise<unknown>`, which would mean a cast at every
   * assertion. Narrowing it here keeps the tests readable; call sites that care
   * about the shape annotate the variable (`const t: TimelineResponse = ...`) and
   * get checked against the real contract from @lucid/shared.
   */
  type JsonResponse = Omit<Response, 'json'> & { json<T = any>(): Promise<T> };

  /** Unauthenticated call — used by the auth tests and the health probe. */
  const call = (path: string, init: RequestInit = {}): Promise<JsonResponse> =>
    fetch(`${baseUrl}${path}`, init) as Promise<JsonResponse>;

  const request = (path: string, init: RequestInit = {}): Promise<JsonResponse> =>
    call(path, {
      ...init,
      headers: {
        'content-type': 'application/json',
        'x-agent-key': AGENT_KEY,
        ...(init.headers ?? {}),
      },
    });

  before(async () => {
    db = createPool(TEST_DATABASE_URL!);
    await migrate(db, silentLogger);

    analyzer = new StubAnalyzer();
    config = testConfig();

    // The app reads config off the context object, so mutating `config` between
    // tests is enough to flip a setting without rebuilding the server.
    const app = createApp({ config, db, logger: silentLogger, analyzer });
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.end();
  });

  beforeEach(async () => {
    await db.query('TRUNCATE devices CASCADE');
    analyzer.next = { analysis: baseAnalysis(), skipReason: null, latencyMs: 12 };
    config.storeRawScreenshots = false;
  });

  const postEvents = (events: unknown[]) =>
    request('/v1/events', {
      method: 'POST',
      body: JSON.stringify({ deviceId, agentVersion: '0.1.0', events }),
    });

  const navigationEvent = (overrides: Record<string, unknown> = {}) => ({
    id: randomUUID(),
    type: 'navigation',
    occurredAt: new Date().toISOString(),
    url: 'https://github.com/kh-bikash/flowa/pull/1',
    host: 'github.com',
    title: 'Add ingest route',
    durationMs: 60_000,
    ...overrides,
  });

  const postObservation = (overrides: Record<string, unknown> = {}) =>
    request('/v1/observations', {
      method: 'POST',
      body: JSON.stringify({
        deviceId,
        agentVersion: '0.1.0',
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        url: 'https://github.com/kh-bikash/flowa/pull/1',
        title: 'Add ingest route',
        screenshot: { mediaType: 'image/png', dataBase64: TINY_PNG_BASE64, width: 1, height: 1 },
        ...overrides,
      }),
    });

  describe('auth', () => {
    it('serves /v1/health without a key', async () => {
      const response = await call('/v1/health');
      assert.equal(response.status, 200);

      const body = await response.json<HealthResponse>();
      assert.equal(body.database, 'up');
      assert.equal(body.storesRawScreenshots, false);
    });

    it('rejects a missing key', async () => {
      assert.equal((await call('/v1/timeline')).status, 401);
    });

    it('rejects a wrong key of the same length', async () => {
      const response = await call('/v1/timeline', {
        headers: { 'x-agent-key': 'X'.repeat(AGENT_KEY.length) },
      });
      assert.equal(response.status, 401);
    });
  });

  describe('POST /v1/events', () => {
    it('accepts a batch and returns it on the timeline', async () => {
      const response = await postEvents([navigationEvent()]);
      assert.equal(response.status, 202);
      assert.deepEqual(await response.json(), { accepted: 1, duplicates: 0 });

      const timeline: TimelineResponse = await (await request('/v1/timeline')).json();
      assert.equal(timeline.items.length, 1);
      assert.equal(timeline.items[0]?.host, 'github.com');
      assert.equal(timeline.items[0]?.durationMs, 60_000);
    });

    it('is idempotent — a replayed batch counts as duplicates', async () => {
      const event = navigationEvent();

      assert.deepEqual(await (await postEvents([event])).json(), { accepted: 1, duplicates: 0 });
      assert.deepEqual(await (await postEvents([event])).json(), { accepted: 0, duplicates: 1 });

      const timeline: TimelineResponse = await (await request('/v1/timeline')).json();
      assert.equal(timeline.items.length, 1);
    });

    it('scrubs a token out of a URL the client failed to sanitise', async () => {
      await postEvents([
        navigationEvent({ url: 'https://example.com/callback?code=super-secret&page=2' }),
      ]);

      const timeline: TimelineResponse = await (await request('/v1/timeline')).json();
      const url = timeline.items[0]?.url ?? '';
      assert.doesNotMatch(url, /super-secret/);
      assert.match(url, /page=2/);
    });

    it('rejects a malformed event with a validation error', async () => {
      const response = await postEvents([{ id: 'not-a-uuid', type: 'navigation', occurredAt: 'nope' }]);
      assert.equal(response.status, 400);

      const body = await response.json();
      assert.equal(body.error.code, 'validation_failed');
      assert.ok(Array.isArray(body.error.details));
    });
  });

  describe('POST /v1/observations', () => {
    it('stores the analysis and exposes it on the timeline', async () => {
      const response = await postObservation();
      assert.equal(response.status, 201);

      const body = await response.json();
      assert.equal(body.analysis.category, 'code_review');
      assert.equal(body.skipReason, null);

      const timeline: TimelineResponse = await (await request('/v1/timeline')).json();
      assert.equal(timeline.items[0]?.analysis?.summary, baseAnalysis().summary);
      assert.equal(timeline.items[0]?.analysis?.source, 'claude');
    });

    it('never calls the analyser for a blocked host', async () => {
      analyzer.lastInput = null;

      const response = await postObservation({ url: 'https://accounts.google.com/signin' });
      assert.equal(response.status, 201);

      const body = await response.json();
      assert.equal(body.skipReason, 'blocked_host');
      assert.equal(body.analysis, null);
      assert.equal(analyzer.lastInput, null, 'the screenshot must not reach the analyser');
    });

    it('withholds the description when the model flags sensitive content', async () => {
      analyzer.next = {
        analysis: baseAnalysis({
          containsSensitiveContent: true,
          sensitiveReason: 'Bank account numbers visible',
          summary: 'The user is viewing account 12345678 with a balance of 4,200.',
          topics: ['account number'],
        }),
        skipReason: null,
        latencyMs: 20,
      };

      const body = await (await postObservation()).json();
      assert.doesNotMatch(body.analysis.summary, /12345678/);
      assert.equal(body.analysis.redacted, true);
      assert.deepEqual(body.analysis.topics, []);
      // The reason is kept — it explains the gap without reproducing the content.
      assert.equal(body.analysis.sensitiveReason, 'Bank account numbers visible');
    });

    it('does not persist pixels by default', async () => {
      const body = await (await postObservation()).json();

      const timeline: TimelineResponse = await (await request('/v1/timeline')).json();
      assert.equal(timeline.items[0]?.hasScreenshot, false);

      const shot = await request(`/v1/events/${body.eventId}/screenshot`);
      assert.equal(shot.status, 404);
    });

    it('persists and serves pixels when STORE_RAW_SCREENSHOTS is on', async () => {
      config.storeRawScreenshots = true;

      const body = await (await postObservation()).json();
      const shot = await request(`/v1/events/${body.eventId}/screenshot`);

      assert.equal(shot.status, 200);
      assert.equal(shot.headers.get('content-type'), 'image/png');
      assert.equal((await shot.arrayBuffer()).byteLength, Buffer.from(TINY_PNG_BASE64, 'base64').length);
    });

    it('still refuses to persist pixels for sensitive screens', async () => {
      config.storeRawScreenshots = true;
      analyzer.next = {
        analysis: baseAnalysis({ containsSensitiveContent: true, sensitiveReason: 'Password field visible' }),
        skipReason: null,
        latencyMs: 20,
      };

      const body = await (await postObservation()).json();
      assert.equal((await request(`/v1/events/${body.eventId}/screenshot`)).status, 404);
    });
  });

  describe('GET /v1/timeline', () => {
    it('paginates newest-first with a stable cursor', async () => {
      const start = Date.parse('2026-07-01T00:00:00.000Z');
      const events = Array.from({ length: 5 }, (_, index) =>
        navigationEvent({
          occurredAt: new Date(start + index * 60_000).toISOString(),
          title: `Page ${index}`,
        }),
      );
      await postEvents(events);

      const firstPage: TimelineResponse = await (await request('/v1/timeline?limit=2')).json();
      assert.equal(firstPage.items.length, 2);
      assert.equal(firstPage.items[0]?.title, 'Page 4');
      assert.ok(firstPage.nextCursor);

      const secondPage: TimelineResponse = await (
        await request(`/v1/timeline?limit=2&cursor=${encodeURIComponent(firstPage.nextCursor!)}`)
      ).json();
      assert.deepEqual(
        secondPage.items.map((item) => item.title),
        ['Page 2', 'Page 1'],
      );

      const lastPage: TimelineResponse = await (
        await request(`/v1/timeline?limit=2&cursor=${encodeURIComponent(secondPage.nextCursor!)}`)
      ).json();
      assert.deepEqual(
        lastPage.items.map((item) => item.title),
        ['Page 0'],
      );
      assert.equal(lastPage.nextCursor, null);
    });

    it('full-text searches the analysis summary', async () => {
      await postObservation();
      await postEvents([navigationEvent({ title: 'Unrelated page', url: 'https://example.com/x', host: 'example.com' })]);

      const hit: TimelineResponse = await (await request('/v1/timeline?q=pull%20request')).json();
      assert.equal(hit.items.length, 1);
      assert.equal(hit.items[0]?.analysis?.activity, 'Reviewing a pull request');

      const miss: TimelineResponse = await (await request('/v1/timeline?q=kubernetes')).json();
      assert.equal(miss.items.length, 0);
    });

    it('also searches page titles, which are not in the tsvector', async () => {
      await postEvents([navigationEvent({ title: 'Quarterly kubernetes migration notes' })]);

      const result: TimelineResponse = await (await request('/v1/timeline?q=kubernetes')).json();
      assert.equal(result.items.length, 1);
    });

    it('filters by category', async () => {
      await postObservation();

      assert.equal(((await (await request('/v1/timeline?category=code_review')).json()) as TimelineResponse).items.length, 1);
      assert.equal(((await (await request('/v1/timeline?category=shopping')).json()) as TimelineResponse).items.length, 0);
    });

    it('rejects an out-of-range limit', async () => {
      assert.equal((await request('/v1/timeline?limit=5000')).status, 400);
    });
  });

  describe('GET /v1/stats', () => {
    it('aggregates totals, categories and hosts', async () => {
      await postEvents([
        navigationEvent({ durationMs: 30_000 }),
        navigationEvent({ host: 'example.com', url: 'https://example.com/a', durationMs: 10_000 }),
      ]);
      await postObservation();

      const stats: StatsResponse = await (await request('/v1/stats')).json();

      assert.equal(stats.totals.events, 3);
      assert.equal(stats.totals.observations, 1);
      assert.equal(stats.totals.analysedByAi, 1);
      assert.equal(stats.totals.activeMs, 40_000);

      assert.deepEqual(stats.byCategory, [{ category: 'code_review', observations: 1, activeMs: 0 }]);
      assert.deepEqual(
        stats.topHosts.map((host) => host.host),
        ['github.com', 'example.com'],
      );
    });
  });

  describe('DELETE /v1/data', () => {
    it('requires the confirm token', async () => {
      await postEvents([navigationEvent()]);

      const response = await request('/v1/data', { method: 'DELETE', body: JSON.stringify({}) });
      assert.equal(response.status, 400);

      const timeline: TimelineResponse = await (await request('/v1/timeline')).json();
      assert.equal(timeline.items.length, 1, 'nothing should have been deleted');
    });

    it('deletes everything, cascading to analyses and screenshots', async () => {
      config.storeRawScreenshots = true;
      await postObservation();
      await postEvents([navigationEvent()]);

      const response = await request('/v1/data', {
        method: 'DELETE',
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).deletedEvents, 2);

      const timeline: TimelineResponse = await (await request('/v1/timeline')).json();
      assert.equal(timeline.items.length, 0);

      const { rows } = await db.query('SELECT count(*)::int AS n FROM screenshots');
      assert.equal(rows[0].n, 0, 'screenshots should cascade');
    });

    it('deletes only rows older than `before`', async () => {
      await postEvents([
        navigationEvent({ occurredAt: '2026-01-01T00:00:00.000Z', title: 'old' }),
        navigationEvent({ occurredAt: '2026-07-31T00:00:00.000Z', title: 'new' }),
      ]);

      const response = await request('/v1/data', {
        method: 'DELETE',
        body: JSON.stringify({ confirm: 'DELETE', before: '2026-06-01T00:00:00.000Z' }),
      });
      assert.equal((await response.json()).deletedEvents, 1);

      const timeline: TimelineResponse = await (await request('/v1/timeline')).json();
      assert.deepEqual(
        timeline.items.map((item) => item.title),
        ['new'],
      );
    });
  });

  describe('unknown routes', () => {
    it('returns a structured 404', async () => {
      const response = await request('/v1/nope');
      assert.equal(response.status, 404);
      assert.equal((await response.json()).error.code, 'not_found');
    });
  });
});
