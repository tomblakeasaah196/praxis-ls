/**
 * Service type 360° — the right pane of the master-data service-types screen.
 *
 * One rich view over the `/service-types/:id/360` aggregation. Header carries
 * the service's identity and lifecycle actions, a slim KPI strip summarises
 * every collection below, and tabs unpack them:
 *
 *   Overview        — readiness checklist + inline-edit for the display name.
 *   Milestones      — every template version with stages inlined; publish new
 *                     version reuses the same form used by the create screen.
 *   Dictionary      — the TIER MATRIX. Every dictionary line scoped to this
 *                     service with an inline Basic/Advanced/Full control, a
 *                     search to add another, and a cumulative count of what
 *                     each bundle loads. Plus a collapsible "also applicable to
 *                     any service" section. Rows deep-link to the dictionary.
 *   Dossiers        — 25 most-recent files of this type with client / status /
 *                     milestone progress. Row → /operations/files?focus=<id>.
 *   Commercial      — eleven money blocks under Sell / Bill / Spend, each
 *                     paged server-side at 25, plus a six-tile KPI strip.
 *                     Lives in service-type-commercial-tab.tsx and fetches its
 *                     own data; each block is gated on the module that owns
 *                     it, so a refusal reads as one rather than as an empty
 *                     table.
 *   Automation & AI — the two AI reads + a note on the auto-instantiation
 *                     handler; a deep link to the RBAC matrix filtered by MOD-79.
 *
 * DEEP-LINKS. Rows send the user to the module that owns them, not into a
 * modal stacked over this one; the target modules already know how to focus a
 * row from `?focus=<id>` (party-360.tsx:41 documents the convention). Money
 * rendering trusts `money.masked` from the server — never re-computed here.
 */
import { AccessLink } from "@/components/ui/access-link";
import { useCan, useCanOpenRoute, useHoldsModule } from "@/lib/route-access";
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { useConfirm } from "@/components/ui/use-confirm";
import { InfoHint } from "@/components/ui/info-hint";
import { ResponsiveList, RecordCard } from "@/components/ui/responsive-list";
import { useBaseCurrency } from "@/lib/use-base-currency";
import {
  dictionaryCategoryLabel,
  fileStatusLabel,
  segmentLabel,
  territoryLabel,
} from "./service-type-labels";
import { stageLabel } from "@/lib/stage-name";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Stat } from "@/components/ui/stat";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { SectionTabs } from "@/components/ui/section-tabs";
import { InlineEdit } from "@/components/ui/inline-edit";
import { useToast } from "@/components/ui/toast";
import { useMilestoneOwners } from "@/lib/milestone-owners";
import { useResource } from "@/lib/use-resource";
import { useUrlTab } from "@/lib/use-url-tab";
import { useRowAction } from "@/lib/use-action";
import { DictionaryFinder } from "@/components/dictionary-finder";
import { Checkbox } from "@/components/ui/checkbox";
import { money, num, dateFmt } from "@/lib/format";
import * as api from "@/lib/operations-api";
import { incoterms, serviceScope } from "@shared";
import { Select as NativeSelect } from "@/components/ui/modal";
import { cardLabel, flowLabel, incotermLabel } from "@/lib/quote-request-api";
import { ServiceTypeAssumptions } from "./service-type-assumptions";
import { useLiveOnly } from "./service-types-live";
// The shipment/service-detail form (0660) — which fields a file of this
// service type captures, and therefore what every document about it prints.
import { ServiceTypeFieldsTab } from "./service-type-fields-tab";
// Website tab (PR2) — ninth tab, only when the `website` feature is on.
import { ServiceTypeWebTab } from "./service-type-web-tab";
// Commercial: eleven money blocks, each paged server-side, under three
// sub-tabs. Its own file because it fetches its own data — none of it rides
// the /360 payload any more. See service-type-commercial-tab.tsx.
import { ServiceTypeCommercialTab } from "./service-type-commercial-tab";
import { reportActionError } from "@/lib/action-error";
import { tenant, ApiError } from "@/lib/api-client";

/* ── Local building blocks (mirroring party-360's MiniTable / Th / Td) ───── */

function MiniTable({
  head,
  children,
  empty,
  emptyLabel,
}: {
  head: React.ReactNode;
  children: React.ReactNode;
  empty: boolean;
  emptyLabel?: string;
}) {
  if (empty)
    return (
      <div className="px-3 py-6 text-center micro">
        {emptyLabel ?? tr("Nothing here yet.")}
      </div>
    );
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-muted-foreground">
          <tr>{head}</tr>
        </thead>
        <tbody className="divide-y divide-border">{children}</tbody>
      </table>
    </div>
  );
}
const Th = ({ children, r }: { children?: React.ReactNode; r?: boolean }) => (
  <th className={`px-3 py-2 font-medium ${r ? "text-right" : "text-left"}`}>
    {children}
  </th>
);
const Td = ({ children, r }: { children?: React.ReactNode; r?: boolean }) => (
  <td className={`px-3 py-1.5 ${r ? "text-right num" : ""}`}>{children}</td>
);

/** A plain link cell — deep-links keep the target module authoritative rather
 *  than pop the row's detail over this dossier. */
function DeepLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  const navigate = useNavigate();
  // The reference is a fact about the row and is always shown. It opens its
  // record only for someone who can open that module.
  const canOpen = useCanOpenRoute();
  if (!canOpen(href)) return <>{children}</>;
  return (
    <button
      type="button"
      className="text-primary-ink underline underline-offset-2 hover:opacity-80 focus-visible:outline-none"
      onClick={() => navigate(href)}
    >
      {children}
    </button>
  );
}

/* ── Tabs ────────────────────────────────────────────────────────────────── */

// "Details" sits directly after Milestones: the two are the same kind of
// per-service-type definition (a versioned template with one live version),
// and a manager setting up a service works through them together.
//
// "Website" is the ninth tab (guide §3.1) and is appended only when the
// tenant's `website` feature is on — see `useWebsiteFeature` below. The base
// eight stay fixed so a flag-off tenant keeps the same tab order.
const BASE_TABS = [
  "Overview",
  "Milestones",
  "Details",
  "Assumptions",
  "Dictionary",
  "Files",
  "Commercial",
  "Automation",
] as const;
type BaseTab = (typeof BASE_TABS)[number];
type Tab = BaseTab | "Website";

/**
 * Is the tenant website package switched on?
 *
 * The admin `/service-types/:id/web` routes ride the service-type router's
 * `operations` feature gate, so they answer even when `website` is off. The
 * public router is what carries `feature: "website"`. Probing the feature-gated
 * public route is the only client-visible signal until the auth session
 * surfaces `website`: hide the tab ONLY on `FEATURE_DISABLED`; anything else
 * (empty 200 list, 429, non-feature 403, network blip) keeps the tab visible so
 * a paid package is never hidden on a transient or an unrelated denial.
 */
function useWebsiteFeature(): boolean | null {
  // Tri-state on purpose: `null` is "probe still in flight". The distinction
  // matters since the tab moved into `?tab=` — a deep link arriving as
  // `?tab=Website` must not be reset to Overview merely because the probe has
  // not answered yet; only a definitive FEATURE_DISABLED may do that.
  const [on, setOn] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    let live = true;
    tenant("/public/services", { auth: false })
      .then(() => {
        if (live) setOn(true);
      })
      .catch((e: unknown) => {
        if (!live) return;
        // Hide ONLY when the feature gate itself refused. A bare 403 without
        // FEATURE_DISABLED must not hide a paid tab.
        if (e instanceof ApiError && e.code === "FEATURE_DISABLED") {
          setOn(false);
        } else {
          setOn(true);
        }
      });
    return () => {
      live = false;
    };
  }, []);
  return on;
}

const DOSSIER_TONE: Record<string, "ok" | "warn" | "mute" | "blue"> = {
  OPEN: "blue",
  IN_PROGRESS: "warn",
  COMPLETED: "ok",
  CANCELLED: "mute",
};
const CATEGORY_TONE: Record<string, "ok" | "warn" | "mute" | "blue" | "bad"> = {
  service: "ok",
  disbursement: "blue",
  overhead: "mute",
  asset: "warn",
  other: "mute",
};

/** The live version's stages in the editor's shape, so "Publish New Version"
 *  starts from the chain the company has, not the shipped one (ST-01). */
function activeStages(
  templates: api.ServiceTypeDossier["templates"],
): api.MilestoneStage[] | undefined {
  const live = templates.find((t) => t.is_active);
  if (!live || !live.stages.length) return undefined;
  return live.stages.map((s) => ({
    ...s,
    stage_seq: Number(s.stage_seq),
    is_anchor: s.is_anchor ?? undefined,
    is_target_lock: s.is_target_lock ?? undefined,
    is_client_visible: s.is_client_visible ?? undefined,
    is_optional: s.is_optional ?? undefined,
    is_system: s.is_system ?? undefined,
  }));
}

/* ── Readiness banner ─────────────────────────────────────────────────────── */

function ReadinessBanner({
  readiness,
  onPublishTemplate,
  canPublish,
}: {
  readiness: api.ServiceTypeDossier["readiness"];
  onPublishTemplate: () => void;
  /** POST /milestones/templates is MOD-31 create; the banner still says what is missing without it. */
  canPublish: boolean;
}) {
  // The trap the list screen was built to make visible (0310_operations.sql:7):
  // a service type without an active template silently ships dossiers with no
  // milestone chain. If that's the case, this is the loudest thing on the page.
  if (!readiness.has_active_template) {
    return (
      <div className="rounded-lg border border-warn/40 bg-warn-fill/40 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-sm text-foreground">
            <Pill tone="warn">{tr("No milestone template")}</Pill>
            <span className="text-muted-foreground">
              {tr(
                "New files of this service type ship with no milestone chain until a template is published.",
              )}
            </span>
          </div>
          {canPublish && (
            <Button size="sm" onClick={onPublishTemplate}>
              {tr("Publish First Template")}
            </Button>
          )}
        </div>
      </div>
    );
  }
  // Once the template exists, downgrade to a light checklist so the page reads
  // green rather than screaming — the sub-items still show what's still to do.
  // @prose:keep checklist lines are statements that are true or not yet, read beside a tick, not names
  const items: { ok: boolean; label: string }[] = [
    {
      ok: readiness.has_active_template,
      label: tv("Active milestone template v{{version}}", {
        version: readiness.active_template_version ?? "",
      }),
    },
    {
      ok: readiness.has_dictionary_line,
      label: tr(
        "At least one financial dictionary line scoped to this service",
      ),
    },
    { ok: readiness.ever_used, label: tr("Ever used on a file") },
    // `ever_billed` is null when the caller can't see finance — omit it then
    // rather than imply "no revenue" from a masked view.
    ...(readiness.ever_billed === null
      ? []
      : [
          {
            ok: readiness.ever_billed === true,
            label: tr("Billed on a final invoice"),
          },
        ]),
  ];
  return (
    <div className="rounded-lg border border-[rgb(var(--ok))]/40 bg-[rgb(var(--ok)/0.06)] px-4 py-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Pill tone="ok">{tr("Ready")}</Pill>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
          {items.map((it) => (
            <li key={it.label} className="flex items-center gap-1.5">
              <span
                aria-hidden
                className={
                  it.ok ? "text-[rgb(var(--ok))]" : "text-muted-foreground"
                }
              >
                {it.ok ? "✓" : "○"}
              </span>
              <span>{it.label}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/* ── Files opened before the chain (D6) ───────────────────────────────────── */

/**
 * "Apply to N open files without a chain" (D6, ST-05).
 *
 * A file takes its chain when it is opened, so files opened before the service
 * had one never got it, and nothing gave it to them later. Once a chain exists,
 * this offers it to them. The count is the server's (`stats.files_without_chain`:
 * open and in-progress files only, completed and cancelled ones left alone) and
 * the button is drawn only for a role that may publish a chain (MOD-31 create),
 * the grant the route asks.
 */
function ApplyChainOffer({
  serviceTypeId,
  count,
  version,
  onApplied,
}: {
  serviceTypeId: string;
  count: number;
  version: number | null;
  onApplied: () => void;
}) {
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = React.useState(false);
  async function apply() {
    const ok = await confirm({
      title:
        count === 1
          ? tr("Apply the chain to 1 open file?")
          : tv("Apply the chain to {{count}} open files?", { count }),
      body: tv(
        "Each file gets the stages of version {{version}}, scheduled from the day it was opened. Completed and cancelled files are left alone, and a file that already has a chain is not touched.",
        { version: version ?? "" },
      ),
      confirmLabel: tr("Apply Chain"),
    });
    if (!ok) return;
    setBusy(true);
    try {
      const out = await api.applyMilestonesToOpenFiles(serviceTypeId);
      if (out.failed.length) {
        toast.error(
          tv(
            "The chain was applied to {{applied}} files. These could not take it: {{refs}}",
            {
              applied: out.applied,
              refs: out.failed.map((f) => f.ref).join(", "),
            },
          ),
        );
      } else {
        toast.success(
          out.applied === 1
            ? tr("The chain was applied to 1 file")
            : tv("The chain was applied to {{count}} files", {
                count: out.applied,
              }),
        );
      }
      onApplied();
    } catch (e) {
      reportActionError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warn/40 bg-warn-fill/40 px-4 py-3 text-sm">
      <span className="text-foreground">
        {count === 1
          ? tr("1 open file of this service has no milestone chain.")
          : tv(
              "{{count}} open files of this service have no milestone chain.",
              { count },
            )}
      </span>
      <Button size="sm" loading={busy} onClick={() => void apply()}>
        {count === 1
          ? tr("Apply to 1 Open File Without a Chain")
          : tv("Apply to {{count}} Open Files Without a Chain", { count })}
      </Button>
      {confirmDialog}
    </div>
  );
}

/* ── Header ─────────────────────────────────────────────────────────────── */

function Header({
  st,
  onEdit,
  onArchive,
  onRestore,
  archiving,
  canEdit,
  canArchive,
}: {
  st: api.ServiceType;
  onEdit: () => void;
  onArchive: () => void;
  /** Bring an archived service back (ST-03): PATCH is_active true. */
  onRestore: () => void;
  archiving: boolean;
  /** PATCH /service-types/:id is MOD-79 edit, and so is Restore (it is that PATCH). */
  canEdit: boolean;
  /** DELETE /service-types/:id (the archive) is MOD-79 delete. */
  canArchive: boolean;
}) {
  const mayArchive = canArchive && st.is_active && !st.is_system;
  const mayRestore = canEdit && !st.is_active;
  return (
    <div className="rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {/* h2 (not h3) because PageHeader is the page's only h1 — jumping
                from h1 straight to h3 fails axe's heading-order rule. */}
            <h2 className="truncate text-lg font-semibold text-foreground">
              {st.name_en || st.name_fr}
            </h2>
            <Pill tone={st.is_active ? "ok" : "mute"}>
              {st.is_active ? tr("Active") : tr("Archived")}
            </Pill>
            {st.is_system && <Pill tone="blue">{tr("System")}</Pill>}
            {st.territory && (
              <Pill tone="mute">{territoryLabel(st.territory)}</Pill>
            )}
          </div>
          <p className="mt-1 micro">
            {[
              st.key,
              st.name_en && st.name_fr && st.name_en !== st.name_fr
                ? st.name_fr
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {(canEdit || mayArchive) && (
          <div className="flex flex-wrap gap-2">
            {canEdit && (
              <Button size="sm" variant="ghost" onClick={onEdit}>
                {tr("Edit")}
              </Button>
            )}
            {mayArchive && (
              <Button
                size="sm"
                variant="outline"
                loading={archiving}
                onClick={onArchive}
              >
                {tr("Archive")}
              </Button>
            )}
            {mayRestore && (
              <Button
                size="sm"
                variant="outline"
                loading={archiving}
                onClick={onRestore}
              >
                {tr("Restore")}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Milestones tab ─────────────────────────────────────────────────────── */

/**
 * Weight totals per chain segment, the same invariant the editor gates publishing
 * on (service-type-template-form.segmentTotals). Shown here READ-ONLY so an
 * unbalanced published version — one that silently shortens every forecast on the
 * service — is visible without opening the editor to find out.
 */
function segmentTotals(stages: api.ServiceTypeTemplateStage[]) {
  const out = new Map<string, number>();
  for (const s of stages) {
    const seg = s.chain_segment || "MAIN";
    out.set(seg, (out.get(seg) || 0) + (Number(s.weight) || 0));
  }
  return [...out.entries()];
}
const segmentOk = (seg: string, total: number) =>
  seg === "STEADY" ? total === 0 : total === 100;

function MilestonesTab({
  svc,
  templates,
  onPublish,
  onEditPolicy,
  onRenamed,
}: {
  svc: api.ServiceType;
  templates: api.ServiceTypeDossier["templates"];
  onPublish: () => void;
  onEditPolicy: () => void;
  /** Re-read the dossier after a stage is renamed in place. */
  onRenamed: () => void;
}) {
  const navigate = useNavigate();
  const canOpen = useCanOpenRoute();
  // Templates are the Milestones module (milestone.routes.js, MOD-31): publish is
  // `create`, a stage rename is `edit`. The scheduling policy is a Settings value
  // (PUT /settings/operations/milestone_policy), which is MOD-70 edit.
  const canMilestone = useCan("MOD-31");
  // The chain itself is changed on LIVE only (OPS-01); the policy is a setting,
  // and TEST keeps its own.
  const canChain = useLiveOnly(canMilestone);
  const mayPublish = canChain("create");
  const mayRename = canChain("edit");
  const mayPolicy = canMilestone("edit", "MOD-70");
  const mayOpenMilestones = canOpen("/operations/milestones");
  const owners = useMilestoneOwners();
  const toast = useToast();
  /**
   * Correct a stage's wording on the ACTIVE version without republishing the
   * chain (meeting 7, 01:35:55: "I think I have to make such a way that you can
   * even edit the names directly like you pick a particular line and you edit
   * it"). Labels only — a weight or an owner changes the schedule of files already
   * open, which is what publishing a version exists to control, so those stay in
   * the editor. The toast says how many open files the correction reached, because
   * "did this fix the one on my screen?" is the next question.
   */
  const rename = async (
    stageId: string,
    body: { label_fr?: string; label_en?: string | null },
  ) => {
    const out = await api.renameMilestoneStage(stageId, body);
    const n = out.open_instances_updated ?? 0;
    toast.success(
      n === 0
        ? tr("Renamed")
        : n === 1
          ? tr("Renamed, and updated 1 open file")
          : tv("Renamed, and updated {{count}} open files", { count: n }),
    );
    onRenamed();
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {(mayOpenMilestones || mayPolicy || mayPublish) && (
          <div className="flex flex-wrap items-center gap-2">
            {mayOpenMilestones && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigate("/operations/milestones")}
              >
                {tr("Open in Milestones")}
              </Button>
            )}
            {/* The stages say WHAT happens; the policy says how the schedule
                behaves when reality does not cooperate. They belong together. */}
            {mayPolicy && (
              <Button size="sm" variant="outline" onClick={onEditPolicy}>
                {tr("Scheduling Policy")}
              </Button>
            )}
            {mayPublish && (
              <>
                <Button size="sm" onClick={onPublish}>
                  {templates.some((t) => t.is_active)
                    ? tr("Publish New Version")
                    : tr("Publish First Template")}
                </Button>
                {/* Was a printed line beside the buttons (ST-17). */}
                <InfoHint label={tr("About publishing a version")}>
                  {tr(
                    "A new version applies to files opened after it. Files already open keep the stages they were given.",
                  )}
                </InfoHint>
              </>
            )}
          </div>
        )}
      </div>
      {templates.length === 0 ? (
        <div className="rounded-lg border px-3 py-6 text-center micro">
          {tr(
            "No template versions yet. Publish one to give this service a milestone chain.",
          )}
        </div>
      ) : (
        templates.map((t) => {
          const totals = segmentTotals(t.stages);
          const horizon = Number(svc.default_duration_days || 0);
          return (
            <div key={t.milestone_template_id} className="rounded-lg border">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium text-foreground">
                    {tv("Version {{version}}", { version: t.version })}
                  </span>
                  {t.is_active ? (
                    <Pill tone="ok">{tr("Active")}</Pill>
                  ) : (
                    <Pill tone="mute">{tr("Superseded")}</Pill>
                  )}
                  <span className="micro">
                    {t.stages.length === 1
                      ? tr("1 Stage")
                      : tv("{{count}} Stages", { count: t.stages.length })}
                  </span>
                  {/* The one invariant a published chain can silently violate. */}
                  {totals.map(([seg, total]) => (
                    <Pill key={seg} tone={segmentOk(seg, total) ? "ok" : "bad"}>
                      {seg === "MAIN" ? "" : `${segmentLabel(seg)} `}
                      {total}
                      {seg === "STEADY" ? "" : " / 100"}
                    </Pill>
                  ))}
                </div>
                <span className="micro">
                  {tv("Published {{date}}", { date: dateFmt(t.created_at) })}
                </span>
              </div>
              {t.stages.length === 0 ? (
                <div className="px-3 py-4 micro">
                  {tr("No stages on this version.")}
                </div>
              ) : (
                <ResponsiveList
                  items={t.stages}
                  className="p-2"
                  renderItem={(s) => (
                    <RecordCard
                      title={
                        <span>
                          <span className="num mr-1.5 text-muted-foreground">
                            {s.stage_seq}
                          </span>
                          {stageLabel(s.label_fr, s.label_en) || s.code}
                        </span>
                      }
                      subtitle={<span className="font-mono">{s.code}</span>}
                      meta={[
                        [tr("Label (FR)"), s.label_fr],
                        [tr("Label (EN)"), s.label_en || "—"],
                        [tr("Weight"), `${s.weight ?? 0}%`],
                        [tr("Owner"), owners.label(s.owner_tier)],
                        [
                          tr("Offset (Days)"),
                          String(s.default_offset_days ?? 0),
                        ],
                      ]}
                    >
                      {t.is_active && s.stage_id && mayRename ? (
                        <div className="mt-2 space-y-1">
                          <InlineEdit
                            label={tv("{{code}} French label", {
                              code: s.code,
                            })}
                            value={s.label_fr}
                            required
                            onSave={(next) =>
                              rename(s.stage_id as string, { label_fr: next })
                            }
                          />
                          <InlineEdit
                            label={tv("{{code}} English label", {
                              code: s.code,
                            })}
                            value={s.label_en || ""}
                            placeholder={tr("Add the English name")}
                            onSave={(next) =>
                              rename(s.stage_id as string, {
                                label_en: next.trim() || null,
                              })
                            }
                          />
                        </div>
                      ) : null}
                    </RecordCard>
                  )}
                >
                  <MiniTable
                    empty={false}
                    head={
                      <>
                        <Th>{tr("Seq")}</Th>
                        <Th>{tr("Code")}</Th>
                        <Th>{tr("Label (FR)")}</Th>
                        <Th>{tr("Label (EN)")}</Th>
                        {/* The two columns the meeting was actually about and this
                          table did not show: what share of the file's time a stage
                          gets, and who we are waiting on for it. */}
                        <Th r>{tr("Weight")}</Th>
                        <Th>{tr("Owner")}</Th>
                        <Th r>{tr("Offset (Days)")}</Th>
                      </>
                    }
                  >
                    {t.stages.map((s) => (
                      <tr key={s.stage_id}>
                        <Td>{s.stage_seq}</Td>
                        <Td>
                          <span className="font-mono text-xs">{s.code}</span>
                        </Td>
                        {/* Editable in place on the ACTIVE version only: a
                          superseded version's wording is history. */}
                        <Td>
                          {t.is_active && s.stage_id && mayRename ? (
                            <InlineEdit
                              label={tv("{{code}} French label", {
                                code: s.code,
                              })}
                              value={s.label_fr}
                              required
                              onSave={(next) =>
                                rename(s.stage_id as string, { label_fr: next })
                              }
                            />
                          ) : (
                            s.label_fr
                          )}
                        </Td>
                        <Td>
                          {t.is_active && s.stage_id && mayRename ? (
                            <InlineEdit
                              label={tv("{{code}} English label", {
                                code: s.code,
                              })}
                              value={s.label_en || ""}
                              placeholder={tr("Add the English name")}
                              onSave={(next) =>
                                rename(s.stage_id as string, {
                                  label_en: next.trim() || null,
                                })
                              }
                            />
                          ) : (
                            s.label_en || "—"
                          )}
                        </Td>
                        <Td r>
                          {s.weight ?? 0}%
                          {horizon > 0 &&
                          (s.weight ?? 0) > 0 &&
                          s.chain_segment !== "STEADY" ? (
                            <span className="micro text-muted-foreground">
                              {" "}
                              ≈
                              {Math.round(
                                ((horizon * (s.weight ?? 0)) / 100) * 10,
                              ) / 10}
                            </span>
                          ) : null}
                        </Td>
                        <Td>{owners.label(s.owner_tier)}</Td>
                        <Td r>{s.default_offset_days}</Td>
                      </tr>
                    ))}
                  </MiniTable>
                </ResponsiveList>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}

/* ── Dictionary tab — core or more charges ─────────────────────────────── */

/**
 * ONE TICK, NOT THREE TIERS (tenant review "meeting 5", 01:40:51 → 01:42:48).
 * Basic / Advanced / Full on every line was the configuration burden the tenant
 * objected to. A line is either CORE for this service — Suggest charges offers
 * it ticked — or it is one of the service's other charges, offered unticked
 * under "More charges". Stored as the existing tier column: BASIC = core,
 * anything else = more charges, so no mapping changed meaning.
 *
 * Set inline, no modal: configuring a service means sweeping thirty lines, and a
 * dialog per line turns a two-minute job into a twenty-minute one.
 */
function CoreToggle({
  value,
  busy,
  label,
  onChange,
}: {
  value: api.Tier;
  busy: boolean;
  label: string;
  onChange: (t: api.Tier) => void;
}) {
  return (
    <Checkbox
      checked={value === "BASIC"}
      disabled={busy}
      onCheckedChange={(on) => onChange(on ? "BASIC" : "FULL")}
      label={
        <span className="text-xs">
          {tr("Core")}
          <span className="sr-only">: {label}</span>
        </span>
      }
    />
  );
}

function DictionaryTab({
  scoped,
  generic,
  serviceKey,
  serviceTypeId,
  reload,
}: {
  scoped: api.ServiceTypeDictionaryItem[];
  generic: api.ServiceTypeDictionaryItem[];
  serviceKey: string;
  serviceTypeId: string;
  reload: () => void;
}) {
  const [showGeneric, setShowGeneric] = React.useState(false);
  const act = useRowAction();
  // Tiering, adding and removing a line are PUT/DELETE /service-types/:id/dictionary/:itemId:
  // MOD-79 edit (service_type.routes.js). A reader sees the tier, not the controls.
  const mayEdit = useCan("MOD-79")("edit");
  // ?focus takes the line's id (dictionary-register.ts). A code here opened
  // nothing: the dictionary looked "#D081" up as an id and found no line.
  const dictHref = (id: string) =>
    `/master/financial-dictionary?focus=${encodeURIComponent(id)}`;

  const scopedEmpty = mayEdit
    ? tv(
        "No dictionary line is scoped to {{service}} yet. Use the search above to add one.",
        { service: serviceKey },
      )
    : tv("No dictionary line is scoped to {{service}} yet.", {
        service: serviceKey,
      });

  /** What Suggest charges offers for a file of this type: core ticked, the
   *  rest under "More charges". */
  const counts = React.useMemo(() => {
    const core = scoped.filter((d) => (d.tier || "BASIC") === "BASIC").length;
    return { core, more: scoped.length - core };
  }, [scoped]);

  // `useAction` puts a refusal next to the control rather than swallowing it
  // (lib/use-action.ts); `mayEdit` keeps the control from being offered at all.
  const setTier = (d: api.ServiceTypeDictionaryItem, tier: api.Tier) =>
    act.run(d.dictionary_item_id, () =>
      api
        .setServiceTypeDictionaryTier(serviceTypeId, d.dictionary_item_id, tier)
        .then(reload),
    );

  const [confirm, confirmDialog] = useConfirm();
  /** Take a line off this service, after saying what that changes (ST-14).
   *  The line itself stays in the dictionary for every other service. */
  const unlink = async (d: api.ServiceTypeDictionaryItem) => {
    const ok = await confirm({
      title: tv("Remove {{code}} from this service?", { code: d.code }),
      body: tr(
        "Costings and invoices of this service stop offering it first. The line stays in the dictionary for every other service, and documents already made keep it.",
      ),
      confirmLabel: tr("Remove Line"),
      destructive: true,
    });
    if (!ok) return;
    act.run(d.dictionary_item_id, () =>
      api
        .removeServiceTypeDictionaryTier(serviceTypeId, d.dictionary_item_id)
        .then(reload),
    );
  };

  /**
   * A line picked here is added as one of the service's MORE charges, not as
   * core. Making it core changes what EVERY future costing of this type offers
   * ticked, which is not what "add this line to the service" has to mean —
   * ticking Core is one click away, and the reverse mistake is invisible until
   * someone reads a quote.
   */
  const addLine = (dictionaryItemId: string) => {
    if (!dictionaryItemId) return;
    act.run(dictionaryItemId, () =>
      api
        .setServiceTypeDictionaryTier(serviceTypeId, dictionaryItemId, "FULL")
        .then(reload),
    );
  };

  // State is whether the line is in use (ST-26). It printed "Disbursement"
  // for a débours, which is the Category column's word, and "On" otherwise.
  const statePill = (d: api.ServiceTypeDictionaryItem) =>
    d.is_active === false ? (
      <Pill tone="mute">{tr("Inactive")}</Pill>
    ) : (
      <Pill tone="ok">{tr("Active")}</Pill>
    );
  const removeButton = (d: api.ServiceTypeDictionaryItem) =>
    mayEdit && (
      <button
        type="button"
        disabled={act.busyId === d.dictionary_item_id}
        onClick={() => void unlink(d)}
        aria-label={tv("Remove {{code}} from {{service}}", {
          code: d.code,
          service: serviceKey,
        })}
        className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground disabled:opacity-50"
      >
        {tr("Remove")}
      </button>
    );

  const renderRow =
    (showTier: boolean) => (d: api.ServiceTypeDictionaryItem) => (
      <tr key={d.dictionary_item_id}>
        <Td>
          <DeepLink href={dictHref(d.dictionary_item_id)}>{d.code}</DeepLink>
        </Td>
        <Td>{d.label_en || d.label_fr}</Td>
        {showTier && (
          <Td>
            {mayEdit ? (
              <CoreToggle
                value={(d.tier || "BASIC") as api.Tier}
                busy={act.busyId === d.dictionary_item_id}
                label={d.label_en || d.label_fr || d.code}
                onChange={(t) => setTier(d, t)}
              />
            ) : (d.tier || "BASIC") === "BASIC" ? (
              <Pill tone="ok">{tr("Core")}</Pill>
            ) : (
              "—"
            )}
          </Td>
        )}
        <Td>
          <Pill tone={CATEGORY_TONE[d.category] || "mute"}>
            {dictionaryCategoryLabel(d.category)}
          </Pill>
        </Td>
        <Td>{d.shipping_line || "—"}</Td>
        <Td r>
          {d.default_price != null && d.default_price !== ""
            ? money(d.default_price)
            : "—"}
        </Td>
        <Td>{d.currency || "—"}</Td>
        <Td>{statePill(d)}</Td>
        {showTier && mayEdit && <Td>{removeButton(d)}</Td>}
      </tr>
    );

  /** The same line as a card, for a phone (ST-19): the table is nine columns. */
  const renderCard =
    (showTier: boolean) => (d: api.ServiceTypeDictionaryItem) => (
      <RecordCard
        title={<DeepLink href={dictHref(d.dictionary_item_id)}>{d.code}</DeepLink>}
        subtitle={d.label_en || d.label_fr}
        pills={
          <>
            <Pill tone={CATEGORY_TONE[d.category] || "mute"}>
              {dictionaryCategoryLabel(d.category)}
            </Pill>
            {statePill(d)}
          </>
        }
        actions={showTier ? removeButton(d) || undefined : undefined}
        meta={[
          [tr("Shipping Line"), d.shipping_line || "—"],
          [
            tr("Default Price"),
            d.default_price != null && d.default_price !== ""
              ? `${money(d.default_price)} ${d.currency || ""}`.trim()
              : "—",
          ],
        ]}
      >
        {showTier ? (
          <div className="mt-2">
            {mayEdit ? (
              <CoreToggle
                value={(d.tier || "BASIC") as api.Tier}
                busy={act.busyId === d.dictionary_item_id}
                label={d.label_en || d.label_fr || d.code}
                onChange={(t) => setTier(d, t)}
              />
            ) : (d.tier || "BASIC") === "BASIC" ? (
              <Pill tone="ok">{tr("Core")}</Pill>
            ) : null}
          </div>
        ) : null}
      </RecordCard>
    );

  return (
    <div className="space-y-4">
      {/* The paragraph that led this tab is behind the ⓘ now (ST-17), and the
          link draws nothing for a reader who cannot open the dictionary
          (ST-08, rule seven): it stayed on screen as plain text. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5">
          <h3 className="text-sm font-semibold text-foreground">
            {tr("Charges for This Service")}
          </h3>
          <InfoHint label={tr("About charges for this service")}>
            {tr(
              "Costing sheets, margin simulations and invoices of this service offer these lines first. Suggest Charges ticks the core lines and offers the others unticked. A line added here starts unticked: tick Core once it belongs on almost every file of this service.",
            )}
          </InfoHint>
        </span>
        <AccessLink
          to="/master/financial-dictionary"
          className="text-sm text-primary-ink underline underline-offset-2 hover:opacity-80"
        >
          {tr("Open dictionary →")}
        </AccessLink>
      </div>

      {/* What Suggest charges offers for a file of this type. */}
      <div className="grid grid-cols-2 gap-2">
        <Stat label={tr("Core Charges")} value={num(counts.core)} />
        <Stat label={tr("More Charges")} value={num(counts.more)} />
      </div>

      {mayEdit && (
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="min-w-0 flex-1 sm:min-w-[18rem]">
            <div className="micro mb-1">{tr("Add a Line to This Service")}</div>
            <DictionaryFinder
              label={tv("Add a dictionary line to {{service}}", {
                service: serviceKey,
              })}
              placeholder={tr("Search a charge to add…")}
              allowEmpty={false}
              // Mapping adds each fulfilment mode as its own row (F2).
              groupSiblings={false}
              onPick={(id) => addLine(id)}
            />
          </div>
        </div>
      )}

      {act.error && <ErrorState message={act.error} />}

      {confirmDialog}

      <ResponsiveList
        items={scoped}
        renderItem={renderCard(true)}
        empty={<div className="px-3 py-6 text-center micro">{scopedEmpty}</div>}
      >
        <MiniTable
          empty={scoped.length === 0}
          emptyLabel={scopedEmpty}
          head={
            <>
              <Th>{tr("Code")}</Th>
              <Th>{tr("Label")}</Th>
              <Th>{tr("Core")}</Th>
              <Th>{tr("Category")}</Th>
              <Th>{tr("Shipping Line")}</Th>
              <Th r>{tr("Default Price")}</Th>
              <Th>{tr("Currency")}</Th>
              <Th>{tr("State")}</Th>
              {mayEdit && (
                <Th>
                  <span className="sr-only">{tr("Actions")}</span>
                </Th>
              )}
            </>
          }
        >
          {scoped.map(renderRow(true))}
        </MiniTable>
      </ResponsiveList>

      {/* Generic bucket — collapsed by default so the tab reads about THIS
          service, but discoverable because a dossier of this type will surface
          these lines too (dictionary_item.service_type_key IS NULL = "any"). */}
      <div className="rounded-lg border">
        <button
          type="button"
          className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-muted/60"
          onClick={() => setShowGeneric((v) => !v)}
        >
          <span>
            <span className="font-medium text-foreground">
              {tr("Also Applicable to Any Service")}
            </span>
            <span className="ml-2 micro">
              {generic.length === 1
                ? tr("1 Line")
                : tv("{{count}} Lines", { count: generic.length })}
            </span>
          </span>
          <span aria-hidden className="micro">
            {showGeneric ? "▾" : "▸"}
          </span>
        </button>
        {showGeneric && (
          <div className="border-t p-3">
            <ResponsiveList items={generic} renderItem={renderCard(false)}>
              <MiniTable
                empty={generic.length === 0}
                head={
                  <>
                    <Th>{tr("Code")}</Th>
                    <Th>{tr("Label")}</Th>
                    <Th>{tr("Category")}</Th>
                    <Th>{tr("Shipping Line")}</Th>
                    <Th r>{tr("Default Price")}</Th>
                    <Th>{tr("Currency")}</Th>
                    <Th>{tr("State")}</Th>
                  </>
                }
              >
                {generic.map(renderRow(false))}
              </MiniTable>
            </ResponsiveList>
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Dossiers tab ───────────────────────────────────────────────────────── */

function DossiersTab({
  dossiers,
  more,
  stats,
  serviceTypeId,
  masked,
}: {
  dossiers: api.ServiceTypeDossierRow[];
  more: number;
  stats: api.ServiceTypeDossier["stats"];
  serviceTypeId: string;
  /** The reader cannot see finance (`money.masked`): the Billed column is not
   *  drawn at all (ST-06), rather than drawn as a column of dashes. */
  masked: boolean;
}) {
  /** One file's billed figure, in its own currency. A file billed in more than
   *  one currency has no single total, and says so rather than adding them. */
  const billed = (d: api.ServiceTypeDossierRow) =>
    d.billed_mixed
      ? tr("Several currencies")
      : Number(d.billed_ttc) > 0
        ? money(d.billed_ttc ?? 0, d.billed_currency || undefined)
        : "—";
  const stage = (d: api.ServiceTypeDossierRow) =>
    stageLabel(d.current_milestone, d.current_milestone_en) ||
    (d.status !== "COMPLETED" && d.milestone_total === 0 ? (
      <span className="text-warn">{tr("No chain")}</span>
    ) : (
      "—"
    ));
  const fileHref = (d: api.ServiceTypeDossierRow) =>
    `/operations/files?ref=${encodeURIComponent(d.ref)}`;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label={tr("Open")} value={num(stats.dossiers_open)} />
        <Stat
          label={tr("In Progress")}
          value={num(stats.dossiers_in_progress)}
        />
        <Stat label={tr("Completed")} value={num(stats.dossiers_completed)} />
        <Stat
          label={tr("Cancelled")}
          value={num(stats.dossiers_cancelled)}
          tone="warn"
        />
      </div>
      <ResponsiveList
        items={dossiers}
        empty={
          <div className="px-3 py-6 text-center micro">
            {tr(
              "No operations files have ever been opened for this service type.",
            )}
          </div>
        }
        renderItem={(d) => (
          <RecordCard
            title={<DeepLink href={fileHref(d)}>{d.ref}</DeepLink>}
            subtitle={d.client_name || undefined}
            pills={
              <Pill tone={DOSSIER_TONE[d.status] || "mute"}>
                {fileStatusLabel(d.status)}
              </Pill>
            }
            meta={[
              [
                tr("Milestones"),
                d.milestone_total > 0
                  ? `${d.milestone_done}/${d.milestone_total}`
                  : "—",
              ],
              [tr("Current Stage"), stage(d)],
              ...(masked
                ? []
                : [[tr("Billed TTC"), billed(d)] as [string, React.ReactNode]]),
              [tr("Opened"), dateFmt(d.created_at)],
            ]}
          />
        )}
      >
        <MiniTable
          empty={dossiers.length === 0}
          emptyLabel={tr(
            "No operations files have ever been opened for this service type.",
          )}
          head={
            <>
              <Th>{tr("Reference")}</Th>
              <Th>{tr("Client")}</Th>
              <Th>{tr("Status")}</Th>
              <Th>{tr("Milestones")}</Th>
              <Th>{tr("Current Stage")}</Th>
              {!masked && <Th r>{tr("Billed TTC")}</Th>}
              <Th>{tr("Opened")}</Th>
            </>
          }
        >
          {dossiers.map((d) => (
            <tr key={d.dossier_id}>
              <Td>
                <DeepLink href={fileHref(d)}>{d.ref}</DeepLink>
              </Td>
              <Td>{d.client_name || "—"}</Td>
              <Td>
                <Pill tone={DOSSIER_TONE[d.status] || "mute"}>
                  {fileStatusLabel(d.status)}
                </Pill>
              </Td>
              <Td>
                {d.milestone_total > 0
                  ? `${d.milestone_done}/${d.milestone_total}`
                  : "—"}
              </Td>
              <Td>{stage(d)}</Td>
              {!masked && <Td r>{billed(d)}</Td>}
              <Td>{dateFmt(d.created_at)}</Td>
            </tr>
          ))}
        </MiniTable>
      </ResponsiveList>
      {more > 0 && (
        <p className="micro">
          {more === 1
            ? tr("The 25 most recent files are listed. 1 older file is not.")
            : tv(
                "The 25 most recent files are listed. {{count}} older files are not.",
                { count: more },
              )}{" "}
          {/* This service's files, not every file (ST-08), and only for a
              reader who can open Operations Files (rule seven). */}
          <AccessLink
            to={`/operations/files?service_type_id=${encodeURIComponent(serviceTypeId)}`}
            className="text-primary-ink underline underline-offset-2 hover:opacity-80"
          >
            {tr("See all in Operations →")}
          </AccessLink>
        </p>
      )}
    </div>
  );
}

/* ── Overview tab ───────────────────────────────────────────────────────── */

/**
 * Where this service sits on a quote request (meeting 6, PR 2, 14300): its card,
 * edited right here, the flow its territory gives it, and the Incoterms it
 * offers (the full list is edited in the service's form). The same facts the
 * website's and the portal's wizards draw from — a correction here moves the
 * service on both, with no code change.
 */
function QuoteCardPanel({
  st,
  onSaveMode,
  canEdit,
}: {
  st: api.ServiceType;
  onSaveMode: (mode: string) => Promise<void>;
  /** The card is saved with PATCH /service-types/:id: MOD-79 edit. A reader sees it as text. */
  canEdit: boolean;
}) {
  const mode = st.transport_mode || serviceScope.modeFromKey(st.key);
  const flow = serviceScope.flowOf(st.territory);
  const terms = st.incoterms ?? incoterms.defaultsForMode(mode);
  const [busy, setBusy] = React.useState(false);
  return (
    <div className="rounded-xl border bg-card p-4">
      <h3 className="mb-3 text-sm font-semibold text-foreground">
        {tr("On the Quote Form")}
      </h3>
      <dl className="space-y-3 text-sm">
        <div>
          <dt className="micro">{tr("Card")}</dt>
          <dd className="mt-1 max-w-xs">
            {canEdit ? (
              <NativeSelect
                aria-label={tr("Quote form card")}
                value={mode}
                disabled={busy}
                onChange={async (e) => {
                  setBusy(true);
                  try {
                    await onSaveMode(e.target.value);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {serviceScope.MODES.map((m) => (
                  <option key={m} value={m}>
                    {cardLabel(m)}
                  </option>
                ))}
              </NativeSelect>
            ) : (
              <span>{cardLabel(mode)}</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="micro">{tr("Flow")}</dt>
          <dd className="mt-0.5">
            {flow
              ? flowLabel(flow)
              : tr("Shown by its name: its territory names no flow")}
          </dd>
        </div>
        <div>
          <dt className="micro">{tr("Incoterms Offered")}</dt>
          <dd className="mt-1 flex flex-wrap gap-1">
            {terms.length ? (
              terms.map((c) => (
                <span key={c} title={incotermLabel(c)}>
                  <Pill tone="mute">{c}</Pill>
                </span>
              ))
            ) : (
              <span className="text-muted-foreground">
                {tr("None: a request reads “Not applicable”")}
              </span>
            )}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function OverviewTab({
  d,
  onEditName,
  onSaveMode,
  canEdit,
}: {
  d: api.ServiceTypeDossier;
  onEditName: (nextName: string) => Promise<void>;
  onSaveMode: (mode: string) => Promise<void>;
  canEdit: boolean;
}) {
  const st = d.service_type;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-xl border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold text-foreground">
          {tr("Identity")}
        </h3>
        <dl className="space-y-2 text-sm">
          <div>
            <dt className="micro">{tr("Display name")}</dt>
            <dd className="mt-0.5">
              {/* Same inline-edit affordance the list used to carry — descriptive
                  master data, no reversal-not-edit rule to break (nothing posts
                  against the display name). `key` stays modal-only. */}
              {canEdit ? (
                <InlineEdit
                  className="font-medium text-foreground"
                  label={tr("Service name")}
                  required
                  value={st.name_en || st.name_fr}
                  onSave={onEditName}
                />
              ) : (
                <span className="font-medium text-foreground">
                  {st.name_en || st.name_fr}
                </span>
              )}
            </dd>
          </div>
          <div>
            <dt className="micro">{tr("Key")}</dt>
            <dd className="mt-0.5 font-mono text-xs">{st.key}</dd>
          </div>
          <div>
            <dt className="micro">{tr("Territory")}</dt>
            <dd className="mt-0.5">{territoryLabel(st.territory)}</dd>
          </div>
          <div>
            <dt className="micro">{tr("System Row")}</dt>
            <dd className="mt-0.5">
              {st.is_system
                ? tr("Yes: cannot be archived, but can be renamed.")
                : tr("No")}
            </dd>
          </div>
        </dl>
      </div>

      <div className="rounded-xl border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold text-foreground">
          {tr("At a Glance")}
        </h3>
        <div className="grid grid-cols-2 gap-2">
          <Stat label={tr("Files Total")} value={num(d.stats.dossiers_total)} />
          <Stat
            label={tr("Template Versions")}
            value={num(d.stats.template_versions)}
          />
          <Stat
            label={tr("Dictionary Lines")}
            value={num(d.stats.dictionary_items)}
          />
          <Stat
            label={tr("Margin Sims")}
            value={num(d.stats.margin_simulations)}
          />
        </div>
      </div>
      <QuoteCardPanel st={st} onSaveMode={onSaveMode} canEdit={canEdit} />
    </div>
  );
}

/* ── Automation tab ─────────────────────────────────────────────────────── */

/**
 * What runs on its own for this service, in a few words (ST-09).
 *
 * It printed three paragraphs, listed the AI's internal tool names joined by em
 * dashes, and said "anyone who can manage operations files can manage service
 * types", which USR-02 made false: service types have their own permission.
 * Each fact is now one line, with the detail behind its ⓘ.
 */
function AutomationTab({ st }: { st: api.ServiceType }) {
  const rows: {
    term: string;
    value: React.ReactNode;
    about: string;
    aboutLabel: string;
  }[] = [
    {
      term: tr("New Files"),
      value: tr("Start with the active milestone chain"),
      aboutLabel: tr("About new files"),
      about: tr(
        "The active chain is stamped onto each new file of this service type. A file keeps the chain it was given when a new version is published.",
      ),
    },
    {
      term: tr("Praxis AI"),
      value: tr("Reads this service type, changes nothing"),
      aboutLabel: tr("About Praxis AI on service types"),
      about: tr(
        "The assistant can list the service types, read one, and read this page without the money a reader may not see. Service types are changed by a person, here.",
      ),
    },
    {
      term: tr("Permissions"),
      value: (
        <AccessLink
          to="/control/roles"
          className="text-primary-ink underline underline-offset-2 hover:opacity-80"
        >
          {tr("Open roles")}
        </AccessLink>
      ),
      aboutLabel: tr("About permissions on service types"),
      about: tr(
        "Service types have their own permission, given per role, separate from operations files. Publishing a milestone chain is the Milestones permission.",
      ),
    },
  ];
  return (
    <div className="space-y-4">
      <dl className="divide-y rounded-xl border bg-card">
        {rows.map((r) => (
          <div
            key={r.term}
            className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm"
          >
            <dt className="flex w-40 shrink-0 items-center gap-1.5 font-medium text-foreground">
              {r.term}
            </dt>
            <dd className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground">
              {r.value}
              <InfoHint label={r.aboutLabel}>{r.about}</InfoHint>
            </dd>
          </div>
        ))}
      </dl>
      <p className="micro">
        <span className="font-mono">{st.key}</span>
        {st.created_at && (
          <> · {tv("created {{date}}", { date: dateFmt(st.created_at) })}</>
        )}
      </p>
    </div>
  );
}

/* ── Root ───────────────────────────────────────────────────────────────── */

export function ServiceTypeDossier({
  serviceTypeId,
  onEdit,
  onPublishTemplate,
  onEditPolicy,
  onChanged,
}: {
  serviceTypeId: string;
  onEdit: () => void;
  /** Opens the chain editor, seeded with the live version's stages when there
   *  is one (ST-01). */
  onPublishTemplate: (initial?: api.MilestoneStage[]) => void;
  /** Opens the scheduling / SLA policy for THIS service type (⚙ on the tab). */
  onEditPolicy: () => void;
  onChanged?: () => void;
}) {
  const dossier = useResource(
    () => api.getServiceTypeDossier(serviceTypeId),
    [serviceTypeId],
  );
  // service_type.routes.js: every write is MOD-79 `edit` except the archive
  // (DELETE), which is `delete`. The Website tab is the website's permission
  // (MOD-80 Website since D1, 15/12/2026).
  // Publishing a template is MOD-31, asked below.
  // The service, its form and its chain are changed on LIVE only (OPS-01). Its
  // website page, and giving the chain to files already open, are not.
  const can = useCan("MOD-79");
  const canOnLive = useLiveOnly(can);
  const mayEdit = canOnLive("edit");
  const mayEditWebsite = can("edit", "MOD-80");
  const mayPublishTemplate = canOnLive("create", "MOD-31");
  const mayApplyChain = can("create", "MOD-31");
  // Each tab on the grant its own reads ask (ST-07): the Website tab reads
  // MOD-80 and Assumptions reads MOD-31, so offering either without its view
  // opened a tab on a refusal.
  const holds = useHoldsModule();
  const mayViewWebsite = holds("MOD-80");
  const mayViewAssumptions = holds("MOD-31");
  const base = useBaseCurrency();
  const [confirm, confirmDialog] = useConfirm();
  const websiteOn = useWebsiteFeature();
  const tabs = React.useMemo<Tab[]>(
    () => [
      ...BASE_TABS.filter((t) => t !== "Assumptions" || mayViewAssumptions),
      ...(websiteOn && mayViewWebsite ? (["Website"] as const) : []),
    ],
    [websiteOn, mayViewWebsite, mayViewAssumptions],
  );
  // `?tab=` (use-url-tab), not local state: the tab survives a reload and a
  // link can land on it — same house pattern as entity-360. "Overview" is the
  // fallback, so the param is omitted there. The list passed in is the FULL
  // set including "Website": a `?tab=Website` link must resolve while the
  // feature probe is still in flight, and the flag-off case is handled by the
  // effect below rather than by silently reading the param as Overview.
  const [tab, setTab] = useUrlTab<Tab>(
    React.useMemo<Tab[]>(() => [...BASE_TABS, "Website"], []),
    "Overview",
  );
  const [archiving, setArchiving] = React.useState(false);

  // Reset the active tab back to Overview when the selection CHANGES so a
  // switch from a service with milestones to one without does not land on an
  // empty tab (matches party-360's behaviour). Skips the first render: the tab
  // now lives in `?tab=`, and resetting on mount would wipe the very param a
  // deep link or a reload arrived with.
  const prevId = React.useRef(serviceTypeId);
  React.useEffect(() => {
    if (prevId.current === serviceTypeId) return;
    prevId.current = serviceTypeId;
    setTab("Overview");
  }, [serviceTypeId, setTab]);

  // If the flag is definitively OFF while the Website tab is open, fall back
  // to Overview. Strictly `false`, not falsy: while the probe is in flight
  // (`null`) a `?tab=Website` deep link must be allowed to stand, or every
  // reload of that tab would bounce to Overview before the answer arrived.
  React.useEffect(() => {
    if (tab === "Website" && (websiteOn === false || !mayViewWebsite))
      setTab("Overview");
    if (tab === "Assumptions" && !mayViewAssumptions) setTab("Overview");
  }, [tab, websiteOn, mayViewWebsite, mayViewAssumptions, setTab]);

  const reload = () => {
    dossier.reload();
    onChanged?.();
  };

  if (dossier.loading)
    return <LoadingRow label={tr("Loading service type 360…")} />;
  if (dossier.error) return <ErrorState message={dossier.error} />;
  if (!dossier.data)
    return (
      <EmptyState
        title={tr("Not found")}
        hint={tr("This service type could not be loaded.")}
      />
    );

  const d = dossier.data;
  const st = d.service_type;

  /**
   * Archive, after saying what it does (ST-02). It was one press, and in the
   * same transaction it takes the service's website page offline.
   */
  async function archive() {
    const ok = await confirm({
      title: tv("Archive {{name}}?", { name: st.name_en || st.name_fr }),
      body: tr(
        "It is hidden from the pickers, so no new file, costing or quotation can use it. If it has a page on your website, that page is taken offline. Files already opened keep it, and it can be restored.",
      ),
      confirmLabel: tr("Archive Service Type"),
      destructive: true,
    });
    if (!ok) return;
    setArchiving(true);
    try {
      await api.archiveServiceType(serviceTypeId);
      reload();
    } catch (e) {
      reportActionError(e);
    } finally {
      setArchiving(false);
    }
  }

  /**
   * Bring an archived service back (ST-03). Show Archived listed it with no
   * way back; the API always took `is_active: true`. Its website page stays
   * offline: publishing it again is a person's choice, on the Website tab.
   */
  async function restore() {
    setArchiving(true);
    try {
      await api.updateServiceType(serviceTypeId, { is_active: true });
      reload();
    } catch (e) {
      reportActionError(e);
    } finally {
      setArchiving(false);
    }
  }

  async function saveName(next: string) {
    // The list surfaces `name_en` first when present, otherwise `name_fr`. When
    // the row has no EN yet we edit FR instead, so the inline edit renames the
    // thing the user is actually looking at.
    const usingEn = !!st.name_en;
    try {
      await api.updateServiceType(
        serviceTypeId,
        usingEn ? { name_en: next } : { name_fr: next },
      );
      reload();
    } catch (e) {
      reportActionError(e);
      throw e;
    }
  }

  async function saveMode(mode: string) {
    try {
      await api.updateServiceType(serviceTypeId, { transport_mode: mode });
      reload();
      onChanged?.();
    } catch (e) {
      reportActionError(e);
    }
  }

  const templateHint = d.readiness.has_active_template
    ? `v${d.readiness.active_template_version}`
    : undefined;

  return (
    <div className="space-y-4">
      <Header
        st={st}
        onEdit={onEdit}
        onArchive={() => void archive()}
        onRestore={() => void restore()}
        archiving={archiving}
        canEdit={mayEdit}
        canArchive={canOnLive("delete")}
      />
      {confirmDialog}

      <ReadinessBanner
        readiness={d.readiness}
        onPublishTemplate={() => onPublishTemplate(activeStages(d.templates))}
        canPublish={mayPublishTemplate}
      />

      {mayApplyChain &&
        st.is_active &&
        d.readiness.has_active_template &&
        (d.stats.files_without_chain ?? 0) > 0 && (
          <ApplyChainOffer
            serviceTypeId={serviceTypeId}
            count={d.stats.files_without_chain ?? 0}
            version={d.readiness.active_template_version}
            onApplied={reload}
          />
        )}

      {/* KPI strip — same slim divided-row pattern as party-360. */}
      <KpiRow stack>
        <KpiTile
          label={tr("Files")}
          value={num(d.stats.dossiers_total)}
          hint={
            d.stats.dossiers_open + d.stats.dossiers_in_progress > 0
              ? tv("{{count}} live", {
                  count: d.stats.dossiers_open + d.stats.dossiers_in_progress,
                })
              : undefined
          }
          onClick={() => setTab("Files")}
        />
        <KpiTile
          label={tr("Template")}
          value={d.readiness.has_active_template ? tr("Active") : tr("None")}
          hint={templateHint}
          tone={d.readiness.has_active_template ? "ok" : "warn"}
          onClick={() => setTab("Milestones")}
        />
        <KpiTile
          label={tr("Dictionary")}
          value={num(d.stats.dictionary_items)}
          onClick={() => setTab("Dictionary")}
        />
        <KpiTile
          label={tr("Margin Sims")}
          value={num(d.stats.margin_simulations)}
          onClick={() => setTab("Commercial")}
        />
        {/* The company's base currency, not XAF (X-06): a company on XOF read
            "—" here because the XAF row it looked for did not exist. Other
            currencies are on the Commercial tab, never added in. */}
        <KpiTile
          label={
            d.money.masked
              ? tr("Billed")
              : tv("Billed ({{currency}})", { currency: base })
          }
          value={
            d.money.masked
              ? "—"
              : (() => {
                  const row = d.money.billed.find((b) => b.currency === base);
                  return row ? money(row.billed_ttc, base) : "—";
                })()
          }
          hint={d.money.masked ? tr("Restricted") : undefined}
          onClick={() => setTab("Commercial")}
        />
      </KpiRow>

      {/* Tabs — ninth "Website" tab only when the website feature is on. One
          row on a phone: `section-tabs.tsx`. */}
      <SectionTabs
        label={tr("Service type sections")}
        value={tab}
        onChange={setTab}
        sticky
        className="mb-4"
        tabs={tabs.map((t) => ({
          value: t,
          label: tr(t),
        }))}
      />

      {tab === "Overview" && (
        <OverviewTab
          d={d}
          onEditName={saveName}
          onSaveMode={saveMode}
          canEdit={mayEdit}
        />
      )}
      {tab === "Milestones" && (
        <MilestonesTab
          svc={st}
          templates={d.templates}
          onPublish={() => onPublishTemplate(activeStages(d.templates))}
          onEditPolicy={onEditPolicy}
          onRenamed={reload}
        />
      )}
      {/* The chain says WHEN; the register says what those dates depend on.
          Adjacent tabs because a client reads them together. */}
      {tab === "Details" && (
        <ServiceTypeFieldsTab
          serviceTypeId={serviceTypeId}
          containers={
            d.containers || {
              captures_containers: false,
              container_detail_mode: "GROUPED",
            }
          }
          onChanged={reload}
        />
      )}
      {tab === "Assumptions" && mayViewAssumptions && (
        <ServiceTypeAssumptions serviceTypeId={serviceTypeId} />
      )}
      {tab === "Dictionary" && (
        <DictionaryTab
          scoped={d.dictionary_items}
          generic={d.dictionary_items_generic}
          serviceKey={st.key}
          serviceTypeId={st.service_type_id}
          reload={reload}
        />
      )}
      {tab === "Files" && (
        <DossiersTab
          dossiers={d.dossiers}
          more={d.dossiers_more}
          stats={d.stats}
          serviceTypeId={serviceTypeId}
          masked={d.money.masked}
        />
      )}
      {tab === "Commercial" && (
        <ServiceTypeCommercialTab
          serviceTypeId={d.service_type.service_type_id}
        />
      )}
      {tab === "Automation" && <AutomationTab st={st} />}
      {tab === "Website" && websiteOn && mayViewWebsite && (
        <ServiceTypeWebTab
          serviceTypeId={serviceTypeId}
          serviceTypeKey={st.key}
          // When the jump-modal saves name_en, the dossier reloads and this
          // prop changes → the tab re-GETs so readiness.name_en_present ticks.
          serviceTypeNameEn={st.name_en}
          onEditServiceType={mayEdit ? onEdit : undefined}
          canWrite={mayEditWebsite}
        />
      )}
    </div>
  );
}
