/**
 * The totals above a list, each of which narrows it (owner, 31 December 2026).
 *
 * One tile per state a record goes through, the first being all of them. A press
 * shows only those; a second press on the same tile shows everything again. The
 * tile that is on says so to the eye and to a screen reader (`aria-pressed`).
 *
 * A figure that is not a state (an amount, an average) goes in `children`, as a
 * plain `<KpiTile>` without `onClick`: it narrows nothing and must not look as
 * if it did.
 *
 * @example
 * <StateTiles
 *   value={find.asked.status}
 *   onPick={(s) => find.set("status", s)}
 *   tiles={[
 *     { value: "", label: tr("All Orders"), count: counts?.TOTAL },
 *     { value: "DRAFT", label: tr("Drafts"), count: counts?.DRAFT },
 *   ]}
 * />
 */
import * as React from "react";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { num } from "@/lib/format";

export type StateTile = {
  /** What the list is asked for. `""` is all of them. */
  value: string;
  label: string;
  /** How many there are, counted by the SERVER over every page. */
  count: number | undefined;
} & Pick<React.ComponentProps<typeof KpiTile>, "tone" | "icon" | "hint">;

export function StateTiles({
  value,
  onPick,
  tiles,
  children,
}: {
  value: string;
  onPick: (value: string) => void;
  tiles: StateTile[];
  children?: React.ReactNode;
}) {
  return (
    // An amount beside its label on one line was cut ("123,250,00…"): with one, the figures stand above their labels.
    <KpiRow stack={React.Children.toArray(children).length > 0}>
      {tiles.map(({ value: state, label, count, ...look }) => (
        <KpiTile
          key={state}
          {...look}
          label={label}
          value={num(count ?? 0)}
          active={value === state}
          // The figure too: a name given by hand replaces what the tile shows.
          ariaLabel={`${label}: ${num(count ?? 0)}`}
          onClick={() => onPick(state)}
        />
      ))}
      {children}
    </KpiRow>
  );
}
