/**
 * The totals above a register, each one a filter: press "Drafts" and the list
 * holds the drafts, press it again, or the first tile, and it holds them all
 * (owner, 31/12/2026: every list has totals you can click).
 *
 * The numbers are the server's, over every record the search matches and not
 * the page in view, counted WITHOUT the status itself (`countByStatus`): the
 * other totals stay true while one is pressed. A list whose server does not
 * count them yet shows no strip rather than a row of noughts.
 *
 * @example
 * const [status, setStatus] = React.useState("");
 * const contracts = useRegister<Contract>("/contracts", { q, status }, { opensBy: "-effective_on" });
 * <StatusTotals
 *   of={contracts}
 *   value={status}
 *   onChange={setStatus}
 *   totals={[["", tr("Contracts")], ["DRAFT", tr("Drafts")], ["SIGNED", tr("Signed"), "ok"]]}
 * />
 */
import * as React from "react";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { num } from "@/lib/format";

/** What the filter sends ("" for all of them), its name, and how it is coloured. */
export type StatusTotal = readonly [value: string, label: string, tone?: React.ComponentProps<typeof KpiTile>["tone"]];

export function StatusTotals({
  of,
  value,
  onChange,
  totals,
}: {
  /** The register: its figures are named after the statuses, in lower case, and `all`. */
  of: { figures: Record<string, unknown> | null; figure: (name: string) => number };
  value: string;
  onChange: (value: string) => void;
  totals: readonly StatusTotal[];
}) {
  // Kept while the next page or filter is read, so the strip neither blinks nor jumps.
  const [known, setKnown] = React.useState(of.figures);
  if (of.figures && of.figures !== known) setKnown(of.figures);
  if (!known) return null;
  return (
    <KpiRow phone="scroll">
      {totals.map(([status, label, tone]) => {
        const n = num(Number(known[status.toLowerCase() || "all"]) || 0);
        const on = value === status;
        return (
          <KpiTile
            key={status || "all"}
            label={label}
            value={n}
            tone={tone}
            active={on}
            ariaLabel={`${label}: ${n}`}
            onClick={() => onChange(on ? "" : status)}
          />
        );
      })}
    </KpiRow>
  );
}
