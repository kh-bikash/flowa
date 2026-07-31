import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { cutoffFor } from './retention.ts';

describe('cutoffFor', () => {
  it('subtracts whole days from the reference time', () => {
    const now = new Date('2026-08-01T12:00:00.000Z');
    assert.equal(cutoffFor(30, now), '2026-07-02T12:00:00.000Z');
    assert.equal(cutoffFor(1, now), '2026-07-31T12:00:00.000Z');
  });

  it('handles a month boundary', () => {
    assert.equal(cutoffFor(1, new Date('2026-03-01T00:00:00.000Z')), '2026-02-28T00:00:00.000Z');
  });
});
