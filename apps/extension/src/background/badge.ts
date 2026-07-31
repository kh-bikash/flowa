import { isActive, type Settings } from '../lib/settings.ts';

/**
 * The badge is the honesty signal: while Lucid is capturing, the toolbar says so.
 *
 * An agent that screenshots your screen must not be able to run invisibly, so this
 * is deliberately not configurable — there is no "hide the indicator" setting.
 */
export async function updateBadge(settings: Settings): Promise<void> {
  if (isActive(settings)) {
    await chrome.action.setBadgeText({ text: 'REC' });
    await chrome.action.setBadgeBackgroundColor({ color: '#C2410C' });
    await chrome.action.setTitle({ title: 'Lucid is recording your activity' });
    return;
  }

  if (settings.recording && settings.pausedUntil !== null) {
    const minutes = Math.max(1, Math.ceil((settings.pausedUntil - Date.now()) / 60_000));
    await chrome.action.setBadgeText({ text: 'II' });
    await chrome.action.setBadgeBackgroundColor({ color: '#525252' });
    await chrome.action.setTitle({ title: `Lucid is paused for ${minutes} more minute(s)` });
    return;
  }

  await chrome.action.setBadgeText({ text: '' });
  await chrome.action.setTitle({ title: 'Lucid is off' });
}
