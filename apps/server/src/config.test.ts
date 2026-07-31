import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ConfigError, loadConfig } from './config.ts';

const base = {
  DATABASE_URL: 'postgresql://lucid:lucid@localhost:5433/lucid',
  AGENT_API_KEY: 'a-sufficiently-long-key',
};

describe('loadConfig', () => {
  it('applies documented defaults', () => {
    const config = loadConfig({ ...base } as NodeJS.ProcessEnv);

    assert.equal(config.port, 8787);
    assert.equal(config.nodeEnv, 'development');
    assert.equal(config.retentionDays, 30);
    assert.equal(config.vision.model, 'claude-opus-5');
    assert.equal(config.vision.effort, 'low');
  });

  it('defaults STORE_RAW_SCREENSHOTS to false', () => {
    // This default is a privacy decision, not a convenience one — pin it.
    assert.equal(loadConfig({ ...base } as NodeJS.ProcessEnv).storeRawScreenshots, false);
  });

  it('parses the booleanish spellings', () => {
    for (const value of ['true', '1', 'yes']) {
      const config = loadConfig({ ...base, STORE_RAW_SCREENSHOTS: value } as NodeJS.ProcessEnv);
      assert.equal(config.storeRawScreenshots, true, `expected ${value} to be truthy`);
    }
    for (const value of ['false', '0', 'no']) {
      const config = loadConfig({ ...base, STORE_RAW_SCREENSHOTS: value } as NodeJS.ProcessEnv);
      assert.equal(config.storeRawScreenshots, false, `expected ${value} to be falsy`);
    }
  });

  it('splits and trims CORS origins', () => {
    const config = loadConfig({
      ...base,
      CORS_ORIGINS: 'http://localhost:5173, https://dash.example.com ,',
    } as NodeJS.ProcessEnv);

    assert.deepEqual(config.corsOrigins, ['http://localhost:5173', 'https://dash.example.com']);
  });

  it('supplies a development agent key but never one in production', () => {
    const dev = loadConfig({ DATABASE_URL: base.DATABASE_URL } as NodeJS.ProcessEnv);
    assert.equal(dev.agentApiKey, 'dev-local-agent-key');

    assert.throws(
      () => loadConfig({ DATABASE_URL: base.DATABASE_URL, NODE_ENV: 'production' } as NodeJS.ProcessEnv),
      ConfigError,
    );
  });

  it('rejects a missing DATABASE_URL', () => {
    assert.throws(() => loadConfig({ AGENT_API_KEY: base.AGENT_API_KEY } as NodeJS.ProcessEnv), ConfigError);
  });

  it('rejects a too-short agent key', () => {
    assert.throws(() => loadConfig({ ...base, AGENT_API_KEY: 'short' } as NodeJS.ProcessEnv), ConfigError);
  });

  it('treats a whitespace-only Anthropic key as absent', () => {
    const config = loadConfig({ ...base, ANTHROPIC_API_KEY: '   ' } as NodeJS.ProcessEnv);
    assert.equal(config.vision.anthropicApiKey, undefined);
  });
});
