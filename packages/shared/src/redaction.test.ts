import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { hostMatchesPattern, isBlockedHost, redactSecrets, REDACTED, sanitizeUrl, truncate } from './redaction.ts';

describe('sanitizeUrl', () => {
  it('keeps a plain URL intact', () => {
    const result = sanitizeUrl('https://github.com/kh-bikash/flowa/pull/12');
    assert.equal(result.url, 'https://github.com/kh-bikash/flowa/pull/12');
    assert.equal(result.host, 'github.com');
    assert.equal(result.path, '/kh-bikash/flowa/pull/12');
    assert.equal(result.redacted, false);
  });

  it('masks sensitive query values but keeps the keys', () => {
    const result = sanitizeUrl('https://app.example.com/cb?code=abc123&state=xyz&page=2');
    assert.equal(result.redacted, true);
    assert.match(result.url, /code=%5Bredacted%5D/);
    assert.match(result.url, /state=%5Bredacted%5D/);
    assert.match(result.url, /page=2/);
  });

  it('masks keys matched by fragment, not just exact name', () => {
    const result = sanitizeUrl('https://api.example.com/v1?x_api_token=deadbeef');
    assert.equal(result.redacted, true);
    assert.doesNotMatch(result.url, /deadbeef/);
  });

  it('drops the fragment and any userinfo', () => {
    const result = sanitizeUrl('https://user:hunter2@example.com/a#section-3');
    assert.equal(result.redacted, true);
    assert.doesNotMatch(result.url, /hunter2/);
    assert.doesNotMatch(result.url, /section-3/);
  });

  it('collapses non-http schemes to the scheme only', () => {
    for (const raw of ['chrome://settings/passwords', 'file:///C:/Users/me/secrets.txt']) {
      const result = sanitizeUrl(raw);
      assert.equal(result.host, '');
      assert.equal(result.path, '');
      assert.equal(result.redacted, true);
      assert.doesNotMatch(result.url, /passwords|secrets/);
    }
  });

  it('returns a placeholder for unparseable input', () => {
    const result = sanitizeUrl('not a url at all');
    assert.equal(result.url, REDACTED);
    assert.equal(result.redacted, true);
  });
});

describe('hostMatchesPattern', () => {
  it('matches a wildcard subdomain and the bare domain', () => {
    assert.equal(hostMatchesPattern('my.1password.com', '*.1password.com'), true);
    assert.equal(hostMatchesPattern('1password.com', '*.1password.com'), true);
    assert.equal(hostMatchesPattern('evil-1password.com', '*.1password.com'), false);
  });

  it('matches a trailing wildcard', () => {
    assert.equal(hostMatchesPattern('vault.corp.internal', 'vault.*'), true);
    assert.equal(hostMatchesPattern('myvault.corp.internal', 'vault.*'), false);
  });

  it('is case-insensitive and exact by default', () => {
    assert.equal(hostMatchesPattern('Accounts.Google.COM', 'accounts.google.com'), true);
    assert.equal(hostMatchesPattern('mail.google.com', 'accounts.google.com'), false);
  });
});

describe('isBlockedHost', () => {
  it('blocks the built-in identity providers', () => {
    assert.equal(isBlockedHost('accounts.google.com'), true);
    assert.equal(isBlockedHost('news.ycombinator.com'), false);
  });

  it('honours user-supplied patterns on top of the built-ins', () => {
    assert.equal(isBlockedHost('intranet.acme.test', ['*.acme.test']), true);
  });
});

describe('redactSecrets', () => {
  it('masks a JWT', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r';
    const { text, matched } = redactSecrets(`token: ${jwt}`);
    assert.doesNotMatch(text, /eyJhbGci/);
    assert.ok(matched.includes('jwt'));
  });

  it('masks provider API keys', () => {
    const { text } = redactSecrets('sk-ant-api03-AAAAAAAAAAAAAAAAAAAA and ghp_AAAAAAAAAAAAAAAAAAAA');
    assert.doesNotMatch(text, /sk-ant/);
    assert.doesNotMatch(text, /ghp_/);
  });

  it('masks email addresses', () => {
    const { text, matched } = redactSecrets('Invoice for jane.doe@example.co.uk');
    assert.doesNotMatch(text, /jane\.doe/);
    assert.ok(matched.includes('email'));
  });

  it('masks a card-shaped number but leaves short digit runs alone', () => {
    const card = redactSecrets('4111 1111 1111 1111');
    assert.equal(card.text, REDACTED);

    const years = redactSecrets('Roadmap 2024 2025 2026');
    assert.equal(years.text, 'Roadmap 2024 2025 2026');
  });

  it('leaves ordinary prose untouched', () => {
    const input = 'Reviewing the checkout refactor in apps/server';
    assert.equal(redactSecrets(input).text, input);
    assert.deepEqual(redactSecrets(input).matched, []);
  });
});

describe('truncate', () => {
  it('leaves short strings alone', () => {
    assert.equal(truncate('hello', 10), 'hello');
  });

  it('appends an ellipsis when clamping', () => {
    assert.equal(truncate('abcdefghij', 5), 'abcd…');
  });
});
