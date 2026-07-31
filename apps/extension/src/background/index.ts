import { isBlockedHost } from '@lucid/shared/redaction';

import type { AgentStatus, Command, CommandResult } from '../lib/messages.ts';
import { getDeviceId, getSettings, isActive, isConfigured, onSettingsChanged, saveSettings } from '../lib/settings.ts';
import { updateBadge } from './badge.ts';
import { captureNow } from './capture.ts';
import { checkHealth, deleteAllData } from './client.ts';
import { clearQueue, flush, queueSize } from './queue.ts';
import { beginSession, endSession, getCurrentFocus, registerTrackerListeners } from './tracker.ts';

/**
 * Service worker entry point.
 *
 * An MV3 worker is killed after ~30s idle and respawned on the next event, so
 * nothing here may rely on module state surviving between calls. Scheduling goes
 * through `chrome.alarms` (which wakes the worker) rather than setInterval (which
 * dies with it), and all state lives in chrome.storage.
 */

const CAPTURE_ALARM = 'lucid:capture';
const FLUSH_ALARM = 'lucid:flush';

/** Chrome clamps alarm periods to 30 seconds; asking for less is silently ignored. */
const MIN_ALARM_MINUTES = 0.5;

const RUNTIME_KEYS = {
  lastCaptureAt: 'lastCaptureAt',
  lastUploadAt: 'lastUploadAt',
  lastError: 'lastError',
} as const;

async function setRuntime(patch: Record<string, unknown>): Promise<void> {
  await chrome.storage.session.set(patch);
}

async function getRuntime(): Promise<{ lastCaptureAt: number | null; lastUploadAt: number | null; lastError: string | null }> {
  const stored = await chrome.storage.session.get(Object.values(RUNTIME_KEYS));
  return {
    lastCaptureAt: (stored[RUNTIME_KEYS.lastCaptureAt] as number | undefined) ?? null,
    lastUploadAt: (stored[RUNTIME_KEYS.lastUploadAt] as number | undefined) ?? null,
    lastError: (stored[RUNTIME_KEYS.lastError] as string | undefined) ?? null,
  };
}

/* ------------------------------------------------------------------- alarms */

async function syncAlarms(): Promise<void> {
  const settings = await getSettings();

  if (!isActive(settings)) {
    await chrome.alarms.clear(CAPTURE_ALARM);
    // The flush alarm keeps running: events captured before the user switched off
    // still belong on the server.
    await chrome.alarms.create(FLUSH_ALARM, { periodInMinutes: 1 });
    return;
  }

  await chrome.alarms.create(CAPTURE_ALARM, {
    periodInMinutes: Math.max(MIN_ALARM_MINUTES, settings.captureIntervalSeconds / 60),
  });
  await chrome.alarms.create(FLUSH_ALARM, { periodInMinutes: 1 });
  await chrome.idle.setDetectionInterval(Math.max(15, settings.idleThresholdSeconds));
}

/* ------------------------------------------------------------------- status */

async function buildStatus(): Promise<AgentStatus> {
  const settings = await getSettings();
  const [deviceId, queuedEvents, runtime, focus] = await Promise.all([
    getDeviceId(),
    queueSize(),
    getRuntime(),
    getCurrentFocus(),
  ]);

  return {
    settings,
    active: isActive(settings),
    configured: isConfigured(settings),
    deviceId,
    queuedEvents,
    currentHost: focus?.host ?? null,
    currentHostBlocked: focus ? isBlockedHost(focus.host, settings.blockedHostPatterns) : false,
    ...runtime,
  };
}

/* ------------------------------------------------------------------ actions */

async function runCapture(): Promise<void> {
  const outcome = await captureNow();
  await setRuntime({
    [RUNTIME_KEYS.lastCaptureAt]: Date.now(),
    [RUNTIME_KEYS.lastError]: outcome.error,
  });
  if (outcome.captured) {
    await setRuntime({ [RUNTIME_KEYS.lastUploadAt]: Date.now() });
  }
}

async function runFlush(): Promise<void> {
  const outcome = await flush();
  if (outcome.sent > 0) {
    await setRuntime({ [RUNTIME_KEYS.lastUploadAt]: Date.now() });
  }
  if (outcome.error) {
    await setRuntime({ [RUNTIME_KEYS.lastError]: outcome.error });
  }
}

async function setRecording(recording: boolean): Promise<void> {
  // Turning on always clears a stale pause; otherwise the user flips the switch,
  // sees "recording", and nothing happens for another 40 minutes.
  const settings = await saveSettings({ recording, pausedUntil: null });

  if (recording) {
    await beginSession();
  } else {
    await endSession();
    // Send what we have rather than leaving it queued behind a switch that is now
    // off — the user's intent was to stop collecting, not to lose today's log.
    await runFlush();
  }

  await updateBadge(settings);
  await syncAlarms();
}

async function handleCommand(command: Command): Promise<CommandResult> {
  switch (command.type) {
    case 'getStatus':
      return { ok: true, status: await buildStatus() };

    case 'setRecording':
      await setRecording(command.recording);
      return { ok: true, status: await buildStatus() };

    case 'pause': {
      const settings = await saveSettings({ pausedUntil: Date.now() + command.minutes * 60_000 });
      await endSession();
      await updateBadge(settings);
      await syncAlarms();
      return { ok: true, status: await buildStatus() };
    }

    case 'resume': {
      const settings = await saveSettings({ pausedUntil: null });
      await beginSession();
      await updateBadge(settings);
      await syncAlarms();
      return { ok: true, status: await buildStatus() };
    }

    case 'flushNow': {
      const outcome = await flush();
      if (outcome.error) return { ok: false, error: outcome.error };
      return { ok: true, message: `Uploaded ${outcome.sent} event(s)` };
    }

    case 'testConnection': {
      const health = await checkHealth(await getSettings());
      return health.ok ? { ok: true, message: health.detail } : { ok: false, error: health.detail };
    }

    case 'deleteAllData': {
      // Clear the local queue first: deleting server-side and then uploading a
      // queue full of the same events would immediately undo it.
      await clearQueue();
      const settings = await getSettings();
      const deviceId = await getDeviceId();
      const result = await deleteAllData(settings, deviceId);
      return { ok: true, message: `Deleted ${result.deletedEvents} event(s) from the server` };
    }

    default: {
      const exhaustive: never = command;
      return { ok: false, error: `Unknown command: ${JSON.stringify(exhaustive)}` };
    }
  }
}

/* ------------------------------------------------------------------ wiring */

registerTrackerListeners();

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === CAPTURE_ALARM) void runCapture();
  if (alarm.name === FLUSH_ALARM) void runFlush();
});

chrome.runtime.onMessage.addListener((message: Command, _sender, sendResponse) => {
  handleCommand(message)
    .then(sendResponse)
    .catch((error: unknown) => {
      sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
    });
  // Keeps the message channel open for the async response above.
  return true;
});

chrome.runtime.onInstalled.addListener(async (details) => {
  const settings = await getSettings();
  await updateBadge(settings);
  await syncAlarms();

  // Recording is off on install by design, so send the user somewhere that
  // explains what turning it on means before they do.
  if (details.reason === 'install') {
    await chrome.runtime.openOptionsPage();
  }
});

chrome.runtime.onStartup.addListener(async () => {
  await updateBadge(await getSettings());
  await syncAlarms();
});

onSettingsChanged(async (settings) => {
  await updateBadge(settings);
  await syncAlarms();
});

// The worker also respawns on plain events (an alarm, a message). Re-asserting the
// badge and alarms here keeps them correct after a cold start.
void (async () => {
  await updateBadge(await getSettings());
  await syncAlarms();
})();
