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
import { tr, tv } from "@/lib/i18n";
import { readerName } from "@/lib/dict-label";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { SkeletonTable } from "@/components/ui/skeleton";
import { useResource } from "@/lib/use-resource";
import { num } from "@/lib/format";
import { tenant } from "@/lib/api-client";
import * as api from "@/lib/operations-api";
import { useMilestoneOwners } from "@/lib/milestone-owners";
import { stageLabel } from "@/lib/stage-name";

type TierRow = {
  owner_tier: api.OwnerTier;
  /* Joined from `milestone_owner` by the repo (14400), so a tenant's own party
   * reads by its name. Absent when the owner row has since been deleted — the
   * slip still happened, so the row is kept and the code is shown. */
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
  owner_tier: api.OwnerTier;
  owner_name?: string | null;
  owner_name_fr?: string | null;
  service_fr?: string | null;
  service_en?: string | null;
  slips: number;
  avg_hours: number;
  total_hours: number;
};

const getAttribution = () =>
  tenant<{ by_tier: TierRow[]; by_stage: StageRow[] }>(
    "/milestones/attribution",
  );

/** Working hours read better as days once they pass a working week. */
const asDuration = (hours: number) => {
  const h = Number(hours) || 0;
  if (h < 10) return tv("{{n}} h", { n: Math.round(h) });
  return tv("{{n}} days", { n: num(Math.round((h / 9.5) * 10) / 10) });
};

export function MilestoneAttribution() {
  const data = useResource(() => getAttribution(), []);
  // The registry, for an owner the join could not resolve (a deleted row) and
  // for the reader's language.
  const owners = useMilestoneOwners();

  if (data.loading) return <SkeletonTable rows={4} cols={4} />;
  if (data.error) return <ErrorState message={data.error} />;

  const tiers = data.data?.by_tier || [];
  const stages = data.data?.by_stage || [];

  if (!tiers.length) {
    return (
      <EmptyState
        title={tr("No delays recorded yet")}
        hint={tr("A stage that completes late is measured against its commitment and charged to whoever owns it. Nothing has run late so far.")}
      />
    );
  }

  const worst = tiers[0];

  return (
    <div className="space-y-4">
      <p className="micro max-w-3xl">
        {tr("Every completed stage that ran past its commitment is charged to the tier that owns it: the one that actually slipped, not the one whose dates moved as a result. Hours are working hours.")}
      </p>

      <Table>
        <THead>
          <TR>
            <TH>{tr("Owner")}</TH>
            <TH className="text-right">{tr("Late Stages")}</TH>
            <TH className="text-right">{tr("Total Lost")}</TH>
            <TH className="text-right">{tr("Average Slip")}</TH>
            <TH className="text-right">{tr("Of Which Excused")}</TH>
          </TR>
        </THead>
        <TBody>
          {tiers.map((t) => (
            <TR key={t.owner_tier}>
              <TD>
                <div className="flex items-center gap-2">
                  <span className="text-foreground">
                    {t.owner_name || owners.label(t.owner_tier)}
                  </span>
                  {/* Ours or theirs — the question the whole table exists to
                      answer, and it has to keep working for an owner a tenant
                      added after this screen was written (14400). */}
                  {t.is_internal ? (
                    <Pill tone="mute">{tr("Ours")}</Pill>
                  ) : (
                    <Pill tone="blue">{tr("Third Party")}</Pill>
                  )}
                  {t.owner_tier === worst.owner_tier && (
                    <Pill tone="bad">{tr("Most Time Lost")}</Pill>
                  )}
                </div>
              </TD>
              <TD className="num text-right">{num(t.slips)}</TD>
              <TD className="num text-right">{asDuration(t.total_hours)}</TD>
              <TD className="num text-right">{asDuration(t.avg_hours)}</TD>
              <TD className="num text-right">
                {t.excused > 0 ? (
                  <span title={tr("Force majeure: recorded alongside the measured delay, never subtracted from it")}>
                    {asDuration(t.excused_hours)} ({t.excused})
                  </span>
                ) : null}
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>

      <div>
        <h3 className="mb-2 text-sm font-medium text-foreground">
          {tr("Where the time goes")}
        </h3>
        <p className="micro mb-2">
          {tr("The stages behind each tier's number, so a scorecard entry can be explained rather than just asserted.")}
        </p>
        <Table>
          <THead>
            <TR>
              <TH>{tr("Stage")}</TH>
              <TH>{tr("Service")}</TH>
              <TH>{tr("Owner")}</TH>
              <TH className="text-right">{tr("Times Late")}</TH>
              <TH className="text-right">{tr("Average")}</TH>
              <TH className="text-right">{tr("Total")}</TH>
            </TR>
          </THead>
          <TBody>
            {stages.map((s) => (
              <TR key={s.code + s.owner_tier + (s.service_en || "")}>
                <TD>{stageLabel(s.label, s.label_en) || s.code}</TD>
                <TD className="micro">{readerName(s.service_en, s.service_fr)}</TD>
                <TD className="micro">
                  {s.owner_name || owners.label(s.owner_tier)}
                </TD>
                <TD className="num text-right">{num(s.slips)}</TD>
                <TD className="num text-right">{asDuration(s.avg_hours)}</TD>
                <TD className="num text-right">{asDuration(s.total_hours)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </div>
    </div>
  );
}
