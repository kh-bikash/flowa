import type { IngestObservationResponse, SkipReason } from '@lucid/shared';
import { isBlockedHost, sanitizeUrl } from '@lucid/shared/redaction';

import {
  averageHashFromLuminance,
  bytesToBase64,
  dataUrlToBytes,
  fitWidth,
  hammingDistance,
  luminance,
} from '../lib/imaging.ts';
import { getDeviceId, getSettings, isActive, isConfigured, type Settings } from '../lib/settings.ts';
import { ApiError, postObservation } from './client.ts';
import { enqueue } from './queue.ts';

const LAST_HASH_KEY = 'lastCaptureHash';

/**
 * Perceptual-hash distance below which two screenshots count as the same screen.
 *
 * A 64-bit average hash of a downscaled frame; 4 bits of slack absorbs a blinking
 * cursor, a scrolled pixel or JPEG noise while still noticing a real change. This
 * is a cost control: a tab left open on the same page for an hour would otherwise
 * be thirty identical vision calls.
 */
const HASH_MATCH_THRESHOLD = 4;

export interface CaptureOutcome {
  captured: boolean;
  skipReason: SkipReason | null;
  response: IngestObservationResponse | null;
  error: string | null;
}

const skipped = (skipReason: SkipReason): CaptureOutcome => ({
  captured: false,
  skipReason,
  response: null,
  error: null,
});

/* ------------------------------------------------------------------ imaging */

/**
 * 64-bit average hash of an 8x8 reduction of the frame. Cheap, and robust to
 * exactly the changes we want to ignore.
 */
function averageHash(image: ImageBitmap): string {
  const size = 8;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.drawImage(image, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);

  const values: number[] = [];
  for (let i = 0; i < data.length; i += 4) {
    values.push(luminance(data[i]!, data[i + 1]!, data[i + 2]!));
  }

  return averageHashFromLuminance(values);
}

interface Downscaled {
  base64: string;
  width: number;
  height: number;
  hash: string;
}

/**
 * Downscale to `maxImageWidth` and re-encode as JPEG.
 *
 * Both knobs are cost controls — image tokens scale with pixel count — and 1280px
 * is still comfortably legible to the model for UI text.
 */
async function downscale(dataUrl: string, settings: Settings): Promise<Downscaled | null> {
  const blob = new Blob([dataUrlToBytes(dataUrl)], { type: 'image/jpeg' });
  const bitmap = await createImageBitmap(blob);

  try {
    const { width, height } = fitWidth(bitmap.width, bitmap.height, settings.maxImageWidth);

    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(bitmap, 0, 0, width, height);
    const encoded = await canvas.convertToBlob({
      type: 'image/jpeg',
      quality: settings.jpegQuality / 100,
    });

    return {
      base64: bytesToBase64(new Uint8Array(await encoded.arrayBuffer())),
      width,
      height,
      hash: averageHash(bitmap),
    };
  } finally {
    // ImageBitmaps hold decoded pixel buffers; leaking them in a long-lived
    // worker is how the extension ends up as the memory hog in the task manager.
    bitmap.close();
  }
}

/* ------------------------------------------------------------------ capture */

/**
 * Capture the visible tab and upload it for analysis.
 *
 * The screenshot is never written to extension storage. It exists as a data URL
 * and a blob for the length of this function and is then dropped — if the upload
 * fails, a metadata-only event is queued instead. Persisting pixels to disk to
 * retry later would turn a transient network error into a folder of screenshots.
 */
export async function captureNow(): Promise<CaptureOutcome> {
  const settings = await getSettings();

  if (!isActive(settings)) return skipped('paused');
  if (!isConfigured(settings)) {
    return { captured: false, skipReason: null, response: null, error: 'Server URL or agent key is not set' };
  }

  // Do not photograph a screen nobody is sitting in front of.
  const idleState = await chrome.idle.queryState(settings.idleThresholdSeconds);
  if (idleState !== 'active') return skipped('user_idle');

  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.url || tab.id === undefined) return skipped('unsupported_scheme');
  // Redundant with manifest `incognito: not_allowed`, kept as a second gate.
  if (tab.incognito) return skipped('incognito');

  const sanitized = sanitizeUrl(tab.url);
  if (!sanitized.host) return skipped('unsupported_scheme');
  if (isBlockedHost(sanitized.host, settings.blockedHostPatterns)) return skipped('blocked_host');

  let dataUrl: string;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 80 });
  } catch (error) {
    // Chrome refuses to capture some surfaces (the Web Store, other extensions'
    // pages, a tab mid-navigation). Not an error worth surfacing to the user.
    return { captured: false, skipReason: 'unsupported_scheme', response: null, error: null };
  }

  const image = await downscale(dataUrl, settings);
  if (!image) {
    return { captured: false, skipReason: 'analysis_failed', response: null, error: 'Could not process the screenshot' };
  }

  const previous = (await chrome.storage.session.get(LAST_HASH_KEY))[LAST_HASH_KEY] as string | undefined;
  if (previous && hammingDistance(previous, image.hash) <= HASH_MATCH_THRESHOLD) {
    return skipped('no_visible_change');
  }

  const eventId = crypto.randomUUID();
  const deviceId = await getDeviceId();

  try {
    const response = await postObservation(settings, {
      deviceId,
      eventId,
      occurredAt: new Date().toISOString(),
      url: sanitized.url,
      title: tab.title ?? '',
      tabId: tab.id,
      screenshot: {
        mediaType: 'image/jpeg',
        dataBase64: image.base64,
        width: image.width,
        height: image.height,
      },
    });

    await chrome.storage.session.set({ [LAST_HASH_KEY]: image.hash });
    return { captured: true, skipReason: response.skipReason, response, error: null };
  } catch (error) {
    // The pixels are gone at this point, deliberately. Queue the metadata so the
    // timeline still shows the user was here, and move on.
    await enqueue({
      id: eventId,
      type: 'navigation',
      occurredAt: new Date().toISOString(),
      url: sanitized.url,
      host: sanitized.host,
      title: tab.title ?? undefined,
      tabId: tab.id,
      metadata: { observationUploadFailed: true },
    });

    const retryable = !(error instanceof ApiError) || error.retryable;
    return {
      captured: false,
      skipReason: null,
      response: null,
      error: `${error instanceof Error ? error.message : String(error)}${retryable ? '' : ' (not retried)'}`,
    };
  }
}
