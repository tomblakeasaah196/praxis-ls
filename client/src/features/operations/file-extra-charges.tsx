/**
 * The extra charges of one operations file: until when nothing is billed, what
 * it costs today, and what it comes to on the day its containers are expected to
 * leave the port.
 *
 * The file already knows its line, its port, its containers and their dates, so
 * nothing is typed to get a figure. What can be changed here is what moves it:
 * the estimated gate-out, the destination and the Free Time agreed. Changing one
 * shows the new figure at once and keeps nothing until Save.
 */
import * as React from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { ExtraChargeEstimate } from "@/features/commercial/extra-charge-estimate";
import {
  daysIn, fileExtraCharges, numberIn, saveFileExtraCharges,
  type FileEstimate, type FilePlan, type Missing, type TryDraft,
} from "@/lib/extra-charges";
import { dateFmt } from "@/lib/format";
import { localName, tr, tv } from "@/lib/i18n";
import type { DossierOverview } from "@/lib/operations-api";
import { TENANT_KEY } from "@/lib/query-client";
import { useCan } from "@/lib/route-access";
import { useDebounced } from "@/lib/use-debounced";
import { errMsg } from "@/lib/use-resource";
import { useFileEdit } from "./use-file-edit";

const NEEDS: Record<Missing, string> = {
  CONTAINERS: "the containers with their types",
  PORT: "the port of discharge, chosen from the list",
  ARRIVAL_DATE: "the day the ship arrives, or the day every container was unloaded",
};

/** What is typed, before it is saved. */
type Draft = { zone: string; leave_on: string; return_days: string; free_port_days: string; free_empty_days: string };
const text = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));
const draftOf = (p: Required<FilePlan>): Draft => ({
  zone: p.zone ?? "", leave_on: p.leave_on ?? "",
  return_days: text(p.return_days), free_port_days: text(p.free_port_days), free_empty_days: text(p.free_empty_days),
});
const planOf = (d: Draft): Required<FilePlan> => ({
  zone: d.zone || null, leave_on: d.leave_on || null,
  return_days: daysIn(d.return_days), free_port_days: daysIn(d.free_port_days), free_empty_days: daysIn(d.free_empty_days),
});

export function FileExtraCharges({
  header,
  onContainers,
  onChanged,
}: {
  header: DossierOverview["dossier"];
  /** Opens the file's Containers tab. */
  onContainers: () => void;
  onChanged: () => void;
}) {
  const fileId = header.dossier_id;
  const toast = useToast();
  const client = useQueryClient();
  const can = useCan("MOD-29");
  /** Null until something is changed: the server then says what the file keeps. */
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [discount, setDiscount] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);

  const keyOf = (body: string) => [TENANT_KEY, "file-extra-charges", fileId, body];
  const bodyOf = (d: Draft | null) => JSON.stringify({ ...(d ? planOf(d) : {}), discount_percent: numberIn(discount, 100) });
  const now = bodyOf(draft);
  const settled = useDebounced(now, 300);
  const asked = useQuery({
    queryKey: keyOf(settled),
    queryFn: () => fileExtraCharges(fileId, JSON.parse(settled)),
    // The figures before stay while the next ones are on their way.
    placeholderData: keepPreviousData,
    // Its containers and its dates are changed on the other tabs.
    staleTime: 0,
    gcTime: 0,
  });

  if (asked.isPending) return <SkeletonTable rows={5} cols={4} />;
  const data: FileEstimate | undefined = asked.data;
  if (!data) return <ErrorState message={errMsg(asked.error)} />;

  const mayEdit = can("edit") && data.editable;
  if (!data.result) return <StillNeeded header={header} missing={data.missing} mayEdit={mayEdit} onContainers={onContainers} onChanged={onChanged} />;

  const { file, plan, result } = data;
  const shown = draft ?? draftOf(plan);
  const change = (part: Partial<Draft>) => {
    setProblem(null);
    setDraft({ ...shown, ...part });
  };
  const wanted = planOf(shown);
  const unsaved = (Object.keys(plan) as (keyof FilePlan)[]).some((k) => wanted[k] !== plan[k]);
  const busy = now !== settled || asked.isFetching;
  const failed = asked.error ? errMsg(asked.error) : null;
  const usual = result.free_time.standard[0];
  const tries: TryDraft = { leave_on: shown.leave_on, return_days: shown.return_days, discount_percent: discount };

  async function save() {
    setSaving(true);
    setProblem(null);
    try {
      const { plan: kept } = await saveFileExtraCharges(fileId, wanted);
      // The figures on screen are already those of what was saved. Both questions get
      // the new answer, or the boxes would show the old values until the next one.
      for (const body of [settled, bodyOf(null)]) client.setQueryData<FileEstimate>(keyOf(body), { ...(data as FileEstimate), plan: kept });
      setDraft(null);
      toast.success(tr("Saved on the file."));
      onChanged();
    } catch (e) {
      setProblem(errMsg(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {(problem || failed) && <ErrorState message={(problem || failed) as string} />}
      {data.gate_out_passed && !busy && (
        <Callout tone="warn">
          {tv("The estimated gate-out of {{date}} has passed and containers are still in the port. The charges are counted to today.", { date: dateFmt(shown.leave_on) })}
        </Callout>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <ExtraChargeEstimate
          result={result}
          tries={tries}
          onTries={(t) => {
            if (t.discount_percent !== discount) setDiscount(t.discount_percent);
            else change({ leave_on: t.leave_on, return_days: t.return_days });
          }}
          leaveLabel={tr("Estimated Gate-Out")}
          busy={busy}
        />
        <Panel title={tr("What They Depend On")} bodyClassName="space-y-4">
          <dl className="space-y-1.5 text-sm">
            <Fact label={tr("Shipping Line")} value={file.shipping_line || tr("Not chosen yet")} />
            <Fact label={tr("Port")} value={file.port_name || ""} />
            {file.place_delivery && <Fact label={tr("Delivery")} value={file.place_delivery} />}
          </dl>
          <Field label={tr("Destination")} about={tr("The free days and the storage price follow it.")} aboutLabel={tr("About the destination")}>
            <Select
              value={shown.zone || result.zone}
              onValueChange={(v) => change({ zone: v })}
              options={result.zones.map((z) => ({ value: z.zone_code, label: localName(z.name, z.name_fr) }))}
            />
          </Field>
          <Field
            label={tr("Free Time in Port (Days)")}
            about={tr("Only when the shipping line agreed something else. Left empty, its usual days are used.")}
            aboutLabel={tr("About the free days")}
          >
            <Input inputMode="numeric" className="num" value={shown.free_port_days} placeholder={text(usual?.port)} onChange={(e) => change({ free_port_days: e.target.value })} />
          </Field>
          <Field label={tr("Free Time for the Empty (Days)")}>
            <Input inputMode="numeric" className="num" value={shown.free_empty_days} placeholder={text(usual?.empty)} onChange={(e) => change({ free_empty_days: e.target.value })} />
          </Field>
          {mayEdit && (
            <div className="flex flex-wrap justify-end gap-2">
              {unsaved && (
                <Button size="sm" variant="ghost" disabled={saving} onClick={() => setDraft(null)}>{tr("Undo")}</Button>
              )}
              <Button size="sm" loading={saving} disabled={!unsaved || busy || Boolean(failed)} onClick={() => void save()}>{tr("Save on the File")}</Button>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">{value}</dd>
    </div>
  );
}

/** What the file still has to say, with the way to say it for whoever may. */
function StillNeeded({
  header,
  missing,
  mayEdit,
  onContainers,
  onChanged,
}: {
  header: DossierOverview["dossier"];
  missing: Missing[];
  mayEdit: boolean;
  onContainers: () => void;
  onChanged: () => void;
}) {
  const form = useFileEdit(header, onChanged);
  const onTheForm = missing.some((m) => m !== "CONTAINERS");
  return (
    <>
      {form.error && <ErrorState message={form.error} />}
      <EmptyState
        title={tr("Not enough to count the extra charges yet")}
        hint={tv("The file still needs {{list}}.", { list: missing.map((m) => tr(NEEDS[m])).join("; ") })}
        action={
          mayEdit && (
            <div className="flex flex-wrap justify-center gap-2">
              {missing.includes("CONTAINERS") && <Button size="sm" onClick={onContainers}>{tr("Add Containers")}</Button>}
              {onTheForm && (
                <Button size="sm" variant={missing.includes("CONTAINERS") ? "outline" : undefined} loading={form.opening} onClick={() => void form.edit()}>
                  {tr("Edit the File")}
                </Button>
              )}
            </div>
          )
        }
      />
      {form.form}
    </>
  );
}
