import type { ActivityEvent, ActivityEventType } from '@lucid/shared';
import { redactSecrets, sanitizeUrl, truncate } from '@lucid/shared/redaction';

import { getSettings, isActive } from '../lib/settings.ts';
import { enqueue } from './queue.ts';

/**
 * Activity tracking.
 *
 * The model is a **focus period**: one (tab, URL) pair, in a focused window, with
 * the user not idle. A period ends when any of those stops being true, and the
 * event that records it is named after *why* it ended and carries that period's
 * own duration.
 *
 * Attributing duration to the period that just finished — rather than emitting it
 * alongside the next one — is what makes `SUM(duration_ms) GROUP BY host` in the
 * stats query correct without a self-join.
 *
 * Resumption (idle → active, window refocused) also emits a zero-duration marker,
 * so a timeline reader can see the gap close instead of inferring it.
 */

const FOCUS_KEY = 'focus';

interface FocusPeriod {
  tabId: number;
  url: string;
  host: string;
  title: string;
  startedAt: number;
}

/**
 * Held in `chrome.storage.session`, not `local`: it is scratch state for the
 * current browser run and has no business surviving on disk. The service worker
 * is killed and respawned constantly, so it cannot live in a module variable.
 */
async function readFocus(): Promise<FocusPeriod | null> {
  const stored = await chrome.storage.session.get(FOCUS_KEY);
  return (stored[FOCUS_KEY] as FocusPeriod | undefined) ?? null;
}

async function writeFocus(period: FocusPeriod | null): Promise<void> {
  if (period) {
    await chrome.storage.session.set({ [FOCUS_KEY]: period });
  } else {
    await chrome.storage.session.remove(FOCUS_KEY);
  }
}

export function getCurrentFocus(): Promise<FocusPeriod | null> {
  return readFocus();
}

/** Periods shorter than this are navigation noise — redirects, interstitials. */
const MIN_PERIOD_MS = 1_500;

/** Guards against a machine that slept mid-period reporting a 14-hour page view. */
const MAX_PERIOD_MS = 4 * 60 * 60 * 1000;

function toPeriod(tab: chrome.tabs.Tab): FocusPeriod | null {
  if (tab.id === undefined || !tab.url) return null;

  const sanitized = sanitizeUrl(tab.url);
  // No host means a chrome://, file:// or extension page. Those are not recorded
  // at all: the URL alone can be revealing and there is nothing useful to log.
  if (!sanitized.host) return null;

  return {
    tabId: tab.id,
    url: sanitized.url,
    host: sanitized.host,
    title: truncate(redactSecrets(tab.title ?? '').text, 500),
    startedAt: Date.now(),
  };
}

function buildEvent(type: ActivityEventType, period: FocusPeriod, durationMs: number | null): ActivityEvent {
  return {
    id: crypto.randomUUID(),
    type,
    occurredAt: new Date().toISOString(),
    url: period.url,
    host: period.host,
    title: period.title || undefined,
    tabId: period.tabId,
    ...(durationMs === null ? {} : { durationMs }),
  };
}

/** Close the current period, recording why it ended and how long it lasted. */
async function endPeriod(reason: ActivityEventType): Promise<void> {
  const period = await readFocus();
  await writeFocus(null);
  if (!period) return;

  const durationMs = Date.now() - period.startedAt;
  if (durationMs < MIN_PERIOD_MS) return;

  await enqueue(buildEvent(reason, period, Math.min(durationMs, MAX_PERIOD_MS)));
}

async function startPeriod(tab: chrome.tabs.Tab | undefined, marker?: ActivityEventType): Promise<void> {
  if (!tab) return;

  const period = toPeriod(tab);
  await writeFocus(period);

  // Zero-duration marker for resumption events, so the gap is explicit.
  if (period && marker) {
    await enqueue(buildEvent(marker, period, null));
  }
}

async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

/** Bail out of every handler unless recording is on and not paused. */
async function tracking(): Promise<boolean> {
  return isActive(await getSettings());
}

export async function beginSession(): Promise<void> {
  await startPeriod(await activeTab(), 'session_start');
}

export async function endSession(): Promise<void> {
  await endPeriod('session_stop');
}

export function registerTrackerListeners(): void {
  chrome.tabs.onActivated.addListener(async ({ tabId }) => {
    if (!(await tracking())) return;
    await endPeriod('tab_activated');
    await startPeriod(await chrome.tabs.get(tabId).catch(() => undefined));
  });

  chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
    if (!tab.active || !(await tracking())) return;

    if (changeInfo.url) {
      await endPeriod('navigation');
      await startPeriod(tab);
      return;
    }

    // A title arriving late (SPA route change, async <title> update) should refresh
    // the current period without ending it — the user has not gone anywhere.
    if (changeInfo.title) {
      const period = await readFocus();
      if (period && period.tabId === tabId) {
        await writeFocus({ ...period, title: truncate(redactSecrets(changeInfo.title).text, 500) });
      }
    }
  });

  chrome.tabs.onRemoved.addListener(async (tabId) => {
    if (!(await tracking())) return;
    const period = await readFocus();
    if (period?.tabId === tabId) await endPeriod('tab_closed');
  });

  chrome.windows.onFocusChanged.addListener(async (windowId) => {
    if (!(await tracking())) return;

    if (windowId === chrome.windows.WINDOW_ID_NONE) {
      await endPeriod('window_focus_lost');
      return;
    }
    await startPeriod(await activeTab(), 'window_focus_gained');
  });

  chrome.idle.onStateChanged.addListener(async (state) => {
    if (!(await tracking())) return;

    if (state === 'active') {
      await startPeriod(await activeTab(), 'idle_end');
    } else {
      // 'idle' and 'locked' both mean the user is not at the keyboard.
      await endPeriod('idle_start');
    }
  });
}
