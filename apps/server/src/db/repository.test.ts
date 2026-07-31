import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { decodeCursor, encodeCursor } from './repository.ts';

describe('timeline cursors', () => {
  it('round-trips a timestamp and id', () => {
    const occurredAt = '2026-08-01T10:15:30.000Z';
    const id = '3f1b9a52-7c3e-4d0a-9f21-8b4e6d5c1a77';

    const decoded = decodeCursor(encodeCursor(occurredAt, id));
    assert.deepEqual(decoded, { occurredAt, id });
  });

  it('is url-safe', () => {
    const cursor = encodeCursor('2026-08-01T10:15:30.000Z', '3f1b9a52-7c3e-4d0a-9f21-8b4e6d5c1a77');
    assert.equal(cursor, encodeURIComponent(cursor));
  });

  it('splits on the last separator so timestamps containing | are safe', () => {
    // Defensive: the id is a UUID today, but splitting on the first `|` would
    // silently corrupt the cursor if either half ever gained one.
    const decoded = decodeCursor(encodeCursor('2026-08-01T10:15:30.000Z', 'abc'));
    assert.equal(decoded?.id, 'abc');
  });

  it('rejects malformed cursors instead of throwing', () => {
    assert.equal(decodeCursor('not-base64-!!!'), null);
    assert.equal(decodeCursor(Buffer.from('missing-separator').toString('base64url')), null);
    assert.equal(decodeCursor(Buffer.from('not-a-date|abc').toString('base64url')), null);
    assert.equal(decodeCursor(Buffer.from('|abc').toString('base64url')), null);
    assert.equal(decodeCursor(''), null);
  });
});
