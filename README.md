# Lucid — Consent-First Visual AI Agent

Lucid is a privacy-conscious, single-user Visual AI agent for Google Chrome. It periodically captures screenshots of your browsing activity, sends them to Claude to generate high-quality text summaries and category tags, and stores them in a local PostgreSQL database. You can search, filter, and inspect your history through a beautiful local React dashboard.

## Key Features

1. **Opt-in & Badge Visible**: Disabled by default. Displays a clear `REC` badge in Chrome when active.
2. **Local Processing**: Downscales images locally (to 1280px JPEGs) and discards them if offline.
3. **Visual Deduplication**: Uses a 64-bit average hash + Hamming distance comparison to avoid re-analyzing static screens.
4. **Secret Scrubbing**: Strips JWTs, access tokens, email addresses, and credit card patterns before storage.
5. **No Content Scripts**: Tracks using browser APIs rather than injecting code into your pages.
6. **Detailed Timelines & Stats**: Full-text search and rich activity analytics (active hours, category charts, top sites).

---

## Detailed Documentation

* **[Architecture & Design](docs/ARCHITECTURE.md)**: Monorepo layout, system design, data flows, and state machines.
* **[Privacy & Security Guide](docs/PRIVACY.md)**: Security boundaries, sandboxing, blocklists, and sanitization rules.
* **[REST API Specifications](docs/API.md)**: Payload contracts, query schemas, and health endpoints.

---

## Workspace Layout

```
├── apps
│   ├── dashboard      # React dashboard UI (Vite + vanilla CSS)
│   ├── extension      # Manifest V3 Chrome extension (service worker & settings popup)
│   └── server         # Express REST API (Postgres repository & Claude Vision interface)
├── packages
│   └── shared         # Shared Zod schemas, typescript contracts, and regex redact engines
```

---

## Local Setup & Quick Start

### 1. Prerequisites
Ensure you have the following installed:
* **Node.js**: `v20.0.0` or higher (we recommend `v22` / `v24`)
* **Docker / Docker Compose**: To run the PostgreSQL database
* **Anthropic API Key**: Required for Claude Vision analysis (can fall back to mock heuristics if unset)

### 2. Install & Build
From the monorepo root:
```bash
# Install dependencies
npm install

# Build all packages
npm run build
```

### 3. Database Migration & Seeding
Start the Postgres container and initialize the database:
```bash
# Start Postgres (listens on host port 5433 by default)
npm run db:up

# Run schema migrations
npm run db:migrate

# (Optional) Seed realistic 2-day demo timeline data
npm run db:seed
```

### 4. Running the Applications
Start the server and React dashboard in development mode:
```bash
# Start Express Server (port 8791)
npm run dev:server

# Start React Dashboard (port 5173)
npm run dev:dashboard
```

### 5. Install the Chrome Extension
1. Open Google Chrome and navigate to `chrome://extensions/`.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** (top-left button).
4. Select the directory `apps/extension/dist` in this project.
5. Click the extension icon in your toolbar, go to the options page, and enter your Server URL (`http://localhost:8791`) and Agent Key (`dev-local-agent-key`).
6. Click **Test connection & Save**, then toggle recording on in the popup!

---

## Verification & Testing

### Run Tests
Lucid features unit tests for shared utilities and integration test suites running against a real Docker PostgreSQL container:
```bash
# Run all test suites
npm test
```

### Typecheck Workspaces
Verify TypeScript compiles cleanly across all packages:
```bash
npm run typecheck
```
