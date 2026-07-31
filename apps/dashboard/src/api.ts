import type { StatsResponse, TimelineQuery, TimelineResponse } from '@lucid/shared';
import { AGENT_KEY_HEADER } from '@lucid/shared/constants';

/**
 * API client.
 *
 * Connection details live in localStorage rather than a build-time env var: the
 * dashboard is meant to be pointed at whichever server the user is running, and
 * baking the agent key into a bundle would be worse than storing it.
 */

const STORAGE_KEY = 'lucid.connection';

export interface Connection {
  serverUrl: string;
  agentKey: string;
}

export function loadConnection(): Connection | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<Connection>;
    if (!parsed.serverUrl || !parsed.agentKey) return null;
    return { serverUrl: parsed.serverUrl, agentKey: parsed.agentKey };
  } catch {
    return null;
  }
}

export function saveConnection(connection: Connection): void {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ serverUrl: connection.serverUrl.replace(/\/+$/, ''), agentKey: connection.agentKey }),
  );
}

export function clearConnection(): void {
  localStorage.removeItem(STORAGE_KEY);
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function get<T>(connection: Connection, path: string, params: Record<string, string | undefined>, signal?: AbortSignal): Promise<T> {
  const url = new URL(`${connection.serverUrl}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') url.searchParams.set(key, value);
  }

  const response = await fetch(url, {
    headers: { [AGENT_KEY_HEADER]: connection.agentKey },
    signal,
  });

  if (!response.ok) {
    let message = response.statusText;
    try {
      const body = (await response.json()) as { error?: { message?: string } };
      message = body.error?.message ?? message;
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(response.status, message);
  }

  return (await response.json()) as T;
}

export interface TimelineFilters {
  from?: string;
  to?: string;
  q?: string;
  category?: string;
  limit?: number;
  cursor?: string;
}

export function fetchTimeline(
  connection: Connection,
  filters: TimelineFilters,
  signal?: AbortSignal,
): Promise<TimelineResponse> {
  return get<TimelineResponse>(
    connection,
    '/v1/timeline',
    {
      from: filters.from,
      to: filters.to,
      q: filters.q,
      category: filters.category,
      limit: String(filters.limit ?? 50),
      cursor: filters.cursor,
    },
    signal,
  );
}

export function fetchStats(
  connection: Connection,
  range: { from?: string; to?: string },
  signal?: AbortSignal,
): Promise<StatsResponse> {
  return get<StatsResponse>(connection, '/v1/stats', { from: range.from, to: range.to }, signal);
}

/**
 * Fetch a stored screenshot as an object URL.
 *
 * An `<img src>` cannot carry a custom header, and the alternative — accepting the
 * agent key as a query parameter — would put the secret in browser history and
 * server logs. Fetching the bytes with the header and wrapping them in a blob URL
 * keeps auth where it belongs. **Callers must revoke the returned URL.**
 */
export async function fetchScreenshotObjectUrl(connection: Connection, eventId: string): Promise<string> {
  const response = await fetch(`${connection.serverUrl}/v1/events/${eventId}/screenshot`, {
    headers: { [AGENT_KEY_HEADER]: connection.agentKey },
  });

  if (!response.ok) throw new ApiError(response.status, `Could not load screenshot (${response.status})`);
  return URL.createObjectURL(await response.blob());
}

export type { TimelineQuery };
