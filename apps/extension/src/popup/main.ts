import './popup.css';

import type { AgentStatus, CommandResult } from '../lib/messages.ts';
import { sendCommand } from '../lib/messages.ts';

/**
 * The popup is the consent surface. It answers three questions at a glance:
 * is it recording, what would it capture next, and how do I stop it.
 */

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

const ui = {
  statePill: element('statePill'),
  setupNotice: element('setupNotice'),
  openOptionsFromNotice: element<HTMLButtonElement>('openOptionsFromNotice'),
  switchRow: element('switchRow'),
  toggle: element<HTMLInputElement>('recordingToggle'),
  switchHint: element('switchHint'),
  disclosure: element('disclosure'),
  currentHost: element('currentHost'),
  interval: element('interval'),
  blockedNote: element('blockedNote'),
  pauseRow: element('pauseRow'),
  pause15: element<HTMLButtonElement>('pause15'),
  pause60: element<HTMLButtonElement>('pause60'),
  resume: element<HTMLButtonElement>('resume'),
  queued: element('queued'),
  lastCapture: element('lastCapture'),
  lastUpload: element('lastUpload'),
  errorRow: element('errorRow'),
  messageRow: element('messageRow'),
  openDashboard: element<HTMLButtonElement>('openDashboard'),
  flushNow: element<HTMLButtonElement>('flushNow'),
  openOptions: element<HTMLButtonElement>('openOptions'),
};

function relativeTime(timestamp: number | null): string {
  if (timestamp === null) return 'never';

  const seconds = Math.round((Date.now() - timestamp) / 1000);
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  return `${Math.round(seconds / 3600)}h ago`;
}

function formatInterval(seconds: number): string {
  if (seconds < 60) return `${seconds} seconds`;
  const minutes = Math.round(seconds / 60);
  return minutes === 1 ? 'minute' : `${minutes} minutes`;
}

function show(node: HTMLElement, visible: boolean): void {
  node.hidden = !visible;
}

function render(status: AgentStatus): void {
  const paused = status.settings.recording && !status.active;

  ui.statePill.textContent = status.active ? 'Recording' : paused ? 'Paused' : 'Off';
  ui.statePill.dataset.state = status.active ? 'recording' : paused ? 'paused' : 'off';

  // Until a server and key exist, hide the switch entirely rather than offering a
  // toggle that silently does nothing.
  show(ui.setupNotice, !status.configured);
  show(ui.switchRow, status.configured);

  ui.toggle.checked = status.settings.recording;
  ui.switchHint.textContent = status.active
    ? `Capturing your active tab every ${formatInterval(status.settings.captureIntervalSeconds)}`
    : paused
      ? 'Paused — no screenshots are being taken'
      : 'Off — nothing is being captured';

  show(ui.disclosure, status.active);
  ui.currentHost.textContent = status.currentHost ?? 'no eligible tab';
  ui.currentHost.title = status.currentHost ?? '';
  ui.interval.textContent = formatInterval(status.settings.captureIntervalSeconds);
  show(ui.blockedNote, status.currentHostBlocked);

  show(ui.pauseRow, status.settings.recording);
  show(ui.pause15, !paused);
  show(ui.pause60, !paused);
  show(ui.resume, paused);

  ui.queued.textContent = String(status.queuedEvents);
  ui.lastCapture.textContent = relativeTime(status.lastCaptureAt);
  ui.lastUpload.textContent = relativeTime(status.lastUploadAt);

  ui.errorRow.textContent = status.lastError ?? '';
  show(ui.errorRow, status.lastError !== null);
}

function flash(message: string): void {
  ui.messageRow.textContent = message;
  show(ui.messageRow, true);
}

/** Every command replies with either a fresh status or a message; handle both. */
async function dispatch(command: Parameters<typeof sendCommand>[0]): Promise<void> {
  show(ui.messageRow, false);

  let result: CommandResult;
  try {
    result = await sendCommand(command);
  } catch (error) {
    ui.errorRow.textContent = error instanceof Error ? error.message : String(error);
    show(ui.errorRow, true);
    return;
  }

  if (!result.ok) {
    ui.errorRow.textContent = result.error;
    show(ui.errorRow, true);
    return;
  }

  if ('status' in result) {
    render(result.status);
  } else {
    flash(result.message);
    await refresh();
  }
}

async function refresh(): Promise<void> {
  const result = await sendCommand({ type: 'getStatus' });
  if (result.ok && 'status' in result) render(result.status);
}

ui.toggle.addEventListener('change', () => {
  void dispatch({ type: 'setRecording', recording: ui.toggle.checked });
});

ui.pause15.addEventListener('click', () => void dispatch({ type: 'pause', minutes: 15 }));
ui.pause60.addEventListener('click', () => void dispatch({ type: 'pause', minutes: 60 }));
ui.resume.addEventListener('click', () => void dispatch({ type: 'resume' }));
ui.flushNow.addEventListener('click', () => void dispatch({ type: 'flushNow' }));

ui.openOptions.addEventListener('click', () => chrome.runtime.openOptionsPage());
ui.openOptionsFromNotice.addEventListener('click', () => chrome.runtime.openOptionsPage());

ui.openDashboard.addEventListener('click', async () => {
  const result = await sendCommand({ type: 'getStatus' });
  if (result.ok && 'status' in result) {
    await chrome.tabs.create({ url: result.status.settings.dashboardUrl });
  }
});

void refresh();

// The popup stays open while the user reads it; keep the counters honest.
const timer = setInterval(() => void refresh(), 5_000);
window.addEventListener('unload', () => clearInterval(timer));
