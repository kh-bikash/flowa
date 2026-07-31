# Privacy & Security Design

Lucid is built from the ground up to respect user privacy. The agent runs locally, limits data collection, and strips sensitive credentials before anything is written to disk.

---

## 1. Consent & Visibility

* **Opt-in Recording**: Recording is disabled by default. The extension will not track events or capture screenshots until the user explicitly toggles the recording switch in the popup.
* **Badge Visibility**: When recording is active, the extension badge displays a prominent red `REC` text. Chrome's extension framework guarantees that extensions cannot run background screen captures without displaying their badge, preventing invisible snooping.
* **No Content Scripts**: Lucid does not inject content scripts into web pages. It cannot intercept keystrokes, read forms, scrape inputs, or observe password fields. It only tracks higher-level tab metadata (URLs, titles) and takes periodic screenshots using official Chrome APIs.

---

## 2. Screenshot Processing & Storage Boundaries

* **No Disk Persistance on Client**: Screenshots are captured as ephemeral in-memory Blobs. They exist only long enough to be downscaled (to 1280px width) and sent to the server. If an upload fails, the screenshot is immediately discarded. It is **never** saved to Chrome's local storage.
* **Visual Deduplication**: The extension generates a 64-bit average hash of every captured frame. If you leave a tab open while away, the Hamming distance between consecutive frames remains low (<= 4). The extension detects this and skips uploading duplicate screenshots, reducing API costs and server overhead.
* **No Raw Image Storage by Default**: The server configuration variable `STORE_RAW_SCREENSHOTS` defaults to `false`. When disabled, the server discards the screenshot immediately after receiving Claude's text description. Only the text metadata, summaries, and categories are saved.
* **Refusal Flags**: If you happen to capture a page with sensitive elements, Claude's safety filters can refuse the classification request. The server logs the refusal reason (e.g., `refused_by_model`) and drops the screenshot entirely, even if `STORE_RAW_SCREENSHOTS` is set to `true`.

---

## 3. Client & Server-Side Redaction

Lucid runs dual-pass sanitization (on the client extension before upload, and on the server before writing to Postgres) to ensure credentials never hit the database:

### URL Sanitization
All logged URLs are processed to remove:
* Basic authentication credentials (`https://user:password@domain.com` -> `https://domain.com`)
* Query string parameters containing potential secrets, tokens, or JWTs.
* Hash fragments containing single-page application router state secrets.
* Non-HTTP schemes (e.g., `chrome://`, `file://`) are collapsed entirely to their scheme identifier (e.g., `chrome://settings` -> `chrome://`).

### Secret Scrubbing
Free-text fields (including Claude's returned summaries) are scanned against a regex-based redaction engine to replace:
* **JSON Web Tokens (JWT)**
* **Cloud/API Provider Keys** (e.g., Anthropic keys, AWS secrets, Stripe tokens)
* **Email Addresses**
* **Credit Card Numbers** (12-19 digit card-shaped runs, while preserving short numbers and year ranges like "Roadmap 2024-2026")

---

## 4. Blocklist Configurations

Lucid provides two layers of host exclusions:
1. **Built-in Blocklist**: Hardcoded to block authentication endpoints, account settings, and credential portals:
   * Identity providers (`accounts.google.com`, `auth.auth0.com`, `login.microsoftonline.com`, `github.com/login`, etc.)
   * Local dashboard views to prevent recursive feedback loops.
2. **User-defined Blocklist**: Configurable via the options page. Supports wildcard domains (e.g., `*.corp.internal` or `secret-project.*`), letting users exclude specific internal toolings or personal domains from ever being captured.

---

## 5. Data Retention & Pruning

To keep the local database footprint compact, the server features a background retention worker:
* Runs automatically on startup and at regular daily intervals.
* Reads the `RETENTION_DAYS` configuration variable (defaults to 30 days).
* Deletes all events and observations older than the threshold, cascading through the database to release Postgres disk space.
