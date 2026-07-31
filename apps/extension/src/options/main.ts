import './options.css';

import { sendCommand } from '../lib/messages.ts';
import { DEFAULT_SETTINGS, getDeviceId, getSettings, saveSettings, type Settings } from '../lib/settings.ts';

/**
 * Settings page. Reads and writes chrome.storage directly rather than going
 * through the service worker — the worker watches storage for changes and
 * re-syncs its alarms and badge, so there is nothing to notify.
 */

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

const ui = {
  form: element<HTMLFormElement>('settingsForm'),
  serverUrl: element<HTMLInputElement>('serverUrl'),
  agentKey: element<HTMLInputElement>('agentKey'),
  dashboardUrl: element<HTMLInputElement>('dashboardUrl'),
  captureIntervalSeconds: element<HTMLInputElement>('captureIntervalSeconds'),
  idleThresholdSeconds: element<HTMLInputElement>('idleThresholdSeconds'),
  maxImageWidth: element<HTMLInputElement>('maxImageWidth'),
  jpegQuality: element<HTMLInputElement>('jpegQuality'),
  blockedHostPatterns: element<HTMLTextAreaElement>('blockedHostPatterns'),
  testConnection: element<HTMLButtonElement>('testConnection'),
  connectionStatus: element('connectionStatus'),
  saveStatus: element('saveStatus'),
  deleteAll: element<HTMLButtonElement>('deleteAll'),
  deleteStatus: element('deleteStatus'),
  deviceId: element('deviceId'),
};

type Tone = 'ok' | 'error' | 'neutral';

function setStatus(node: HTMLElement, message: string, tone: Tone = 'neutral'): void {
  node.textContent = message;
  if (tone === 'neutral') {
    delete node.dataset.tone;
  } else {
    node.dataset.tone = tone;
  }
}

function fill(settings: Settings): void {
  ui.serverUrl.value = settings.serverUrl;
  ui.agentKey.value = settings.agentKey;
  ui.dashboardUrl.value = settings.dashboardUrl;
  ui.captureIntervalSeconds.value = String(settings.captureIntervalSeconds);
  ui.idleThresholdSeconds.value = String(settings.idleThresholdSeconds);
  ui.maxImageWidth.value = String(settings.maxImageWidth);
  ui.jpegQuality.value = String(settings.jpegQuality);
  ui.blockedHostPatterns.value = settings.blockedHostPatterns.join('\n');
}

/** Clamp to the same bounds the inputs advertise, in case they are bypassed. */
function number(input: HTMLInputElement, fallback: number): number {
  const parsed = Number.parseInt(input.value, 10);
  if (!Number.isFinite(parsed)) return fallback;

  const min = Number.parseInt(input.min, 10);
  const max = Number.parseInt(input.max, 10);
  return Math.min(Number.isFinite(max) ? max : parsed, Math.max(Number.isFinite(min) ? min : parsed, parsed));
}

function collect(): Partial<Settings> {
  return {
    serverUrl: ui.serverUrl.value.trim().replace(/\/+$/, ''),
    agentKey: ui.agentKey.value.trim(),
    dashboardUrl: ui.dashboardUrl.value.trim().replace(/\/+$/, '') || DEFAULT_SETTINGS.dashboardUrl,
    captureIntervalSeconds: number(ui.captureIntervalSeconds, DEFAULT_SETTINGS.captureIntervalSeconds),
    idleThresholdSeconds: number(ui.idleThresholdSeconds, DEFAULT_SETTINGS.idleThresholdSeconds),
    maxImageWidth: number(ui.maxImageWidth, DEFAULT_SETTINGS.maxImageWidth),
    jpegQuality: number(ui.jpegQuality, DEFAULT_SETTINGS.jpegQuality),
    blockedHostPatterns: ui.blockedHostPatterns.value
      .split('\n')
      .map((line) => line.trim().toLowerCase())
      .filter(Boolean),
  };
}

ui.form.addEventListener('submit', async (submitEvent) => {
  submitEvent.preventDefault();
  const saved = await saveSettings(collect());
  fill(saved);
  setStatus(ui.saveStatus, 'Saved', 'ok');
});

ui.testConnection.addEventListener('click', async () => {
  setStatus(ui.connectionStatus, 'Checking…');

  // Save first: testing whatever is in the boxes is more useful than testing
  // whatever was last saved.
  await saveSettings(collect());

  const result = await sendCommand({ type: 'testConnection' });
  if (result.ok && 'message' in result) {
    setStatus(ui.connectionStatus, result.message, 'ok');
  } else if (!result.ok) {
    setStatus(ui.connectionStatus, result.error, 'error');
  }
});

ui.deleteAll.addEventListener('click', async () => {
  // Deliberately a native confirm: this is irreversible, and a custom dialog that
  // looks like part of the page is easier to click through by accident.
  const confirmed = window.confirm(
    'Delete every event this device has sent to the server, including analyses and stored screenshots?\n\nThis cannot be undone.',
  );
  if (!confirmed) return;

  ui.deleteAll.disabled = true;
  setStatus(ui.deleteStatus, 'Deleting…');

  const result = await sendCommand({ type: 'deleteAllData' });
  if (result.ok && 'message' in result) {
    setStatus(ui.deleteStatus, result.message, 'ok');
  } else if (!result.ok) {
    setStatus(ui.deleteStatus, result.error, 'error');
  }

  ui.deleteAll.disabled = false;
});

void (async () => {
  fill(await getSettings());
  ui.deviceId.textContent = await getDeviceId();
})();
