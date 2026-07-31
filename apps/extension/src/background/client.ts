import type {
  ActivityEvent,
  IngestEventsResponse,
  IngestObservationRequest,
  IngestObservationResponse,
} from '@lucid/shared';
import { AGENT_KEY_HEADER } from '@lucid/shared/constants';

import type { Settings } from '../lib/settings.ts';

export const AGENT_VERSION = chrome.runtime.getManifest().version;

/** Raised for a non-2xx response, carrying the status so callers can decide on retry. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /**
   * 4xx means the request itself is wrong — a bad key, a malformed batch — and
   * re-sending it unchanged will fail identically. Only 408/429 and 5xx are worth
   * queueing for another attempt.
   */
  get retryable(): boolean {
    if (this.status === 408 || this.status === 429) return true;
    return this.status >= 500;
  }
}

const REQUEST_TIMEOUT_MS = 20_000;

async function request<T>(settings: Settings, path: string, init: RequestInit): Promise<T> {
  const base = settings.serverUrl.replace(/\/+$/, '');

  // A hung request in a service worker holds the worker alive and blocks the next
  // alarm, so every call gets a hard deadline.
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      [AGENT_KEY_HEADER]: settings.agentKey,
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    let detail = response.statusText;
    try {
      const body = (await response.json()) as { error?: { message?: string } };
      detail = body.error?.message ?? detail;
    } catch {
      /* a non-JSON error body is not worth failing over */
    }
    throw new ApiError(response.status, `${response.status} ${detail}`);
  }

  return (await response.json()) as T;
}

export function postEvents(settings: Settings, deviceId: string, events: ActivityEvent[]) {
  return request<IngestEventsResponse>(settings, '/v1/events', {
    method: 'POST',
    body: JSON.stringify({ deviceId, agentVersion: AGENT_VERSION, events }),
  });
}

export function postObservation(settings: Settings, payload: Omit<IngestObservationRequest, 'agentVersion'>) {
  return request<IngestObservationResponse>(settings, '/v1/observations', {
    method: 'POST',
    body: JSON.stringify({ ...payload, agentVersion: AGENT_VERSION }),
  });
}

export function deleteAllData(settings: Settings, deviceId: string) {
  return request<{ deletedEvents: number }>(settings, '/v1/data', {
    method: 'DELETE',
    body: JSON.stringify({ deviceId, confirm: 'DELETE' }),
  });
}

/** Health check for the options page's "test connection" button. */
export async function checkHealth(settings: Settings): Promise<{ ok: boolean; detail: string }> {
  try {
    const health = await request<{ status: string; vision: { provider: string; model: string | null } }>(
      settings,
      '/v1/health',
      { method: 'GET' },
    );
    const model = health.vision.model ? ` (${health.vision.model})` : '';
    return { ok: health.status === 'ok', detail: `${health.status} — analyser: ${health.vision.provider}${model}` };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
}
