/**
 * Runtime constants with no zod dependency.
 *
 * Split into their own module — and exposed as `@lucid/shared/constants` — so the
 * browser extension can import them without dragging zod into its bundle. The
 * extension validates nothing at runtime (the server does that), so paying ~100KB
 * for a schema library in a service worker would be waste.
 */

/** Header the extension authenticates with. */
export const AGENT_KEY_HEADER = 'x-agent-key';

/** Maximum events accepted by POST /v1/events in one call. */
export const MAX_EVENTS_PER_BATCH = 200;
