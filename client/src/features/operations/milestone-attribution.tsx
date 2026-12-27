/**
 * Delay attribution — "who is costing us time".
 *
 * WHAT MAKES THIS ANSWERABLE AT ALL. When a stage completes, the engine measures
 * how late it ran against the commitment and charges that to the tier that owns
 * THAT stage — never the stage whose forecast moved as a consequence. Without
 * that rule every carrier delay would land on internal ops, because ops owns the
 * delivery stage that got pushed, and this screen would be confidently wrong.
 *
 * EXCUSED TIME IS SHOWN, NOT NETTED AWAY. "The carrier cost us four days" and
 * "four days went to a port strike we published as a risk" are different
 * sentences. Collapsing them into one average is how a scorecard stops being
 * trusted by the people it scores — so force-majeure hours sit beside the total
 * rather than being quietly subtracted from it.
 *
 * WHERE IT LIVES. On the Milestones screen rather than a party 360° tab: the
 * tiers here are ROLES (carrier, terminal, customs), not parties, so there is no
 * single counterparty record to hang it on. When per-carrier scoring arrives it
 * belongs on the party; this is the fleet-wide view.
 */
import { Pill } from "@/components/ui/pill";
import { InfoHint } from "@/components/ui/info-hint";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { SkeletonTable } from "@/components/ui/skeleton";
import { tenant } from "@/lib/api-client";
import { num } from "@/lib/format";
import { localName, tr } from "@/lib/i18n";
import { useMilestoneOwners } from "@/lib/milestone-owners";
import type { OwnerTier } from "@/lib/operations-api";
import { stageLabel } from "@/lib/stage-name";
import { useResource } from "@/lib/use-resource";
import { workingTime } from "./milestone-words";

/* `owner_name` is joined from `milestone_owner` by the repo (14400), so a
 * tenant's own party reads by its name. Without a row (the party was deleted
 * since) the slip still happened: the row is kept and the code is shown. */
type TierRow = {
  owner_tier: OwnerTier;
  owner_name?: string | null;
  owner_name_fr?: string | null;
  /** Whether this owner is US. The ours/theirs split reads this and nothing else. */
  is_internal?: boolean;
  slips: number;
  total_hours: number;
  avg_hours: number;
  excused: number;
  excused_hours: number;
};
type StageRow = {
  code: string;
  /** The stage's French name; `label_en` is its English one. */
  label?: string | null;
  label_en?: string | null;
  owner_tier: OwnerTier;
  owner_name?: string | null;
  owner_name_fr?: string | null;
  service_fr?: string | null;
  service_en?: string | null;
  slips: number;
  avg_hours: number;
  total_hours: number;
};

const getAttribution = (from: string | null) =>
  tenant<{ by_tier: TierRow[]; by_stage: StageRow[] }>(`/milestones/attribution${from ? `?from=${from}` : ""}`);

export function MilestoneAttribution({ from = null }: { from?: string | null }) {
  const data = useResource(() => getAttribution(from), [from]);
  // The registry, for an owner the join could not resolve (a deleted row).
  const owners = useMilestoneOwners();
  const ownerName = (r: TierRow | StageRow) =>
    r.owner_name || r.owner_name_fr ? localName(r.owner_name, r.owner_name_fr) : owners.label(r.owner_tier);

  const tiers = data.data?.by_tier || [];
  const stages = data.data?.by_stage || [];
  const worst = tiers[0]?.owner_tier;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5">
        <h3 className="font-semibold">{tr("Delay Attribution")}</h3>
        <InfoHint label={tr("About delay attribution")}>
          {tr("Every stage that finished after its promised date is charged to its owner: the one that was late, never the ones whose dates moved because of it. Time is counted in working hours, over every file.")}
        </InfoHint>
      </div>

      {data.loading ? (
        <SkeletonTable rows={4} cols={4} />
      ) : data.error ? (
        <ErrorState message={data.error} />
      ) : !tiers.length ? (
        <EmptyState
          title={tr("No delays recorded yet")}
          hint={tr("A stage that finishes late is charged here to whoever owns it.")}
        />
      ) : (
        <>
          <Table>
            <THead>
              <TR>
                <TH>{tr("Owned By")}</TH>
                <TH className="text-right">{tr("Late Stages")}</TH>
                <TH className="text-right">{tr("Total Lost")}</TH>
                <TH className="text-right">{tr("Average Delay")}</TH>
                <TH className="text-right">
                  <span className="inline-flex items-center gap-1">
                    {tr("Excused")}
                    <InfoHint label={tr("About excused time")}>
                      {tr("Time lost to force majeure. It is counted in the total, and shown here beside it.")}
                    </InfoHint>
                  </span>
                </TH>
              </TR>
            </THead>
            <TBody>
              {tiers.map((t) => (
                <TR key={t.owner_tier}>
                  <TD>
                    <div className="flex items-center gap-2">
                      <span className="text-foreground">{ownerName(t)}</span>
                      {/* Ours or theirs — the question the whole table exists to
                          answer, and it has to keep working for an owner a tenant
                          added after this screen was written (14400). */}
                      {t.is_internal ? <Pill tone="mute">{tr("Ours")}</Pill> : <Pill tone="blue">{tr("Third Party")}</Pill>}
                      {t.owner_tier === worst && <Pill tone="bad">{tr("Most Time Lost")}</Pill>}
                    </div>
                  </TD>
                  <TD className="num text-right">{num(t.slips)}</TD>
                  <TD className="num text-right">{workingTime(t.total_hours)}</TD>
                  <TD className="num text-right">{workingTime(t.avg_hours)}</TD>
                  <TD className="num text-right">
                    {t.excused > 0 ? `${workingTime(t.excused_hours)} (${num(t.excused)})` : "—"}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>

          <div className="flex items-center gap-1.5 pt-1">
            <h4 className="text-sm font-medium text-foreground">{tr("Where the Time Goes")}</h4>
            <InfoHint label={tr("About where the time goes")}>
              {tr("The stages behind each owner's total.")}
            </InfoHint>
          </div>
          <Table>
            <THead>
              <TR>
                <TH>{tr("Stage")}</TH>
                <TH>{tr("Service")}</TH>
                <TH>{tr("Owned By")}</TH>
                <TH className="text-right">{tr("Times Late")}</TH>
                <TH className="text-right">{tr("Average Delay")}</TH>
                <TH className="text-right">{tr("Total Lost")}</TH>
              </TR>
            </THead>
            <TBody>
              {stages.map((s) => (
                <TR key={s.code + s.owner_tier + (s.service_en || s.service_fr || "")}>
                  <TD>{stageLabel(s.label, s.label_en) || s.code}</TD>
                  <TD className="micro">{localName(s.service_en, s.service_fr) || "—"}</TD>
                  <TD className="micro">{ownerName(s)}</TD>
                  <TD className="num text-right">{num(s.slips)}</TD>
                  <TD className="num text-right">{workingTime(s.avg_hours)}</TD>
                  <TD className="num text-right">{workingTime(s.total_hours)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </>
      )}
    </div>
  );
}
