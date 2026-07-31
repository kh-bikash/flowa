import { useEffect, useState } from 'react';
import type { TimelineItem } from '@lucid/shared';
import { CATEGORY_LABELS } from '@lucid/shared';

import { fetchScreenshotObjectUrl, type Connection } from '../api.ts';
import { formatClockTime, formatDuration } from '../lib/format.ts';

interface Props {
  item: TimelineItem;
  connection: Connection;
}

const SKIP_EXPLANATIONS: Record<string, string> = {
  paused: 'Recording was paused',
  blocked_host: 'Site is on the blocklist',
  incognito: 'Incognito window',
  unsupported_scheme: 'Not a web page',
  user_idle: 'You were away',
  no_visible_change: 'Screen had not changed',
  quota_exceeded: 'Model quota exhausted',
  refused_by_model: 'The model declined to describe this screen',
  analysis_failed: 'Analysis failed',
};

/** Loads a stored screenshot on demand and revokes the object URL when done. */
function Screenshot({ eventId, connection }: { eventId: string; connection: Connection }) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;

    fetchScreenshotObjectUrl(connection, eventId)
      .then((created) => {
        url = created;
        if (cancelled) {
          URL.revokeObjectURL(created);
          return;
        }
        setObjectUrl(created);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      });

    return () => {
      cancelled = true;
      // Blob URLs are held by the document until revoked; leaking one per row
      // would pin every screenshot the user scrolled past in memory.
      if (url) URL.revokeObjectURL(url);
    };
  }, [connection, eventId]);

  if (error) return <p className="panel__empty">{error}</p>;
  if (!objectUrl) return <p className="panel__empty">Loading screenshot…</p>;

  return (
    <div className="entry__shot">
      <img src={objectUrl} alt="Screenshot of the tab at the time of this observation" />
    </div>
  );
}

export function TimelineEntry({ item, connection }: Props) {
  const [showScreenshot, setShowScreenshot] = useState(false);
  const { analysis } = item;

  const heading = analysis?.activity ?? item.title ?? item.host ?? 'Activity';

  return (
    <li className="entry">
      <time className="entry__time" dateTime={item.occurredAt}>
        {formatClockTime(item.occurredAt)}
      </time>

      <div>
        <div className="entry__head">
          <h3 className="entry__activity">{heading}</h3>

          {analysis && <span className="chip">{CATEGORY_LABELS[analysis.category]}</span>}

          {/* Provenance is on the row: the user should always be able to tell an
              AI-written description from one inferred out of the URL. */}
          {analysis && <span className="chip">{analysis.source === 'claude' ? 'AI' : 'Inferred'}</span>}

          {analysis?.containsSensitiveContent && (
            <span className="chip chip--sensitive">Sensitive — description withheld</span>
          )}

          {analysis?.redacted && !analysis.containsSensitiveContent && (
            <span className="chip">Redacted</span>
          )}

          {item.skipReason && (
            <span className="chip chip--skipped">
              Not analysed — {SKIP_EXPLANATIONS[item.skipReason] ?? item.skipReason}
            </span>
          )}
        </div>

        {analysis?.summary && <p className="entry__summary">{analysis.summary}</p>}

        <div className="entry__meta">
          {item.host && <span>{item.host}</span>}
          {item.durationMs !== null && <span>{formatDuration(item.durationMs)}</span>}
          {analysis && <span>confidence {Math.round(analysis.confidence * 100)}%</span>}

          {item.url && (
            <a className="entry__link" href={item.url} target="_blank" rel="noreferrer noopener">
              {item.url}
            </a>
          )}

          {item.hasScreenshot && !showScreenshot && (
            <button className="btn btn--quiet" type="button" onClick={() => setShowScreenshot(true)}>
              Show screenshot
            </button>
          )}
        </div>

        {item.hasScreenshot && showScreenshot && (
          <Screenshot eventId={item.eventId} connection={connection} />
        )}
      </div>
    </li>
  );
}
