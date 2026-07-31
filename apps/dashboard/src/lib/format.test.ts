import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { formatCount, formatDuration, localDayKey, share } from './format.ts';

describe('formatDuration', () => {
  it('uses seconds under a minute', () => {
    assert.equal(formatDuration(48_000), '48s');
  });

  it('uses whole minutes under an hour', () => {
    assert.equal(formatDuration(15 * 60_000), '15m');
    assert.equal(formatDuration(59 * 60_000 + 20_000), '59m');
  });

  it('drops the minutes component when it is zero', () => {
    assert.equal(formatDuration(2 * 3_600_000), '2h');
  });

  it('shows hours and minutes together', () => {
    assert.equal(formatDuration(2 * 3_600_000 + 15 * 60_000), '2h 15m');
  });

  it('renders an em dash for missing or nonsense input', () => {
    assert.equal(formatDuration(null), '—');
    assert.equal(formatDuration(0), '—');
    assert.equal(formatDuration(Number.NaN), '—');
  });
});

describe('formatCount', () => {
  it('leaves values under 1000 alone', () => {
    assert.equal(formatCount(0), '0');
    assert.equal(formatCount(999), '999');
  });

  it('compacts thousands to one decimal, dropping a trailing zero', () => {
    assert.equal(formatCount(12_900), '12.9K');
    assert.equal(formatCount(2_000), '2K');
  });

  it('drops the decimal past 100K, where it is noise', () => {
    assert.equal(formatCount(432_100), '432K');
  });

  it('compacts millions', () => {
    assert.equal(formatCount(4_200_000), '4.2M');
  });
});

describe('localDayKey', () => {
  it('groups two times on the same local day together', () => {
    const morning = new Date(2026, 6, 15, 9, 0).toISOString();
    const evening = new Date(2026, 6, 15, 22, 30).toISOString();
    assert.equal(localDayKey(morning), localDayKey(evening));
  });

  it('separates adjacent local days', () => {
    const before = new Date(2026, 6, 15, 23, 0).toISOString();
    const after = new Date(2026, 6, 16, 1, 0).toISOString();
    assert.notEqual(localDayKey(before), localDayKey(after));
  });

  it('zero-pads so keys sort lexicographically', () => {
    assert.equal(localDayKey(new Date(2026, 0, 5, 12, 0).toISOString()), '2026-01-05');
  });
});

describe('share', () => {
  it('returns a percentage of the maximum', () => {
    assert.equal(share(25, 100), 25);
    assert.equal(share(1, 4), 25);
  });

  it('clamps to 0–100', () => {
    assert.equal(share(150, 100), 100);
    assert.equal(share(-5, 100), 0);
  });

  it('returns 0 rather than dividing by zero on an empty dataset', () => {
    assert.equal(share(5, 0), 0);
  });
});
