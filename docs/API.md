# REST API Specification

Lucid exposes a clean HTTP REST API for ingestion (from the Chrome extension) and retrieval (for the React dashboard).

## Base Configuration

* **Default URL**: `http://localhost:8791`
* **Authentication**: All endpoints (except `/v1/health`) require the authorization header:
  `x-agent-key: <your-configured-key>`

---

## Error Response Format

API errors are served as structured JSON payloads with matching HTTP status codes (400, 401, 404, 500):

```json
{
  "error": {
    "code": "BAD_REQUEST",
    "message": "Validation failed",
    "details": [
      "events.0.url: Invalid url"
    ]
  }
}
```

---

## Endpoint Index

### 1. Health Status
* **Endpoint**: `GET /v1/health`
* **Authentication**: None required
* **Description**: Returns database connection health, active AI provider, and server configuration.
* **Success Response (200 OK)**:
```json
{
  "status": "ok",
  "version": "0.1.0",
  "database": "up",
  "vision": {
    "provider": "claude",
    "model": "claude-3-5-sonnet-20241022"
  },
  "retentionDays": 30,
  "storesRawScreenshots": false
}
```

---

### 2. Batch Event Ingestion
* **Endpoint**: `POST /v1/events`
* **Authentication**: Required (`x-agent-key`)
* **Description**: Receives a batch of browser tracking events (navigation, idle periods, tab changes). Highly idempotent: duplicate event IDs are skipped.
* **Request Body**:
```json
{
  "deviceId": "c8d8b4e7-8bfa-4c48-8dfb-f45cb2142d76",
  "agentVersion": "0.1.0",
  "events": [
    {
      "id": "e30cf2a4-2396-419b-bcfa-14f7626ef91a",
      "type": "navigation",
      "occurredAt": "2026-08-01T03:00:00.000Z",
      "url": "https://github.com/kh-bikash/flowa",
      "title": "GitHub repository",
      "durationMs": 150000
    }
  ]
}
```
* **Success Response (200 OK)**:
```json
{
  "accepted": 1,
  "duplicates": 0
}
```

---

### 3. Screen Observation Ingestion
* **Endpoint**: `POST /v1/observations`
* **Authentication**: Required (`x-agent-key`)
* **Description**: Receives a screenshot base64 payload to run AI-driven context extraction.
* **Request Body**:
```json
{
  "deviceId": "c8d8b4e7-8bfa-4c48-8dfb-f45cb2142d76",
  "agentVersion": "0.1.0",
  "eventId": "14f7626e-bcfa-419b-e30c-f2a42396e91a",
  "occurredAt": "2026-08-01T03:01:00.000Z",
  "url": "https://github.com/kh-bikash/flowa",
  "title": "GitHub repository",
  "tabId": 12,
  "screenshot": "data:image/jpeg;base64,/9j/4AAQSkZJR..."
}
```
* **Success Response (200 OK)**:
```json
{
  "eventId": "14f7626e-bcfa-419b-e30c-f2a42396e91a",
  "analysis": {
    "summary": "The user is browsing a pull request diff on GitHub.",
    "activity": "Code review",
    "category": "code_review",
    "appOrSite": "GitHub",
    "topics": ["pull request", "git history"],
    "focusLevel": "focused",
    "containsSensitiveContent": false,
    "sensitiveReason": null,
    "confidence": 0.95,
    "source": "claude",
    "model": "claude-3-5-sonnet-20241022",
    "redacted": false
  },
  "skipReason": null,
  "latencyMs": 1420
}
```

---

### 4. Fetch Timeline
* **Endpoint**: `GET /v1/timeline`
* **Authentication**: Required (`x-agent-key`)
* **Description**: Queries tracked browser focus periods and screenshot analyses. Supports full-text search, pagination, category filtering, and timeline cursors.
* **Query Parameters**:
  * `q` (string): Text search terms (searches hosts, titles, activities, summaries, and topics).
  * `category` (string): Filters by category (e.g., `coding`, `social_media`, `research`).
  * `deviceId` (UUID): Filter by specific device.
  * `limit` (number, default: 50, max: 200): Page limit.
  * `cursor` (string): Keyset cursor for next page.
* **Success Response (200 OK)**:
```json
{
  "items": [
    {
      "eventId": "e30cf2a4-2396-419b-bcfa-14f7626ef91a",
      "deviceId": "c8d8b4e7-8bfa-4c48-8dfb-f45cb2142d76",
      "type": "navigation",
      "occurredAt": "2026-08-01T03:00:00.000Z",
      "url": "https://github.com/kh-bikash/flowa",
      "host": "github.com",
      "title": "GitHub repository",
      "durationMs": 150000,
      "analysis": {
        "summary": "The user is browsing a pull request diff on GitHub.",
        "category": "code_review",
        "appOrSite": "GitHub",
        "topics": ["pull request", "git history"],
        "focusLevel": "focused"
      },
      "skipReason": null,
      "hasScreenshot": true
    }
  ],
  "nextCursor": "MjAyNi0wOC0wMVQwMzowMDowMC4wMDBaXGUzMGNmMmE0LTIzOTYtNDE5Yi1iY2ZhLTE0Zjc2MjZlZjkxYQ=="
}
```

---

### 5. Activity Statistics
* **Endpoint**: `GET /v1/stats`
* **Authentication**: Required (`x-agent-key`)
* **Description**: Aggregates metrics for the dashboard's analytics boards (total active time, categories, top domains).
* **Query Parameters**:
  * `from` (ISO datetime): Start range boundary.
  * `to` (ISO datetime): End range boundary.
  * `deviceId` (UUID): Optional filter.
* **Success Response (200 OK)**:
```json
{
  "range": {
    "from": "2026-08-01T00:00:00.000Z",
    "to": "2026-08-01T23:59:59.999Z"
  },
  "totals": {
    "events": 42,
    "observations": 12,
    "analysedByAi": 11,
    "skipped": 1,
    "activeMs": 3600000
  },
  "byCategory": [
    {
      "category": "coding",
      "observations": 8,
      "activeMs": 2400000
    }
  ],
  "topHosts": [
    {
      "host": "github.com",
      "events": 20,
      "activeMs": 1800000
    }
  ]
}
```

---

### 6. Delete Data
* **Endpoint**: `DELETE /v1/data`
* **Authentication**: Required (`x-agent-key`)
* **Description**: Permanently clears logs. Can be scoped to a device or a cut-off time.
* **Request Body**:
```json
{
  "confirm": "DELETE",
  "deviceId": "c8d8b4e7-8bfa-4c48-8dfb-f45cb2142d76",
  "before": "2026-07-01T00:00:00.000Z"
}
```
* **Success Response (200 OK)**:
```json
{
  "deletedEvents": 142
}
```

---

### 7. Fetch Screenshot
* **Endpoint**: `GET /v1/observations/:eventId/screenshot`
* **Authentication**: Required (`x-agent-key`)
* **Description**: Returns the raw screenshot image file.
* **Headers returned**: `Content-Type: image/jpeg`
* **Success Response (200 OK)**: Raw binary JPEG stream.
