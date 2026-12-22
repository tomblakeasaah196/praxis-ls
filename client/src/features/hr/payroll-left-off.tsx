/**
 * Who this payroll does not pay, by name and why (Empower QA PAY-02).
 *
 * The run used to say "Left: 1" and leave the reader to work out who. Somebody
 * suspended, still Pending or moved to another company vanished without a word,
 * and was found out about when they asked where their payslip was. The server
 * lists them while the run can still be changed (payroll.summary.leftOff), so
 * this shows before Compute as well as after it.
 */
import { tr, tv } from "@/lib/i18n";
import { dateDmy } from "@/lib/format";
import { Callout } from "@/components/ui/callout";
import { AccessLink } from "@/components/ui/access-link";
import type { LeftOffRun } from "@/lib/hr-api";

function why(p: LeftOffRun): string {
  const date = p.on ? dateDmy(p.on) : null;
  switch (p.reason) {
    case "LEFT":
      return date ? tv("Left on {{date}}, before this month", { date }) : tr("Left");
    case "SUSPENDED":
      return date ? tv("Suspended since {{date}}", { date }) : tr("Suspended");
    case "PENDING":
      return tv("Still Pending, start date {{date}}", { date: date || "" });
    case "NO_START_DATE":
      return tr("Pending, no start date on file");
    case "STARTS_LATER":
      return tv("Starts on {{date}}", { date: date || "" });
    case "NO_COMPANY":
      return tr("No company on their record, so no payroll pays them");
    default:
      return tr("Now under another company");
  }
}

export function PayrollLeftOff({ people }: { people?: LeftOffRun[] | null }) {
  if (!people || people.length === 0) return null;
  // Paid last month and not this one is the surprise, so those come first.
  const rows = [...people].sort((a, b) => Number(b.paid_before) - Number(a.paid_before));
  return (
    <Callout
      tone={people.some((p) => p.paid_before) ? "warn" : "info"}
      title={people.length === 1 ? tr("1 person is not on this payroll") : tv("{{n}} people are not on this payroll", { n: people.length })}
    >
      <ul className="mt-1 space-y-0.5">
        {rows.map((p) => (
          <li key={p.employee_id}>
            <AccessLink
              to={`/hr/employees?focus=${encodeURIComponent(p.employee_id)}`}
              whenDenied="text"
              className="font-medium text-foreground underline-offset-2 hover:underline"
            >
              {p.employee_name || tr("Unknown")}
            </AccessLink>
            {": "}
            {why(p)}
            {p.paid_before && <> ({tr("paid last month")})</>}
          </li>
        ))}
      </ul>
    </Callout>
  );
}
