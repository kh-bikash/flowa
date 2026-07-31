-- Core schema for the Lucid activity store.
--
-- Three tables, deliberately split by sensitivity:
--   activity_events  cheap metadata, always written
--   screen_analyses  the AI's reading of a screenshot
--   screenshots      raw pixels, only written when STORE_RAW_SCREENSHOTS=true
--
-- The split means "stop keeping pixels" is a config flag rather than a migration,
-- and a retention sweep can drop screenshots earlier than summaries.

CREATE TABLE devices (
    id              UUID PRIMARY KEY,
    agent_version   TEXT        NOT NULL DEFAULT '',
    first_seen_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE activity_events (
    id           UUID PRIMARY KEY,
    device_id    UUID        NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
    type         TEXT        NOT NULL,
    occurred_at  TIMESTAMPTZ NOT NULL,
    received_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    url          TEXT,
    host         TEXT,
    title        TEXT,
    tab_id       INTEGER,
    window_id    INTEGER,
    duration_ms  INTEGER,
    metadata     JSONB,
    -- Set when an observation was intentionally not analysed (paused, blocked
    -- host, model refusal). Keeping the row makes the gap visible in the
    -- timeline instead of looking like data loss.
    skip_reason  TEXT
);

-- Matches the keyset pagination order used by GET /v1/timeline exactly, so the
-- cursor scan is an index-only range read rather than a sort.
CREATE INDEX activity_events_occurred_at_id_idx
    ON activity_events (occurred_at DESC, id DESC);

CREATE INDEX activity_events_device_occurred_at_idx
    ON activity_events (device_id, occurred_at DESC);

CREATE INDEX activity_events_host_idx ON activity_events (host);
CREATE INDEX activity_events_type_idx ON activity_events (type);

CREATE TABLE screen_analyses (
    event_id            UUID PRIMARY KEY REFERENCES activity_events (id) ON DELETE CASCADE,
    source              TEXT    NOT NULL,            -- claude | heuristic
    model               TEXT,
    summary             TEXT    NOT NULL,
    activity            TEXT    NOT NULL,
    category            TEXT    NOT NULL,
    app_or_site         TEXT    NOT NULL DEFAULT '',
    topics              TEXT[]  NOT NULL DEFAULT '{}',
    -- The same topics flattened to a string, written by the ingest path.
    -- Needed because a STORED generated column may only call IMMUTABLE
    -- functions, and array_to_string is merely STABLE — so the array cannot be
    -- flattened inside the generation expression below.
    topics_text         TEXT    NOT NULL DEFAULT '',
    focus_level         TEXT    NOT NULL,
    contains_sensitive  BOOLEAN NOT NULL DEFAULT FALSE,
    sensitive_reason    TEXT,
    confidence          REAL    NOT NULL DEFAULT 0,
    redacted            BOOLEAN NOT NULL DEFAULT FALSE,
    latency_ms          INTEGER,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Generated rather than trigger-maintained: the two-argument to_tsvector
    -- (explicit regconfig) is IMMUTABLE, and `||` on text is too, so this is a
    -- legal generation expression.
    search_tsv          TSVECTOR GENERATED ALWAYS AS (
        to_tsvector(
            'english',
            coalesce(summary, '') || ' ' ||
            coalesce(activity, '') || ' ' ||
            coalesce(app_or_site, '') || ' ' ||
            coalesce(topics_text, '')
        )
    ) STORED
);

CREATE INDEX screen_analyses_search_idx ON screen_analyses USING GIN (search_tsv);
CREATE INDEX screen_analyses_category_idx ON screen_analyses (category);

CREATE TABLE screenshots (
    event_id   UUID PRIMARY KEY REFERENCES activity_events (id) ON DELETE CASCADE,
    media_type TEXT  NOT NULL,
    width      INTEGER,
    height     INTEGER,
    bytes      BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
