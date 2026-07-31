# System Architecture

Lucid is a consent-first, single-user Visual AI agent that logs and indexes your browser activities using a Chrome extension, a local server, and a React-based search dashboard.

## System Overview & Monorepo Layout

The project is structured as an npm workspaces monorepo:

```
├── apps
│   ├── dashboard      # React dashboard (timeline, analytics, search)
│   ├── extension      # Manifest V3 Chrome extension (service worker, popup, options)
│   └── server         # Express backend (Postgres database, Claude Vision Analyzer)
├── packages
│   └── shared         # Shared Zod schemas, types, constants, and redaction logic
└── docs               # Design, privacy, and API specifications
```

---

## Data Flow Diagram

```mermaid
graph TD
    %% Extension components
    subgraph Browser [Chrome Extension]
        SW[Service Worker]
        Popup[Popup UI]
        Options[Options UI]
        Storage[(chrome.storage)]
    end

    %% Backend components
    subgraph Backend [Local Server]
        API[Express REST API]
        Analyzer[Claude Vision Analyzer]
        PG[(Postgres Database)]
    end

    %% Client Dashboard
    subgraph Client [Dashboard UI]
        Dashboard[React App]
    end

    %% Interconnections
    SW -- 1. Capture Screen --> SW
    SW -- 2. Queue Events --> Storage
    SW -- 3. Upload Events (x-agent-key) --> API
    API -- 4. Store Raw Events --> PG
    
    %% AI Pipeline
    API -- 5. Analyze Screenshot --> Analyzer
    Analyzer -- 6. Claude API (Image + Prompt) --> Anthropic[Anthropic API]
    Anthropic -- 7. JSON Analysis --> Analyzer
    Analyzer -- 8. Redact Secrets --> Analyzer
    API -- 9. Persist Observations --> PG

    %% Dashboard interaction
    Dashboard -- 10. Query Timeline & Stats --> API
    API -- 11. Read Data --> PG
    Dashboard -- 12. Fetch Screenshot Blob --> API
```

---

## Component Deep Dive

### 1. Shared Contracts (`packages/shared`)
Rather than maintaining separate contract classes or TypeScript models across the frontend and backend, all data serialization and validation logic is housed centrally:
* **`src/events.ts`**: Defines the shapes of tracked events (tab changes, idle changes, navigation). Events are tagged with a client-generated UUID for backend idempotency.
* **`src/analysis.ts`**: Contains the JSON Schema and Zod schema for structured output from Claude. Using a hand-written JSON Schema ensures compatibility with Anthropic's strict JSON output restrictions.
* **`src/api.ts`**: Holds request/response Zod schemas for all REST API endpoints.
* **`src/redaction.ts`**: Shared utility for scrubbing credentials, access tokens, credit card shapes, and emails before saving or displaying data.

### 2. Chrome Extension (`apps/extension`)
The extension executes entirely in the background service worker using Manifest V3 APIs. It contains:
* **Background Tracker (`src/background/tracker.ts`)**: Watches window focus, active tab updates, URL navigations, and system idle status (`chrome.idle`). It groups visits into "focus periods" and measures their exact dwell time.
* **Capture Loop (`src/background/capture.ts`)**: Scheduled via `chrome.alarms` (default: every 2 minutes). It captures the screen of the active window using `chrome.tabs.captureVisibleTab`.
* **Screenshot Hashing**: Computes a 64-bit average hash of each screenshot. By comparing consecutive screenshots with a Hamming distance check, it detects duplicate states (e.g., if you leave a tab open and walk away) and skips redundant uploads.
* **Offline Outbox (`src/background/queue.ts`)**: Batches and stores events in `chrome.storage.local`. If the server is offline or unreachable, events queue up and are retried with exponential backoff. The queue is capped at 2,000 items to prevent storage exhaustion.
* **Popup & Options UIs**: Build using vanilla TypeScript to keep load times instantaneous and bundle sizes minimal. The options page enforces user configuration of the server endpoint and authorization keys before recording can be toggled on.

### 3. Backend Server (`apps/server`)
An Express server written in TypeScript that interfaces with a Postgres database:
* **API Routing**: Exposes endpoints for uploading events/screenshots, querying the timeline, fetching stats, and performing bulk deletion.
* **DB Repository (`src/db/repository.ts`)**: Operates migrations and executes queries. Leverages a GIN index on a Postgres `tsvector` generated column to offer high-performance full-text search over page titles, summaries, activities, and topics.
* **Claude Vision Analyzer (`src/vision/claude.ts`)**: Communicates with the Anthropic SDK. It inputs the downscaled, JPEG-compressed screenshot alongside a detailed formatting prompt. It leverages Claude 3.5's structured output format to enforce returning a clean JSON block matching the shared schema.
* **Fallback Seam**: Includes a heuristic analyzer seam for local testing without Anthropic API keys. It also supports safety classification refusal fallbacks, logging skips when the model declines to classify a screen due to detected sensitive contents.
* **Retention Daemon (`src/retention.ts`)**: Periodically purges records older than the user's defined retention window (default: 30 days) to keep database sizes minimal.

### 4. React Dashboard (`apps/dashboard`)
A React dashboard built using Vite and vanilla CSS.
* **Timeline Search**: Offers full-text search with highlighting, category filters, and cursor-based infinite scrolling.
* **Analytics**: Renders aggregated statistics including daily active durations, category breakdowns, and top-visited hosts.
* **Security Model**: Raw screenshots are not served via static links (which could expose sensitive visual data). Instead, the dashboard requests them using `fetch` with the `x-agent-key` header and renders them via temporary `URL.createObjectURL(blob)` handles, which are revoked as soon as the component unmounts.
