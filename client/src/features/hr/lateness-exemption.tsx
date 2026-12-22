/**
 * Whether one person is ever asked about lateness (TIM-41), on their own page
 * beside their sanctions.
 *
 * The person at the top of the company never is, and that cannot be changed
 * here. Anyone else can be taken out by HR with a reason, which closes the
 * lateness queries waiting on them, and put back.
 */
import * as React from "react";
import { hrDiscipline } from "@praxis/shared";
import { tr, tv } from "@/lib/i18n";
import { dateFmt } from "@/lib/format";
import { errMsg, useResource } from "@/lib/use-resource";
import { tenant } from "@/lib/api-client";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { usePrompt } from "@/components/ui/use-prompt";

type Exemption = {
  exempt: boolean;
  /** TOP: nobody is above them. HR: somebody in HR took them out. */
  source: "TOP" | "HR" | null;
  note?: string | null;
  exempt_at?: string | null;
  exempt_by_name?: string | null;
};

export function LatenessExemption({ employeeId }: { employeeId: string }) {
  const can = useCan("MOD-71");
  const path = `/hr/discipline/exemptions/${employeeId}`;
  const seesDiscipline = useCanOpenRoute()("/hr/discipline");
  const q = useResource<Exemption | null>(
    () => (seesDiscipline ? tenant<Exemption>(path) : Promise.resolve(null)),
    [path, seesDiscipline],
  );
  const [prompt, promptNode] = usePrompt();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const x = q.data;
  if (!x) return null;

  async function set(exempt: boolean) {
    let note: string | null = null;
    if (exempt) {
      note = await prompt({
        title: tr("Stop lateness queries for this person?"),
        description: tr("The lateness queries waiting on them are closed with a note. Attendance goes on as before."),
        label: tr("Reason"),
        multiline: true,
        validate: (v) => (hrDiscipline.latenessExemption.safeParse({ exempt: true, note: v }).success ? null : tr("Say why, in a few words.")),
        confirmLabel: tr("Stop Lateness Queries"),
        cancelLabel: tr("Cancel"),
      });
      if (note === null) return;
    }
    setBusy(true);
    setError(null);
    try {
      await tenant(path, { method: "PUT", body: { exempt, note } });
      q.reload();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const words =
    x.source === "TOP"
      ? tr("At the top of the company: never asked about lateness.")
      : x.exempt
        ? [
            tr("Not asked about lateness."),
            x.note && !/[.!?]$/.test(x.note.trim()) ? `${x.note.trim()}.` : x.note,
            x.exempt_at
              ? x.exempt_by_name
                ? tv("Set by {{name}} on {{date}}.", { name: x.exempt_by_name, date: dateFmt(x.exempt_at) })
                : tv("Set on {{date}}.", { date: dateFmt(x.exempt_at) })
              : null,
          ].filter(Boolean).join(" ")
        : tr("Asked about lateness at 3 late days in a week, or above 4 hours.");

  return (
    <div className="mb-3 space-y-2">
      {promptNode}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
        <p className="min-w-0 break-words text-sm">{words}</p>
        {x.source !== "TOP" && can("edit") && (
          <Button size="sm" variant="outline" loading={busy} disabled={busy} onClick={() => void set(!x.exempt)}>
            {x.exempt ? tr("Ask Again About Lateness") : tr("Stop Lateness Queries")}
          </Button>
        )}
      </div>
      {error && <ErrorState message={error} />}
    </div>
  );
}
