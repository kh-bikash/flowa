import type { StatsResponse } from '@lucid/shared';

import { formatCount, formatDuration } from '../lib/format.ts';

interface Props {
  stats: StatsResponse | null;
}

/**
 * Four numbers, as tiles rather than charts — a single value per measure is not a
 * chart, and four one-bar bar charts would say less.
 *
 * "Described by Claude" is deliberately its own tile: the user should be able to
 * see how much of their timeline is AI-written versus filled in from metadata,
 * without reading per-row badges.
 */
export function StatTiles({ stats }: Props) {
  const tiles = [
    {
      label: 'Active time',
      value: stats ? formatDuration(stats.totals.activeMs) : '—',
      note: 'Foreground tab time in range',
    },
    {
      label: 'Screen observations',
      value: stats ? formatCount(stats.totals.observations) : '—',
      note: 'Screenshots analysed',
    },
    {
      label: 'Described by Claude',
      value: stats ? formatCount(stats.totals.analysedByAi) : '—',
      note: stats && stats.totals.observations > 0
        ? `${Math.round((stats.totals.analysedByAi / stats.totals.observations) * 100)}% of observations`
        : 'No observations yet',
    },
    {
      label: 'Skipped',
      value: stats ? formatCount(stats.totals.skipped) : '—',
      note: 'Blocked, idle, or unchanged',
    },
  ];

  return (
    <div className="tiles">
      {tiles.map((tile) => (
        <article className="tile" key={tile.label}>
          <p className="tile__label">{tile.label}</p>
          <p className="tile__value">{tile.value}</p>
          <p className="tile__note">{tile.note}</p>
        </article>
      ))}
    </div>
  );
}
