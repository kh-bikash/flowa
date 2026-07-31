// Installs the fake `chrome` global. Must come first: client.ts reads
// chrome.runtime.getManifest() at module scope.
import '../test/fake-chrome.ts';

import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';

import type { ActivityEvent } from '@lucid/shared';

import { localStore, resetFakeChrome } from '../test/fake-chrome.ts';
import { backoffMs, clearQueue, enqueue, flush, queueSize } from './queue.ts';

const OUTBOX_KEY = 'outbox';

function event(index: number): ActivityEvent {
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    type: 'navigation',
    occurredAt: new Date(Date.parse('2026-08-01T00:00:00.000Z') + index * 1000).toISOString(),
    url: `https://example.com/${index}`,
    host: 'example.com',
  };
}

function outbox() {
  return localStore.get(OUTBOX_KEY) as { events: ActivityEvent[]; failures: number; retryAfter: number } | undefined;
}

async function configure() {
  await chrome.storage.local.set({
    settings: { serverUrl: 'http://localhost:8787', agentKey: 'test-key' },
    deviceId: '11111111-2222-4333-8444-555555555555',
  });
}

/** Replace global fetch with a scripted responder. */
function stubFetch(handler: (input: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Array<{ url: string; body: unknown }> = [];

  const fetchMock = mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return handler(url, init ?? {});
  });

  return { calls, restore: () => fetchMock.mock.restore() };
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('backoffMs', () => {
  it('doubles from 30 seconds', () => {
    assert.equal(backoffMs(1), 30_000);
    assert.equal(backoffMs(2), 60_000);
    assert.equal(backoffMs(3), 120_000);
  });

  it('caps at 30 minutes rather than growing without bound', () => {
    assert.equal(backoffMs(20), 30 * 60_000);
  });
});

describe('enqueue', () => {
  beforeEach(resetFakeChrome);

  it('appends in order', async () => {
    await enqueue(event(1), event(2));
    await enqueue(event(3));

    assert.equal(await queueSize(), 3);
    assert.deepEqual(
      outbox()?.events.map((e) => e.url),
      ['https://example.com/1', 'https://example.com/2', 'https://example.com/3'],
    );
  });

  it('is a no-op for an empty call', async () => {
    await enqueue();
    assert.equal(await queueSize(), 0);
  });

  it('drops the oldest events once the cap is reached', async () => {
    // An offline worker must not grow the outbox until chrome.storage hits its
    // quota and every write starts failing.
    await enqueue(...Array.from({ length: 2_010 }, (_, index) => event(index)));

    assert.equal(await queueSize(), 2_000);
    // The 10 oldest are gone; the newest survived.
    assert.equal(outbox()?.events[0]?.url, 'https://example.com/10');
    assert.equal(outbox()?.events.at(-1)?.url, 'https://example.com/2009');
  });
});

describe('flush', () => {
  beforeEach(async () => {
    resetFakeChrome();
    await configure();
  });

  it('does nothing when the queue is empty', async () => {
    const { calls, restore } = stubFetch(() => jsonResponse({ accepted: 0, duplicates: 0 }));
    try {
      assert.deepEqual(await flush(), { sent: 0, remaining: 0, error: null });
      assert.equal(calls.length, 0);
    } finally {
      restore();
    }
  });

  it('refuses to send when the server is not configured', async () => {
    await chrome.storage.local.set({ settings: { serverUrl: '', agentKey: '' } });
    await enqueue(event(1));

    const outcome = await flush();
    assert.equal(outcome.sent, 0);
    assert.equal(outcome.remaining, 1);
    assert.match(outcome.error ?? '', /agent key/i);
  });

  it('sends the queue and empties it on success', async () => {
    await enqueue(event(1), event(2));

    const { calls, restore } = stubFetch(() => jsonResponse({ accepted: 2, duplicates: 0 }));
    try {
      assert.deepEqual(await flush(), { sent: 2, remaining: 0, error: null });
      assert.equal(await queueSize(), 0);
      assert.equal(calls.length, 1);
      assert.match(calls[0]!.url, /\/v1\/events$/);
    } finally {
      restore();
    }
  });

  it('splits a large queue into batches of 200', async () => {
    await enqueue(...Array.from({ length: 450 }, (_, index) => event(index)));

    const { calls, restore } = stubFetch(() => jsonResponse({ accepted: 0, duplicates: 0 }));
    try {
      const outcome = await flush();
      assert.equal(outcome.sent, 450);
      assert.deepEqual(
        calls.map((call) => (call.body as { events: unknown[] }).events.length),
        [200, 200, 50],
      );
    } finally {
      restore();
    }
  });

  it('keeps the events and backs off after a 5xx', async () => {
    await enqueue(event(1));

    const { restore } = stubFetch(() => jsonResponse({ error: { message: 'boom' } }, 503));
    try {
      const outcome = await flush();
      assert.equal(outcome.sent, 0);
      assert.equal(outcome.remaining, 1);
      assert.match(outcome.error ?? '', /503/);

      // Nothing lost, and a retry window recorded.
      assert.equal(await queueSize(), 1);
      assert.equal(outbox()?.failures, 1);
      assert.ok((outbox()?.retryAfter ?? 0) > Date.now());
    } finally {
      restore();
    }
  });

  it('honours the backoff window on the next attempt', async () => {
    await enqueue(event(1));
    await chrome.storage.local.set({
      [OUTBOX_KEY]: { events: [event(1)], failures: 1, retryAfter: Date.now() + 60_000 },
    });

    const { calls, restore } = stubFetch(() => jsonResponse({ accepted: 1, duplicates: 0 }));
    try {
      const outcome = await flush();
      assert.equal(calls.length, 0, 'must not hit the server while backing off');
      assert.match(outcome.error ?? '', /backing off/i);
    } finally {
      restore();
    }
  });

  it('drops a batch the server will never accept', async () => {
    // A 400 means the payload is wrong; re-sending it unchanged would block the
    // queue behind it forever.
    await enqueue(event(1));

    const { restore } = stubFetch(() => jsonResponse({ error: { message: 'validation failed' } }, 400));
    try {
      const outcome = await flush();
      assert.equal(outcome.remaining, 0);
      assert.equal(await queueSize(), 0);
    } finally {
      restore();
    }
  });

  it('treats a network error as retryable', async () => {
    await enqueue(event(1));

    const { restore } = stubFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    try {
      const outcome = await flush();
      assert.equal(await queueSize(), 1);
      assert.match(outcome.error ?? '', /fetch/i);
    } finally {
      restore();
    }
  });

  it('keeps unsent events when a later batch fails', async () => {
    await enqueue(...Array.from({ length: 300 }, (_, index) => event(index)));

    let call = 0;
    const { restore } = stubFetch(() => {
      call += 1;
      return call === 1 ? jsonResponse({ accepted: 200, duplicates: 0 }) : jsonResponse({}, 500);
    });

    try {
      const outcome = await flush();
      assert.equal(outcome.sent, 200);
      assert.equal(outcome.remaining, 100);
      // The acknowledged 200 are gone; the rest are still queued.
      assert.equal(await queueSize(), 100);
      assert.equal(outbox()?.events[0]?.url, 'https://example.com/200');
    } finally {
      restore();
    }
  });

  it('sends the agent key as a header', async () => {
    await enqueue(event(1));

    const seen: Array<Record<string, string>> = [];
    const fetchMock = mock.method(globalThis, 'fetch', async (_input: unknown, init?: RequestInit) => {
      seen.push((init?.headers ?? {}) as Record<string, string>);
      return jsonResponse({ accepted: 1, duplicates: 0 });
    });

    try {
      await flush();
      assert.equal(seen[0]?.['x-agent-key'], 'test-key');
    } finally {
      fetchMock.mock.restore();
    }
  });
});

describe('clearQueue', () => {
  beforeEach(resetFakeChrome);

  it('empties the outbox and resets the backoff', async () => {
    await enqueue(event(1));
    await clearQueue();

    assert.equal(await queueSize(), 0);
    assert.equal(outbox()?.failures, 0);
    assert.equal(outbox()?.retryAfter, 0);
  });
});
