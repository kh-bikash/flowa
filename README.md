# Lucid — a consent-first Visual AI agent for Chrome

Lucid is a Chrome (Manifest V3) extension plus a Node/TypeScript backend. Once
the user turns it on, it observes **their own** browsing, periodically asks
Claude to describe what is on screen, and writes a searchable activity timeline
to a database. A React dashboard reads that timeline back.

Work in progress — see `docs/` for architecture and privacy design.
