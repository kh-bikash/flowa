import { share } from '../lib/format.ts';

export interface BarDatum {
  key: string;
  label: string;
  value: number;
  /** Pre-formatted for display, so the caller owns units. */
  display: string;
}

interface Props {
  title: string;
  subtitle: string;
  data: readonly BarDatum[];
  emptyMessage: string;
}

/**
 * Horizontal bars for a single series over nominal categories.
 *
 * One hue for every bar. Shading bars darker-where-longer would double-encode the
 * length as colour and spend the only free channel on information the bar already
 * carries — and these categories have no natural order to ramp along.
 *
 * Every value is direct-labelled at the tip, so nothing is reachable only by
 * hovering; the tooltip adds precision rather than gating the number.
 */
export function BarList({ title, subtitle, data, emptyMessage }: Props) {
  const max = data.reduce((highest, datum) => Math.max(highest, datum.value), 0);

  return (
    <section className="panel">
      <h2 className="panel__title">{title}</h2>
      <p className="panel__sub">{subtitle}</p>

      {data.length === 0 ? (
        <p className="panel__empty">{emptyMessage}</p>
      ) : (
        <div className="bars">
          {data.map((datum) => (
            <div className="bar" key={datum.key} title={`${datum.label}: ${datum.display}`}>
              <span className="bar__label">{datum.label}</span>
              <span className="bar__value">{datum.display}</span>
              <div
                className="bar__track"
                role="img"
                aria-label={`${datum.label}: ${datum.display}`}
              >
                <div className="bar__fill" style={{ width: `${share(datum.value, max)}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
