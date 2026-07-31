/**
 * Seeds a plausible two days of activity so the dashboard can be looked at without
 * installing the extension first.
 *
 * Every row is tagged `source: 'heuristic'` — none of this came from a model, and
 * mislabelling fixtures as AI output would make the dashboard's provenance chips
 * lie. Run with `npm run db:seed --workspace @lucid/server`.
 */
import { randomUUID } from 'node:crypto';

import type { ActivityEvent, StoredAnalysis } from '@lucid/shared';

import { loadConfig } from '../config.ts';
import { migrate } from '../db/migrate.ts';
import { createPool } from '../db/pool.ts';
import { insertEvents, insertObservation, upsertDevice } from '../db/repository.ts';
import { createLogger } from '../logger.ts';

interface Scene {
  /** Minutes before "now" that this scene starts. */
  minutesAgo: number;
  host: string;
  path: string;
  title: string;
  durationMinutes: number;
  analysis: Pick<StoredAnalysis, 'summary' | 'activity' | 'category' | 'appOrSite' | 'topics' | 'focusLevel'>;
}

const SCENES: readonly Scene[] = [
  {
    minutesAgo: 35,
    host: 'github.com',
    path: '/kh-bikash/flowa/pull/12/files',
    title: 'Add keyset pagination to the timeline endpoint by kh-bikash · Pull Request #12',
    durationMinutes: 24,
    analysis: {
      summary: 'The user is reading a diff that replaces OFFSET pagination with a keyset cursor in the timeline query.',
      activity: 'Reviewing a pull request',
      category: 'code_review',
      appOrSite: 'GitHub',
      topics: ['keyset pagination', 'timeline endpoint'],
      focusLevel: 'focused',
    },
  },
  {
    minutesAgo: 72,
    host: 'localhost',
    path: '/',
    title: 'Lucid — activity timeline',
    durationMinutes: 18,
    analysis: {
      summary: 'A local development build of an activity dashboard is open, showing stat tiles above two bar charts.',
      activity: 'Testing a local build',
      category: 'coding',
      appOrSite: 'Local dev server',
      topics: ['activity dashboard', 'bar charts'],
      focusLevel: 'focused',
    },
  },
  {
    minutesAgo: 130,
    host: 'www.postgresql.org',
    path: '/docs/16/ddl-generated-columns.html',
    title: 'PostgreSQL: Documentation: 16: 5.3. Generated Columns',
    durationMinutes: 12,
    analysis: {
      summary: 'The user is reading the PostgreSQL documentation on generated columns, with the immutability requirement in view.',
      activity: 'Reading database documentation',
      category: 'documentation',
      appOrSite: 'PostgreSQL docs',
      topics: ['generated columns', 'immutable functions'],
      focusLevel: 'browsing',
    },
  },
  {
    minutesAgo: 200,
    host: 'linear.app',
    path: '/team/LUC/active',
    title: 'Active issues · Lucid',
    durationMinutes: 9,
    analysis: {
      summary: 'An issue tracker board is open with several tickets in an in-progress column.',
      activity: 'Triaging issues',
      category: 'project_management',
      appOrSite: 'Linear',
      topics: ['issue triage'],
      focusLevel: 'browsing',
    },
  },
  {
    minutesAgo: 260,
    host: 'developer.mozilla.org',
    path: '/en-US/docs/Web/API/OffscreenCanvas',
    title: 'OffscreenCanvas - Web APIs | MDN',
    durationMinutes: 15,
    analysis: {
      summary: 'MDN reference for OffscreenCanvas is open, scrolled to the constructor section.',
      activity: 'Looking up a web API',
      category: 'research',
      appOrSite: 'MDN',
      topics: ['OffscreenCanvas', 'service workers'],
      focusLevel: 'browsing',
    },
  },
  {
    minutesAgo: 1_500,
    host: 'www.youtube.com',
    path: '/watch',
    title: 'Postgres indexing deep dive',
    durationMinutes: 32,
    analysis: {
      summary: 'A video about database indexing is playing in a full-width player.',
      activity: 'Watching a technical talk',
      category: 'learning',
      appOrSite: 'YouTube',
      topics: ['database indexing'],
      focusLevel: 'browsing',
    },
  },
  {
    minutesAgo: 1_620,
    host: 'mail.google.com',
    path: '/mail/u/0/',
    title: 'Inbox (3)',
    durationMinutes: 11,
    analysis: {
      summary: 'An email client is open on the inbox list view.',
      activity: 'Reading email',
      category: 'communication',
      appOrSite: 'Gmail',
      topics: [],
      focusLevel: 'browsing',
    },
  },
];

const logger = createLogger('info');
const config = loadConfig();
const db = createPool(config.databaseUrl);

/** Fixed so re-seeding tops up one device rather than inventing a new one each run. */
const deviceId = '00000000-0000-4000-8000-00000000a1b2';
const now = Date.now();
const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();

try {
  await migrate(db, logger);
  await upsertDevice(db, deviceId, 'seed');

  const events: ActivityEvent[] = [];

  for (const scene of SCENES) {
    const url = `https://${scene.host}${scene.path}`;

    // One focus period per scene, carrying its own dwell time — the same shape the
    // extension's tracker produces.
    events.push({
      id: randomUUID(),
      type: 'navigation',
      occurredAt: at(scene.minutesAgo),
      url,
      host: scene.host,
      title: scene.title,
      durationMs: scene.durationMinutes * 60_000,
    });

    await insertObservation(db, {
      eventId: randomUUID(),
      deviceId,
      // Placed a few minutes into the period, where a real capture would land.
      occurredAt: at(scene.minutesAgo - 3),
      url,
      host: scene.host,
      title: scene.title,
      tabId: 1,
      analysis: {
        ...scene.analysis,
        containsSensitiveContent: false,
        sensitiveReason: null,
        confidence: 0.72,
        source: 'heuristic',
        model: null,
        redacted: false,
      },
      skipReason: null,
      latencyMs: 0,
      screenshot: null,
    });
  }

  // A skipped observation, so the dashboard's "not analysed" state is visible too.
  await insertObservation(db, {
    eventId: randomUUID(),
    deviceId,
    occurredAt: at(90),
    url: 'https://accounts.google.com/signin',
    host: 'accounts.google.com',
    title: 'Sign in',
    tabId: 1,
    analysis: null,
    skipReason: 'blocked_host',
    latencyMs: 0,
    screenshot: null,
  });

  const result = await insertEvents(db, deviceId, events);
  logger.info('seed complete', { events: result.accepted, observations: SCENES.length + 1, deviceId });
} catch (error) {
  logger.error('seed failed', { error: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
} finally {
  await db.end();
}
