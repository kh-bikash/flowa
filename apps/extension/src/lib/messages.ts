import type { Settings } from './settings.ts';

/** Commands the popup and options page send to the service worker. */
export type Command =
  | { type: 'getStatus' }
  | { type: 'setRecording'; recording: boolean }
  | { type: 'pause'; minutes: number }
  | { type: 'resume' }
  | { type: 'flushNow' }
  | { type: 'testConnection' }
  | { type: 'deleteAllData' };

export interface AgentStatus {
  settings: Settings;
  active: boolean;
  configured: boolean;
  deviceId: string;
  /** Events waiting to be uploaded. */
  queuedEvents: number;
  lastCaptureAt: number | null;
  lastUploadAt: number | null;
  lastError: string | null;
  /** Host of the tab that would be captured next, for the popup's disclosure line. */
  currentHost: string | null;
  currentHostBlocked: boolean;
}

export type CommandResult =
  | { ok: true; status: AgentStatus }
  | { ok: true; message: string }
  | { ok: false; error: string };

export function sendCommand(command: Command): Promise<CommandResult> {
  return chrome.runtime.sendMessage(command) as Promise<CommandResult>;
}
