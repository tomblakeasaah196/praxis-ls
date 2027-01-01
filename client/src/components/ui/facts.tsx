/**
 * A record's facts, name and value, two to a line on a wide screen. A fact that
 * is not known is left out rather than shown as a dash.
 *
 * @example
 * <Facts rows={[[tr("Driver"), trip.driver_name], [tr("Distance"), km]]} />
 */
import * as React from "react";

export type FactRow = readonly [label: string, value: React.ReactNode];

export function Facts({ rows }: { rows: FactRow[] }) {
  return (
    <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
      {rows
        .filter(([, value]) => value !== null && value !== undefined && value !== "" && value !== false)
        .map(([label, value]) => (
          <div key={label} className="grid grid-cols-[minmax(7rem,9rem)_1fr] gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words text-foreground">{value}</dd>
          </div>
        ))}
    </dl>
  );
}
