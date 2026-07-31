import { z } from 'zod';

/**
 * Lifecycle signals the extension emits. `screen_observation` is uploaded through
 * its own endpoint (it carries an image), but it lands in the same event table so
 * the timeline is a single ordered stream.
 */
export const ACTIVITY_EVENT_TYPES = [
  'session_start',
  'session_stop',
  'navigation',
  'tab_activated',
  'tab_closed',
  'window_focus_gained',
  'window_focus_lost',
  'idle_start',
  'idle_end',
  'screen_observation',
] as const;

export const activityEventTypeSchema = z.enum(ACTIVITY_EVENT_TYPES);
export type ActivityEventType = z.infer<typeof activityEventTypeSchema>;

/** Why an observation was skipped instead of analysed. */
export const SKIP_REASONS = [
  'paused',
  'blocked_host',
  'incognito',
  'unsupported_scheme',
  'user_idle',
  'no_visible_change',
  'quota_exceeded',
  /** The model's safety classifiers declined the request. */
  'refused_by_model',
  /** The call failed, or the reply did not match the expected schema. */
  'analysis_failed',
] as const;

export const skipReasonSchema = z.enum(SKIP_REASONS);
export type SkipReason = z.infer<typeof skipReasonSchema>;

const isoDateTime = z.string().datetime({ offset: true });

/**
 * Client-generated UUID. The server upserts on it, which makes the extension's
 * retry queue safe to flush more than once — the common case when the service
 * worker is killed mid-request.
 */
export const eventIdSchema = z.string().uuid();

export const activityEventSchema = z.object({
  id: eventIdSchema,
  type: activityEventTypeSchema,
  occurredAt: isoDateTime,
  /** Already sanitised by the extension; the server sanitises again. */
  url: z.string().max(2100).optional(),
  host: z.string().max(255).optional(),
  title: z.string().max(500).optional(),
  tabId: z.number().int().optional(),
  windowId: z.number().int().optional(),
  /** Dwell time attributed to the *previous* state, in milliseconds. */
  durationMs: z.number().int().min(0).max(24 * 60 * 60 * 1000).optional(),
  /** Small bag of extra context; kept tiny to avoid it becoming a data dump. */
  metadata: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
});

export type ActivityEvent = z.infer<typeof activityEventSchema>;

/** Screenshot payload. Base64 without the `data:` prefix. */
export const screenshotSchema = z.object({
  mediaType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  dataBase64: z.string().min(1),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});

export type Screenshot = z.infer<typeof screenshotSchema>;
