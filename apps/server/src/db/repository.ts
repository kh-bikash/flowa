import type {
  ActivityEvent,
  ActivityEventType,
  AnalysisSource,
  ActivityCategory,
  FocusLevel,
  SkipReason,
  StatsQuery,
  StatsResponse,
  StoredAnalysis,
  TimelineItem,
  TimelineQuery,
  TimelineResponse,
} from '@lucid/shared';

import type { Db } from './pool.ts';
import { withTransaction } from './pool.ts';

/* ------------------------------------------------------------------ cursors */

/**
 * Keyset cursor: `occurredAt|id`. Keyset rather than OFFSET because the timeline
 * is append-heavy — with OFFSET, rows arriving mid-scroll shift every later page.
 */
export function encodeCursor(occurredAt: string, id: string): string {
  return Buffer.from(`${occurredAt}|${id}`, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): { occurredAt: string; id: string } | null {
  try {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
    const separator = decoded.lastIndexOf('|');
    if (separator <= 0) return null;

    const occurredAt = decoded.slice(0, separator);
    const id = decoded.slice(separator + 1);
    if (!occurredAt || !id) return null;
    if (Number.isNaN(Date.parse(occurredAt))) return null;

    return { occurredAt, id };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ devices */

export async function upsertDevice(db: Db, deviceId: string, agentVersion: string): Promise<void> {
  await db.query(
    `INSERT INTO devices (id, agent_version)
     VALUES ($1, $2)
     ON CONFLICT (id) DO UPDATE
       SET last_seen_at = now(),
           agent_version = EXCLUDED.agent_version`,
    [deviceId, agentVersion],
  );
}

/* ------------------------------------------------------------------- events */

export interface InsertEventsResult {
  accepted: number;
  duplicates: number;
}

const EVENT_COLUMNS = 11;

/**
 * Insert a batch as one statement. `ON CONFLICT DO NOTHING` on the client-supplied
 * id is what makes the extension's retry queue safe to flush more than once —
 * a service worker killed mid-POST will re-send the same batch on wake.
 */
export async function insertEvents(db: Db, deviceId: string, events: ActivityEvent[]): Promise<InsertEventsResult> {
  if (events.length === 0) return { accepted: 0, duplicates: 0 };

  const values: unknown[] = [];
  const tuples = events.map((event, index) => {
    const base = index * EVENT_COLUMNS;
    values.push(
      event.id,
      deviceId,
      event.type,
      event.occurredAt,
      event.url ?? null,
      event.host ?? null,
      event.title ?? null,
      event.tabId ?? null,
      event.windowId ?? null,
      event.durationMs ?? null,
      event.metadata ? JSON.stringify(event.metadata) : null,
    );
    const placeholders = Array.from({ length: EVENT_COLUMNS }, (_, offset) => `$${base + offset + 1}`);
    return `(${placeholders.join(', ')})`;
  });

  const { rowCount } = await db.query(
    `INSERT INTO activity_events
       (id, device_id, type, occurred_at, url, host, title, tab_id, window_id, duration_ms, metadata)
     VALUES ${tuples.join(', ')}
     ON CONFLICT (id) DO NOTHING`,
    values,
  );

  const accepted = rowCount ?? 0;
  return { accepted, duplicates: events.length - accepted };
}

/* ------------------------------------------------------------- observations */

export interface ObservationRecord {
  eventId: string;
  deviceId: string;
  occurredAt: string;
  url: string | null;
  host: string | null;
  title: string | null;
  tabId: number | null;
  analysis: StoredAnalysis | null;
  skipReason: SkipReason | null;
  latencyMs: number;
  screenshot: { mediaType: string; bytes: Buffer; width?: number; height?: number } | null;
}

/**
 * Write one screen observation: the event row, its analysis, and the raw
 * screenshot when retention is configured to keep pixels. All in one transaction
 * so a timeline row never exists without the analysis a caller was promised.
 */
export async function insertObservation(db: Db, record: ObservationRecord): Promise<void> {
  await withTransaction(db, async (client) => {
    await client.query(
      `INSERT INTO activity_events
         (id, device_id, type, occurred_at, url, host, title, tab_id, skip_reason)
       VALUES ($1, $2, 'screen_observation', $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO NOTHING`,
      [
        record.eventId,
        record.deviceId,
        record.occurredAt,
        record.url,
        record.host,
        record.title,
        record.tabId,
        record.skipReason,
      ],
    );

    if (record.analysis) {
      const a = record.analysis;
      await client.query(
        `INSERT INTO screen_analyses
           (event_id, source, model, summary, activity, category, app_or_site, topics, topics_text,
            focus_level, contains_sensitive, sensitive_reason, confidence, redacted, latency_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         ON CONFLICT (event_id) DO NOTHING`,
        [
          record.eventId,
          a.source,
          a.model,
          a.summary,
          a.activity,
          a.category,
          a.appOrSite,
          a.topics,
          // Flattened here because the search_tsv generated column cannot call
          // array_to_string — see migrations/001_init.sql.
          a.topics.join(' '),
          a.focusLevel,
          a.containsSensitiveContent,
          a.sensitiveReason,
          a.confidence,
          a.redacted,
          record.latencyMs,
        ],
      );
    }

    if (record.screenshot) {
      await client.query(
        `INSERT INTO screenshots (event_id, media_type, width, height, bytes)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (event_id) DO NOTHING`,
        [
          record.eventId,
          record.screenshot.mediaType,
          record.screenshot.width ?? null,
          record.screenshot.height ?? null,
          record.screenshot.bytes,
        ],
      );
    }
  });
}

/* ----------------------------------------------------------------- timeline */

interface TimelineRow {
  id: string;
  device_id: string;
  type: string;
  occurred_at: string;
  url: string | null;
  host: string | null;
  title: string | null;
  duration_ms: number | null;
  skip_reason: string | null;
  has_screenshot: boolean;
  source: string | null;
  model: string | null;
  summary: string | null;
  activity: string | null;
  category: string | null;
  app_or_site: string | null;
  topics: string[] | null;
  focus_level: string | null;
  contains_sensitive: boolean | null;
  sensitive_reason: string | null;
  confidence: number | null;
  redacted: boolean | null;
}

function mapTimelineRow(row: TimelineRow): TimelineItem {
  const analysis: StoredAnalysis | null =
    row.summary === null
      ? null
      : {
          source: row.source as AnalysisSource,
          model: row.model,
          summary: row.summary,
          activity: row.activity ?? '',
          category: (row.category ?? 'other') as ActivityCategory,
          appOrSite: row.app_or_site ?? '',
          topics: row.topics ?? [],
          focusLevel: (row.focus_level ?? 'browsing') as FocusLevel,
          containsSensitiveContent: row.contains_sensitive ?? false,
          sensitiveReason: row.sensitive_reason,
          confidence: row.confidence ?? 0,
          redacted: row.redacted ?? false,
        };

  return {
    eventId: row.id,
    deviceId: row.device_id,
    type: row.type as ActivityEventType,
    occurredAt: row.occurred_at,
    url: row.url,
    host: row.host,
    title: row.title,
    durationMs: row.duration_ms,
    analysis,
    skipReason: (row.skip_reason as SkipReason | null) ?? null,
    hasScreenshot: row.has_screenshot,
  };
}

export async function queryTimeline(db: Db, query: TimelineQuery): Promise<TimelineResponse> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  const bind = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  if (query.from) conditions.push(`e.occurred_at >= ${bind(query.from)}`);
  if (query.to) conditions.push(`e.occurred_at <= ${bind(query.to)}`);
  if (query.deviceId) conditions.push(`e.device_id = ${bind(query.deviceId)}`);
  if (query.type) conditions.push(`e.type = ${bind(query.type)}`);
  if (query.category) conditions.push(`a.category = ${bind(query.category)}`);

  if (query.q) {
    // Full-text over the analysis, plus a plain substring match on the page title
    // and host — those live on activity_events and are not in the tsvector.
    const term = bind(query.q);
    const like = bind(`%${query.q}%`);
    conditions.push(
      `(a.search_tsv @@ websearch_to_tsquery('english', ${term})
        OR e.title ILIKE ${like}
        OR e.host ILIKE ${like})`,
    );
  }

  if (query.cursor) {
    const decoded = decodeCursor(query.cursor);
    if (decoded) {
      // Row-value comparison so the composite (occurred_at DESC, id DESC) index
      // can serve this directly.
      conditions.push(`(e.occurred_at, e.id) < (${bind(decoded.occurredAt)}, ${bind(decoded.id)})`);
    }
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  // Fetch one extra row to learn whether another page exists, without a COUNT.
  const limitParam = bind(query.limit + 1);

  const { rows } = await db.query<TimelineRow>(
    `SELECT e.id, e.device_id, e.type, e.occurred_at, e.url, e.host, e.title,
            e.duration_ms, e.skip_reason,
            (s.event_id IS NOT NULL) AS has_screenshot,
            a.source, a.model, a.summary, a.activity, a.category, a.app_or_site,
            a.topics, a.focus_level, a.contains_sensitive, a.sensitive_reason,
            a.confidence, a.redacted
       FROM activity_events e
       LEFT JOIN screen_analyses a ON a.event_id = e.id
       LEFT JOIN screenshots     s ON s.event_id = e.id
       ${where}
      ORDER BY e.occurred_at DESC, e.id DESC
      LIMIT ${limitParam}`,
    params,
  );

  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  const last = page.at(-1);

  return {
    items: page.map(mapTimelineRow),
    nextCursor: hasMore && last ? encodeCursor(last.occurred_at, last.id) : null,
  };
}

export async function getScreenshot(
  db: Db,
  eventId: string,
): Promise<{ mediaType: string; bytes: Buffer } | null> {
  const { rows } = await db.query<{ media_type: string; bytes: Buffer }>(
    'SELECT media_type, bytes FROM screenshots WHERE event_id = $1',
    [eventId],
  );
  const row = rows[0];
  return row ? { mediaType: row.media_type, bytes: row.bytes } : null;
}

/* -------------------------------------------------------------------- stats */

export async function queryStats(db: Db, query: StatsQuery): Promise<StatsResponse> {
  const to = query.to ?? new Date().toISOString();
  const from = query.from ?? new Date(Date.parse(to) - 7 * 24 * 60 * 60 * 1000).toISOString();
  const deviceFilter = query.deviceId ? 'AND e.device_id = $3' : '';
  const params: unknown[] = query.deviceId ? [from, to, query.deviceId] : [from, to];

  const totalsPromise = db.query<{
    events: string;
    observations: string;
    analysed_by_ai: string;
    skipped: string;
    active_ms: string | null;
  }>(
    `SELECT count(*)                                                          AS events,
            count(*) FILTER (WHERE e.type = 'screen_observation')             AS observations,
            count(a.event_id) FILTER (WHERE a.source = 'claude')              AS analysed_by_ai,
            count(*) FILTER (WHERE e.skip_reason IS NOT NULL)                 AS skipped,
            coalesce(sum(e.duration_ms), 0)                                   AS active_ms
       FROM activity_events e
       LEFT JOIN screen_analyses a ON a.event_id = e.id
      WHERE e.occurred_at BETWEEN $1 AND $2 ${deviceFilter}`,
    params,
  );

  const byCategoryPromise = db.query<{ category: string; observations: string; active_ms: string | null }>(
    `SELECT a.category,
            count(*)                        AS observations,
            coalesce(sum(e.duration_ms), 0) AS active_ms
       FROM screen_analyses a
       JOIN activity_events e ON e.id = a.event_id
      WHERE e.occurred_at BETWEEN $1 AND $2 ${deviceFilter}
      GROUP BY a.category
      ORDER BY observations DESC`,
    params,
  );

  const topHostsPromise = db.query<{ host: string; events: string; active_ms: string | null }>(
    `SELECT e.host,
            count(*)                        AS events,
            coalesce(sum(e.duration_ms), 0) AS active_ms
       FROM activity_events e
      WHERE e.occurred_at BETWEEN $1 AND $2
        AND e.host IS NOT NULL AND e.host <> '' ${deviceFilter}
      GROUP BY e.host
      ORDER BY active_ms DESC, events DESC
      LIMIT 10`,
    params,
  );

  const [totals, byCategory, topHosts] = await Promise.all([totalsPromise, byCategoryPromise, topHostsPromise]);
  const t = totals.rows[0];

  return {
    range: { from, to },
    totals: {
      events: Number(t?.events ?? 0),
      observations: Number(t?.observations ?? 0),
      analysedByAi: Number(t?.analysed_by_ai ?? 0),
      skipped: Number(t?.skipped ?? 0),
      activeMs: Number(t?.active_ms ?? 0),
    },
    byCategory: byCategory.rows.map((row) => ({
      category: row.category as ActivityCategory,
      observations: Number(row.observations),
      activeMs: Number(row.active_ms ?? 0),
    })),
    topHosts: topHosts.rows.map((row) => ({
      host: row.host,
      events: Number(row.events),
      activeMs: Number(row.active_ms ?? 0),
    })),
  };
}

/* --------------------------------------------------------------- retention */

/**
 * Delete events, which cascades to analyses and screenshots. Used both by the
 * user-facing DELETE /v1/data route and by the scheduled retention sweep.
 */
export async function deleteEvents(db: Db, options: { deviceId?: string; before?: string }): Promise<number> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (options.deviceId) {
    params.push(options.deviceId);
    conditions.push(`device_id = $${params.length}`);
  }
  if (options.before) {
    params.push(options.before);
    conditions.push(`occurred_at < $${params.length}`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const { rowCount } = await db.query(`DELETE FROM activity_events ${where}`, params);
  return rowCount ?? 0;
}

export async function ping(db: Db): Promise<boolean> {
  try {
    await db.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
