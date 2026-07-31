import { ACTIVITY_CATEGORIES, CATEGORY_LABELS } from '@lucid/shared';

export type RangeKey = 'today' | '7d' | '30d';

export interface Filters {
  range: RangeKey;
  search: string;
  category: string;
}

interface Props {
  filters: Filters;
  onChange: (next: Filters) => void;
  theme: 'auto' | 'light' | 'dark';
  onThemeChange: (theme: 'auto' | 'light' | 'dark') => void;
}

const RANGES: ReadonlyArray<{ key: RangeKey; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
];

/** Resolve a preset to an absolute range, evaluated at query time. */
export function resolveRange(range: RangeKey, now = new Date()): { from: string; to: string } {
  const to = now.toISOString();

  if (range === 'today') {
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return { from: midnight.toISOString(), to };
  }

  const days = range === '7d' ? 7 : 30;
  return { from: new Date(now.getTime() - days * 86_400_000).toISOString(), to };
}

/**
 * A single filter row above everything it scopes. Both the stats panels and the
 * timeline re-query from this one state, so they can never disagree about which
 * slice is on screen.
 */
export function FilterBar({ filters, onChange, theme, onThemeChange }: Props) {
  return (
    <div className="filters">
      <div className="filters__group" role="group" aria-label="Date range">
        {RANGES.map((range) => (
          <button
            className="btn"
            key={range.key}
            type="button"
            aria-pressed={filters.range === range.key}
            onClick={() => onChange({ ...filters, range: range.key })}
          >
            {range.label}
          </button>
        ))}
      </div>

      <input
        className="input filters__search"
        type="search"
        placeholder="Search summaries, titles and sites"
        value={filters.search}
        onChange={(changeEvent) => onChange({ ...filters, search: changeEvent.target.value })}
        aria-label="Search activity"
      />

      <select
        className="input"
        value={filters.category}
        onChange={(changeEvent) => onChange({ ...filters, category: changeEvent.target.value })}
        aria-label="Filter by category"
      >
        <option value="">All categories</option>
        {ACTIVITY_CATEGORIES.map((category) => (
          <option key={category} value={category}>
            {CATEGORY_LABELS[category]}
          </option>
        ))}
      </select>

      <div className="filters__spacer" />

      <select
        className="input"
        value={theme}
        onChange={(changeEvent) => onThemeChange(changeEvent.target.value as 'auto' | 'light' | 'dark')}
        aria-label="Colour theme"
      >
        <option value="auto">Match system</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </div>
  );
}
