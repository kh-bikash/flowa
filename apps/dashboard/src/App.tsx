import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StatsResponse, TimelineItem } from '@lucid/shared';
import { CATEGORY_LABELS } from '@lucid/shared';

import { clearConnection, fetchStats, fetchTimeline, loadConnection, type Connection } from './api.ts';
import { BarList, type BarDatum } from './components/BarList.tsx';
import { ConnectionSetup } from './components/ConnectionSetup.tsx';
import { FilterBar, resolveRange, type Filters } from './components/FilterBar.tsx';
import { StatTiles } from './components/StatTiles.tsx';
import { TimelineEntry } from './components/TimelineEntry.tsx';
import { formatCount, formatDayHeading, formatDuration, localDayKey } from './lib/format.ts';

const PAGE_SIZE = 50;
const THEME_KEY = 'lucid.theme';
type Theme = 'auto' | 'light' | 'dark';

/** Debounce the search box so typing does not fire a query per keystroke. */
function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}

function groupByDay(items: readonly TimelineItem[]): Array<{ key: string; items: TimelineItem[] }> {
  const days: Array<{ key: string; items: TimelineItem[] }> = [];

  for (const item of items) {
    const key = localDayKey(item.occurredAt);
    const last = days.at(-1);
    if (last?.key === key) {
      last.items.push(item);
    } else {
      days.push({ key, items: [item] });
    }
  }

  return days;
}

export function App() {
  const [connection, setConnection] = useState<Connection | null>(() => loadConnection());
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem(THEME_KEY) as Theme | null) ?? 'auto');

  const [filters, setFilters] = useState<Filters>({ range: '7d', search: '', category: '' });
  const debouncedSearch = useDebounced(filters.search, 300);

  const [items, setItems] = useState<TimelineItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The theme toggle stamps the root element; styles.css declares the dark values
  // under both [data-theme] and the media query so the toggle wins either way.
  useEffect(() => {
    if (theme === 'auto') {
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.dataset.theme = theme;
    }
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  const query = useMemo(
    () => ({
      ...resolveRange(filters.range),
      q: debouncedSearch.trim() || undefined,
      category: filters.category || undefined,
    }),
    [filters.range, filters.category, debouncedSearch],
  );

  // Serialised so a slow first page cannot land after a newer filter's response.
  const requestId = useRef(0);

  const load = useCallback(async () => {
    if (!connection) return;

    const id = ++requestId.current;
    setLoading(true);
    setError(null);

    try {
      const [timeline, statistics] = await Promise.all([
        fetchTimeline(connection, { ...query, limit: PAGE_SIZE }),
        fetchStats(connection, { from: query.from, to: query.to }),
      ]);

      if (id !== requestId.current) return;
      setItems(timeline.items);
      setCursor(timeline.nextCursor);
      setStats(statistics);
    } catch (cause) {
      if (id !== requestId.current) return;
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [connection, query]);

  useEffect(() => {
    void load();
  }, [load]);

  async function loadMore() {
    if (!connection || !cursor) return;

    setLoadingMore(true);
    try {
      const page = await fetchTimeline(connection, { ...query, limit: PAGE_SIZE, cursor });
      setItems((previous) => [...previous, ...page.items]);
      setCursor(page.nextCursor);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoadingMore(false);
    }
  }

  if (!connection) {
    return <ConnectionSetup initial={loadConnection()} onConnected={setConnection} />;
  }

  const categoryData: BarDatum[] = (stats?.byCategory ?? []).slice(0, 8).map((row) => ({
    key: row.category,
    label: CATEGORY_LABELS[row.category],
    value: row.observations,
    display: formatCount(row.observations),
  }));

  const hostData: BarDatum[] = (stats?.topHosts ?? []).slice(0, 8).map((row) => ({
    key: row.host,
    label: row.host,
    value: row.activeMs,
    display: formatDuration(row.activeMs),
  }));

  const days = groupByDay(items);

  return (
    <div className="app">
      <header className="masthead">
        <div>
          <h1 className="masthead__title">Lucid</h1>
          <p className="masthead__sub">
            {stats
              ? `${formatCount(stats.totals.events)} events recorded in this range`
              : 'Loading your activity…'}
          </p>
        </div>
        <div className="masthead__actions">
          <button className="btn" type="button" onClick={() => void load()} disabled={loading}>
            Refresh
          </button>
          <button
            className="btn btn--quiet"
            type="button"
            onClick={() => {
              clearConnection();
              setConnection(null);
            }}
          >
            Disconnect
          </button>
        </div>
      </header>

      <FilterBar filters={filters} onChange={setFilters} theme={theme} onThemeChange={setTheme} />

      {error && <p className="notice notice--error">{error}</p>}

      {/* Refetch dims the previous render instead of swapping in a skeleton, so
          the page never jumps while a filter is applied. */}
      <div className={loading && items.length > 0 ? 'is-refetching' : undefined}>
        <StatTiles stats={stats} />

        <div className="panels">
          <BarList
            title="What you worked on"
            subtitle="Screen observations by category"
            data={categoryData}
            emptyMessage="No observations in this range yet."
          />
          <BarList
            title="Where the time went"
            subtitle="Foreground time by site"
            data={hostData}
            emptyMessage="No browsing recorded in this range yet."
          />
        </div>

        {items.length === 0 && !loading ? (
          <p className="notice">
            Nothing recorded in this range. Turn recording on from the extension popup, or widen
            the date range.
          </p>
        ) : (
          days.map((day) => (
            <section className="day" key={day.key}>
              <h2 className="day__heading">{formatDayHeading(day.items[0]!.occurredAt)}</h2>
              <ul className="entries">
                {day.items.map((item) => (
                  <TimelineEntry key={item.eventId} item={item} connection={connection} />
                ))}
              </ul>
            </section>
          ))
        )}

        {cursor && (
          <div className="load-more">
            <button className="btn" type="button" onClick={() => void loadMore()} disabled={loadingMore}>
              {loadingMore ? 'Loading…' : 'Load older activity'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
