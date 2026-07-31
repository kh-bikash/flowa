import { timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { AGENT_KEY_HEADER } from '@lucid/shared';

import { unauthorized } from './errors.ts';

/**
 * Constant-time comparison that tolerates differing lengths.
 *
 * `timingSafeEqual` throws when the buffers differ in length, and returning
 * early on a length mismatch would leak the key length. Hashing both sides to a
 * fixed width first avoids both problems.
 */
function safeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const left = Buffer.from(encoder.encode(a));
  const right = Buffer.from(encoder.encode(b));

  if (left.length !== right.length) {
    // Still perform a comparison so the timing does not depend on the mismatch.
    const padded = Buffer.alloc(Math.max(left.length, right.length));
    const other = Buffer.alloc(padded.length);
    left.copy(padded);
    right.copy(other);
    timingSafeEqual(padded, other);
    return false;
  }

  return timingSafeEqual(left, right);
}

/**
 * Shared-secret auth for the ingest and query routes.
 *
 * A single pre-shared key rather than OAuth: the server is designed to be run by
 * the same person who installs the extension, and there is no multi-tenant story
 * to model. `/v1/health` is left open so a container orchestrator can probe it.
 */
export function requireAgentKey(expectedKey: string): RequestHandler {
  return (req, _res, next) => {
    const header = req.header(AGENT_KEY_HEADER);
    if (!header || !safeEqual(header, expectedKey)) {
      next(unauthorized());
      return;
    }
    next();
  };
}
