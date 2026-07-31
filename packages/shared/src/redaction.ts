/**
 * Redaction helpers, shared so the extension can scrub data *before* it leaves
 * the browser and the server can scrub again on the way into the database.
 *
 * Doing it in both places is intentional. The client-side pass is the one that
 * actually protects the user (the secret never travels); the server-side pass is
 * defence in depth for older extension builds and for anything hand-posted to
 * the API.
 */

/**
 * Query/fragment parameter names whose *values* are replaced with `[redacted]`.
 * Matched case-insensitively against the whole key, and also as a substring for
 * the obvious families (anything containing `token`, `secret`, `password`).
 */
export const SENSITIVE_QUERY_KEYS = new Set([
  'access_token',
  'apikey',
  'api_key',
  'auth',
  'authorization',
  'client_secret',
  'code',
  'email',
  'id_token',
  'jwt',
  'key',
  'otp',
  'passwd',
  'password',
  'phone',
  'pwd',
  'refresh_token',
  'secret',
  'session',
  'sessionid',
  'sid',
  'sig',
  'signature',
  'state',
  'token',
]);

const SENSITIVE_KEY_FRAGMENTS = ['token', 'secret', 'password', 'passwd', 'apikey', 'api_key'];

export const REDACTED = '[redacted]';

/** Hosts we never screenshot, regardless of user settings. */
export const ALWAYS_BLOCKED_HOST_PATTERNS: readonly string[] = [
  // Password managers and secret stores.
  '*.1password.com',
  '*.bitwarden.com',
  '*.lastpass.com',
  'vault.*',
  // Identity providers — these pages are, by construction, credentials on screen.
  'accounts.google.com',
  'login.microsoftonline.com',
  'login.live.com',
  'appleid.apple.com',
  'signin.aws.amazon.com',
  '*.okta.com',
  '*.auth0.com',
];

function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (SENSITIVE_QUERY_KEYS.has(lower)) return true;
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) => lower.includes(fragment));
}

/**
 * Glob match supporting a single leading or trailing `*`, which is all the
 * host patterns in this project need. `*.example.com` matches `a.example.com`
 * and `example.com` itself.
 */
export function hostMatchesPattern(host: string, pattern: string): boolean {
  const h = host.toLowerCase();
  const p = pattern.toLowerCase().trim();
  if (!p) return false;
  if (p === '*') return true;

  if (p.startsWith('*.')) {
    const bare = p.slice(2);
    return h === bare || h.endsWith(`.${bare}`);
  }
  if (p.endsWith('.*')) {
    const bare = p.slice(0, -2);
    return h === bare || h.startsWith(`${bare}.`);
  }
  return h === p;
}

export function isBlockedHost(host: string, extraPatterns: readonly string[] = []): boolean {
  const patterns = [...ALWAYS_BLOCKED_HOST_PATTERNS, ...extraPatterns];
  return patterns.some((pattern) => hostMatchesPattern(host, pattern));
}

export interface SanitizedUrl {
  /** URL with sensitive query values masked, fragment dropped, userinfo stripped. */
  url: string;
  origin: string;
  host: string;
  path: string;
  /** True when something was actually removed — surfaced in the UI for transparency. */
  redacted: boolean;
}

const MAX_URL_LENGTH = 2048;

/**
 * Strip credentials out of a URL while keeping enough of it to be useful in a
 * timeline. Non-HTTP(S) schemes and unparseable input collapse to a scheme-only
 * placeholder rather than being passed through.
 */
export function sanitizeUrl(raw: string): SanitizedUrl {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { url: REDACTED, origin: REDACTED, host: '', path: '', redacted: true };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    // chrome://, file://, data:, extension pages — record the scheme only.
    return {
      url: `${parsed.protocol}//`,
      origin: `${parsed.protocol}//`,
      host: '',
      path: '',
      redacted: true,
    };
  }

  let redacted = false;

  if (parsed.username || parsed.password) {
    parsed.username = '';
    parsed.password = '';
    redacted = true;
  }

  if (parsed.hash) {
    parsed.hash = '';
    redacted = true;
  }

  for (const key of [...parsed.searchParams.keys()]) {
    if (isSensitiveKey(key)) {
      parsed.searchParams.set(key, REDACTED);
      redacted = true;
    }
  }

  let url = parsed.toString();
  if (url.length > MAX_URL_LENGTH) {
    url = `${url.slice(0, MAX_URL_LENGTH)}…`;
    redacted = true;
  }

  return {
    url,
    origin: parsed.origin,
    host: parsed.hostname.toLowerCase(),
    path: parsed.pathname,
    redacted,
  };
}

/**
 * Ordered so that broader patterns run after the specific ones they'd otherwise
 * swallow (a JWT would match the base64 rule, a card number the long-digit rule).
 */
const TEXT_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g },
  { label: 'anthropic-key', pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g },
  { label: 'openai-key', pattern: /\bsk-[A-Za-z0-9]{32,}\b/g },
  { label: 'github-token', pattern: /\bgh[pousr]_[A-Za-z0-9]{16,}\b/g },
  { label: 'aws-key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { label: 'private-key', pattern: /-----BEGIN[A-Z ]*PRIVATE KEY-----[\s\S]*?-----END[A-Z ]*PRIVATE KEY-----/g },
  { label: 'email', pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { label: 'card', pattern: /\b(?:\d[ -]?){13,19}\b/g },
  { label: 'hex-token', pattern: /\b[0-9a-fA-F]{32,}\b/g },
];

export interface RedactionResult {
  text: string;
  /** Which pattern families fired, for display and for metrics. */
  matched: string[];
}

/**
 * Mask credential-shaped substrings in free text — page titles, and the AI's own
 * summary, which can quote what it saw on screen.
 */
export function redactSecrets(input: string): RedactionResult {
  const matched = new Set<string>();
  let text = input;

  for (const { label, pattern } of TEXT_PATTERNS) {
    text = text.replace(pattern, (match) => {
      // `card` is deliberately loose; require a plausible digit count so that
      // e.g. "2024 2025 2026" in a title survives.
      if (label === 'card') {
        const digits = match.replace(/\D/g, '');
        if (digits.length < 13 || digits.length > 19) return match;
      }
      matched.add(label);
      return REDACTED;
    });
  }

  return { text, matched: [...matched] };
}

/** Clamp a string for storage, appending an ellipsis when truncated. */
export function truncate(input: string, max: number): string {
  if (input.length <= max) return input;
  return `${input.slice(0, Math.max(0, max - 1))}…`;
}
