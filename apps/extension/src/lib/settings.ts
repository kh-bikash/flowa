/**
 * Persisted settings.
 *
 * `chrome.storage.local`, never `sync` — the agent key is a shared secret and
 * syncing it would push it through the user's Google account to every machine
 * they are signed into.
 */

export interface Settings {
  serverUrl: string;
  /** Where the popup's "Open dashboard" link points. */
  dashboardUrl: string;
  agentKey: string;
  /**
   * The master switch. Defaults to **false**: installing the extension must not
   * start recording. The user turns it on from the popup, having seen what it does.
   */
  recording: boolean;
  /** Epoch ms until which capture is suspended, or null. */
  pausedUntil: number | null;
  captureIntervalSeconds: number;
  idleThresholdSeconds: number;
  /** User-added host patterns, on top of the built-ins in @lucid/shared. */
  blockedHostPatterns: string[];
  /** Screenshots are downscaled to this width before upload. */
  maxImageWidth: number;
  jpegQuality: number;
}

export const DEFAULT_SETTINGS: Settings = {
  serverUrl: 'http://localhost:8787',
  dashboardUrl: 'http://localhost:5173',
  agentKey: '',
  recording: false,
  pausedUntil: null,
  // Two minutes: frequent enough to see what a work session was about, rare
  // enough that a day of browsing is a few hundred vision calls rather than
  // tens of thousands.
  captureIntervalSeconds: 120,
  idleThresholdSeconds: 60,
  blockedHostPatterns: [],
  // 1280px keeps a screenshot legible to the model while bounding image tokens.
  maxImageWidth: 1280,
  jpegQuality: 60,
};

const SETTINGS_KEY = 'settings';
const DEVICE_ID_KEY = 'deviceId';

export async function getSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...(stored[SETTINGS_KEY] as Partial<Settings> | undefined) };
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

export function onSettingsChanged(listener: (settings: Settings) => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[SETTINGS_KEY]) return;
    listener({ ...DEFAULT_SETTINGS, ...(changes[SETTINGS_KEY].newValue as Partial<Settings> | undefined) });
  });
}

/**
 * A stable per-install id, so one server can hold a laptop's and a desktop's
 * timelines without them being confused for each other. Not an account id and not
 * derived from anything about the machine — a fresh random UUID per install.
 */
export async function getDeviceId(): Promise<string> {
  const stored = await chrome.storage.local.get(DEVICE_ID_KEY);
  const existing = stored[DEVICE_ID_KEY] as string | undefined;
  if (existing) return existing;

  const deviceId = crypto.randomUUID();
  await chrome.storage.local.set({ [DEVICE_ID_KEY]: deviceId });
  return deviceId;
}

/** True when the master switch is on and no temporary pause is in effect. */
export function isActive(settings: Settings, now = Date.now()): boolean {
  if (!settings.recording) return false;
  if (settings.pausedUntil !== null && settings.pausedUntil > now) return false;
  return true;
}

/** Whether the extension has enough configuration to talk to a server. */
export function isConfigured(settings: Settings): boolean {
  return settings.serverUrl.trim().length > 0 && settings.agentKey.trim().length > 0;
}
