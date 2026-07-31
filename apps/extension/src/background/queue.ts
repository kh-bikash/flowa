import type { ActivityEvent } from '@lucid/shared';
import { MAX_EVENTS_PER_BATCH } from '@lucid/shared/constants';

import { getDeviceId, getSettings, isConfigured } from '../lib/settings.ts';
import { ApiError, postEvents } from './client.ts';

const OUTBOX_KEY = 'outbox';

/**
 * Cap on queued events. An MV3 service worker can be offline for a long time, and
 * an unbounded outbox in chrome.storage.local eventually hits the quota and makes
 * *every* write fail. When full, the oldest events are dropped: recent activity is
 * what the user is going to look at.
 */
const MAX_QUEUED_EVENTS = 2_000;

interface Outbox {
  events: ActivityEvent[];
  /** Consecutive failed flushes, used for backoff. */
  failures: number;
  /** Epoch ms before which no flush should be attempted. */
  retryAfter: number;
}

const EMPTY: Outbox = { events: [], failures: 0, retryAfter: 0 };

async function read(): Promise<Outbox> {
  const stored = await chrome.storage.local.get(OUTBOX_KEY);
  return { ...EMPTY, ...(stored[OUTBOX_KEY] as Partial<Outbox> | undefined) };
}

async function write(outbox: Outbox): Promise<void> {
  await chrome.storage.local.set({ [OUTBOX_KEY]: outbox });
}

export async function queueSize(): Promise<number> {
  return (await read()).events.length;
}

export async function enqueue(...events: ActivityEvent[]): Promise<void> {
  if (events.length === 0) return;

  const outbox = await read();
  const combined = [...outbox.events, ...events];
  const overflow = combined.length - MAX_QUEUED_EVENTS;

  await write({
    ...outbox,
    events: overflow > 0 ? combined.slice(overflow) : combined,
  });
}

/** 30s, 1m, 2m, 4m … capped at 30 minutes. */
export function backoffMs(failures: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, failures - 1), 30 * 60_000);
}

export interface FlushOutcome {
  sent: number;
  remaining: number;
  error: string | null;
}

/**
 * Send queued events in batches.
 *
 * Events are only removed once the server has acknowledged them, and the server
 * dedupes on the client-generated id — so a flush interrupted by the worker being
 * killed re-sends rather than loses.
 */
export async function flush(): Promise<FlushOutcome> {
  const settings = await getSettings();
  const outbox = await read();

  if (outbox.events.length === 0) return { sent: 0, remaining: 0, error: null };
  if (!isConfigured(settings)) {
    return { sent: 0, remaining: outbox.events.length, error: 'Server URL or agent key is not set' };
  }
  if (Date.now() < outbox.retryAfter) {
    return { sent: 0, remaining: outbox.events.length, error: 'Backing off after a failed upload' };
  }

  const deviceId = await getDeviceId();
  let pending = outbox.events;
  let sent = 0;

  while (pending.length > 0) {
    const batch = pending.slice(0, MAX_EVENTS_PER_BATCH);

    try {
      await postEvents(settings, deviceId, batch);
    } catch (error) {
      const retryable = !(error instanceof ApiError) || error.retryable;
      const failures = outbox.failures + 1;

      // A non-retryable batch is dropped rather than blocking the queue forever
      // behind a payload the server will never accept.
      await write({
        events: retryable ? pending : pending.slice(batch.length),
        failures,
        retryAfter: Date.now() + backoffMs(failures),
      });

      return {
        sent,
        remaining: retryable ? pending.length : pending.length - batch.length,
        error: error instanceof Error ? error.message : String(error),
      };
    }

    pending = pending.slice(batch.length);
    sent += batch.length;
    // Persist progress per batch: if the worker dies mid-flush, only the
    // already-acknowledged events are gone.
    await write({ events: pending, failures: 0, retryAfter: 0 });
  }

  return { sent, remaining: 0, error: null };
}

export async function clearQueue(): Promise<void> {
  await write(EMPTY);
}
