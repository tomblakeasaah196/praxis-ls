/**
 * What a query asks, in the reader's own language.
 *
 * A query somebody wrote is shown as they wrote it. A weekly lateness query is
 * written by Praxis and stored in English with its facts beside it, so here it
 * is said again from the facts: each day, when the person was due, when they
 * clocked in and how late that was (TIM-39).
 */
import { tr, tv } from "@/lib/i18n";
import { dateFmt, num } from "@/lib/format";
import type { LateWeek } from "./discipline-model";

const minutesText = (n: number) => tv(n === 1 ? "{{n}} minute" : "{{n}} minutes", { n: num(n) });

export function LateDays({ week }: { week: LateWeek }) {
  const { days } = week;
  return (
    <div className="space-y-2 text-sm">
      <p>
        {tv(
          days.length === 1
            ? "Late on 1 working day from {{from}} to {{to}}, {{minutes}} in all."
            : "Late on {{n}} working days from {{from}} to {{to}}, {{minutes}} in all.",
          { n: num(days.length), from: dateFmt(week.week_start), to: dateFmt(week.week_end), minutes: minutesText(week.total_minutes) },
        )}
      </p>
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b">
            <th scope="col" className="micro py-1 pr-2">{tr("Day")}</th>
            <th scope="col" className="micro py-1 pr-2">{tr("Due At")}</th>
            <th scope="col" className="micro py-1 pr-2">{tr("Clocked In")}</th>
            <th scope="col" className="micro py-1 text-right">{tr("Late By")}</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.work_date} className="num border-b last:border-0">
              <td className="py-1 pr-2">{dateFmt(d.work_date)}</td>
              <td className="py-1 pr-2">{d.due || ""}</td>
              <td className="py-1 pr-2">{d.clock_in || ""}</td>
              <td className="py-1 text-right">{minutesText(d.minutes_late)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!!week.waived && (
        <p className="text-muted-foreground">
          {tv(
            week.waived === 1
              ? "1 more late day that week was excused and is not counted."
              : "{{n}} more late days that week were excused and are not counted.",
            { n: num(week.waived) },
          )}
        </p>
      )}
    </div>
  );
}

export function QueryBody({ body, details }: { body: string; details?: LateWeek | null }) {
  if (!details?.days?.length) return <p className="whitespace-pre-line text-sm">{body}</p>;
  return (
    <div className="space-y-2">
      <LateDays week={details} />
      <p className="text-sm">{tr("Please explain each day. This question takes nothing from pay.")}</p>
    </div>
  );
}
