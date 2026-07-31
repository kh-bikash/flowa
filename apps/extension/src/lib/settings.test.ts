import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { DEFAULT_SETTINGS, isActive, isConfigured, type Settings } from './settings.ts';

const configured: Settings = {
  ...DEFAULT_SETTINGS,
  serverUrl: 'http://localhost:8787',
  agentKey: 'dev-local-agent-key',
};

describe('DEFAULT_SETTINGS', () => {
  it('does not record until the user opts in', () => {
    // The whole consent model rests on this default. Pin it.
    assert.equal(DEFAULT_SETTINGS.recording, false);
  });

  it('ships with no agent key, so it cannot talk to a server out of the box', () => {
    assert.equal(DEFAULT_SETTINGS.agentKey, '');
    assert.equal(isConfigured(DEFAULT_SETTINGS), false);
  });
});

describe('isActive', () => {
  const now = Date.parse('2026-08-01T12:00:00.000Z');

  it('is false while recording is off, pause or not', () => {
    assert.equal(isActive({ ...configured, recording: false }, now), false);
    assert.equal(isActive({ ...configured, recording: false, pausedUntil: null }, now), false);
  });

  it('is true when recording with no pause', () => {
    assert.equal(isActive({ ...configured, recording: true, pausedUntil: null }, now), true);
  });

  it('is false while a pause is in the future', () => {
    assert.equal(isActive({ ...configured, recording: true, pausedUntil: now + 60_000 }, now), false);
  });

  it('resumes once the pause has elapsed', () => {
    assert.equal(isActive({ ...configured, recording: true, pausedUntil: now - 1 }, now), true);
  });
});

describe('isConfigured', () => {
  it('requires both a server URL and a key', () => {
    assert.equal(isConfigured(configured), true);
    assert.equal(isConfigured({ ...configured, agentKey: '' }), false);
    assert.equal(isConfigured({ ...configured, serverUrl: '' }), false);
  });

  it('treats whitespace as absent', () => {
    assert.equal(isConfigured({ ...configured, agentKey: '   ' }), false);
    assert.equal(isConfigured({ ...configured, serverUrl: '  ' }), false);
  });
});
