/**
 * Milestone template editor — the screen a forwarder writes their operating
 * procedure in.
 *
 * WHAT CHANGED, and why the old version could not stay. It edited four fields
 * per stage (code, two labels, an offset in days) and offered three five-stage
 * presets. The engine now schedules on WEIGHTS over a working-time horizon,
 * with per-stage compression floors, an owner tier that delay is attributed to,
 * an anchor, and a locked SLA date — none of which were reachable from the UI.
 * A tenant could see the shipped 14-stage chain and not change the one number
 * (weight) that decides when anything is due.
 *
 * THE SHAPE. One row per stage: sequence, code, BOTH labels, weight, owner, and
 * the flags as icons. Expanding a row reveals the rest (floor, evidence,
 * auto-advance, segment/cadence). Fourteen rows of ten fields laid out flat is a
 * wall; the summary line is what a user scans, and the detail is what they
 * occasionally edit.
 *
 * BOTH NAMES ARE ON THE ROW, AND THE DIALOG IS FULL WIDTH (meeting 7, 1 Oct 2026,
 * 01:38:25 and 01:55:13). The English label used to live behind the ▸ expander,
 * which the owner found live in front of the tenant: "It doesn't give you the
 * possibility of changing the English name. It gives you just the French name. So
 * ensure that when we are creating it permits us change both English and French
 * names. That's something we should take note of. It's a gap in the UI." And then:
 * "we make this model a bit larger so it can accommodate all of that … if the
 * model can cover probably full width … we can see the full English name, full
 * French name. We see this code here." A field one click out of sight is a field
 * a bilingual tenant does not fill in, and an unfilled English label is what an
 * English-reading desk then reads a French stage name from.
 *
 * THE OWNER COMES FROM A REGISTRY, NOT AN ENUM (01:57:20). The five values were
 * hardcoded; they are now the tenant's `milestone_owner` rows, and the gear beside
 * the dropdown opens the registry where you noticed it was missing a party.
 *
 * THE WEIGHT METER IS THE POINT. Weights are a share of the horizon and must
 * sum to 100 PER SEGMENT — a segment summing to 97 silently shortens every
 * forecast on that service by 3%, forever, with no error anywhere. So the sum
 * is shown live, per segment, and publishing is blocked until it balances.
 * That is the one invariant a user cannot be trusted to hold in their head
 * while dragging fourteen numbers around.
 *
 * WEIGHTS ARE SHOWN IN DAYS AS WELL AS PERCENT. A weight only means something
 * against the service's horizon, and repartitioning after a delete (01:58:19:
 * "you need to come and repartition the weight so that it's fully 100%") is
 * otherwise mental arithmetic over a number nobody has in front of them.
 *
 * DRIFT, NOT LOCK-IN. Stages ship as system defaults (9091) and are ordinary
 * editable rows. The header says how far the current chain has drifted from
 * what shipped, and "Restore the default" puts it back — the financial
 * dictionary's contract, applied to milestones.
 */
import * as React from "react";
import { fileClosing } from "@shared";
import { localName, tr, tv } from "@/lib/i18n";
import { useConfirm } from "@/components/ui/use-confirm";
import { docTypeLabel } from "@/features/vault/signature-vocab";
import { listDictRefs } from "@/lib/masterdata-api";
import { CHAIN_SEGMENTS, segmentLabel, stageEventLabel } from "./service-type-labels";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { Checkbox } from "@/components/ui/checkbox";
import { errMsg, useResource } from "@/lib/use-resource";
import * as api from "@/lib/operations-api";
import { useMilestoneOwners } from "@/lib/milestone-owners";
import { MilestoneOwnersDialog } from "./milestone-owners-dialog";

/** A stage row in the editor. Numbers are strings while being typed. */
type Row = {
  code: string;
  label_fr: string;
  label_en: string;
  weight: string;
  min_duration_hours: string;
  owner_tier: api.OwnerTier;
  is_anchor: boolean;
  is_target_lock: boolean;
  is_client_visible: boolean;
  is_optional: boolean;
  chain_segment: string;
  cadence: string;
  required_evidence_doc_type: string;
  auto_advance_on_event: string;
  /** Not edited here, but carried through a republish: the clearance clock
   *  (12754) reads them, and dropping them stopped the clock on every edit. */
  is_clearance_start: boolean;
  is_clearance_end: boolean;
};

const BLANK: Row = {
  code: "",
  label_fr: "",
  label_en: "",
  weight: "0",
  min_duration_hours: "0",
  owner_tier: "INTERNAL",
  is_anchor: false,
  is_target_lock: false,
  is_client_visible: true,
  is_optional: false,
  chain_segment: "MAIN",
  cadence: "",
  required_evidence_doc_type: "",
  auto_advance_on_event: "",
  is_clearance_start: false,
  is_clearance_end: false,
};

/** Bounds mirror milestone.validator.js and the 0650 trigger. */
const MIN_STAGES = 3;
const MAX_STAGES = 15;

const toRow = (s: api.MilestoneStage): Row => ({
  code: s.code || "",
  label_fr: s.label_fr || "",
  label_en: s.label_en || "",
  weight: String(s.weight ?? 0),
  min_duration_hours: String(s.min_duration_hours ?? 0),
  owner_tier: (s.owner_tier as api.OwnerTier) || "INTERNAL",
  is_anchor: !!s.is_anchor,
  is_target_lock: !!s.is_target_lock,
  is_client_visible: s.is_client_visible !== false,
  is_optional: !!s.is_optional,
  chain_segment: s.chain_segment || "MAIN",
  cadence: s.cadence || "",
  required_evidence_doc_type: s.required_evidence_doc_type || "",
  auto_advance_on_event: s.auto_advance_on_event || "",
  is_clearance_start: !!s.is_clearance_start,
  is_clearance_end: !!s.is_clearance_end,
});

/** Weight totals per chain segment — the invariant publishing is gated on. */
function segmentTotals(rows: Row[]) {
  const out = new Map<string, number>();
  for (const r of rows) {
    const seg = r.chain_segment || "MAIN";
    out.set(seg, (out.get(seg) || 0) + (Number(r.weight) || 0));
  }
  return [...out.entries()];
}

/**
 * What a weight means in days, against the service's own horizon.
 *
 * Returns null when the service has no duration (nothing honest to show) and for
 * a STEADY segment, which runs on cadence and never enters the horizon maths. The
 * figure is deliberately approximate — the real schedule runs on a working
 * calendar and per-stage floors (milestone.schedule) — so it is rendered with ≈
 * and never presented as the date anything is due.
 */
function weightDays(svc: api.ServiceType, weight: string, segment: string): number | null {
  if (segment === "STEADY") return null;
  const total = Number(svc.default_duration_days || 0);
  if (!(total > 0)) return null;
  const w = Number(weight) || 0;
  if (w <= 0) return null;
  return Math.round(((total * w) / 100) * 10) / 10;
}

/** The unit `default_duration_days` is counted in, for the preview's wording. */
const durationUnit = (svc: api.ServiceType) =>
  svc.duration_basis === "MONTHS" ? "months" : "days";

/** A segment is balanced at 100, except cadence-driven STEADY which carries none. */
const segmentOk = (seg: string, total: number) =>
  seg === "STEADY" ? total === 0 : total === 100;

/** How far this chain has moved from what shipped — counted, not guessed. */
function driftCount(rows: Row[], shipped: api.MilestoneStage[]) {
  if (!shipped.length) return 0;
  const byCode = new Map(shipped.map((s) => [s.code, s]));
  let n = 0;
  if (rows.length !== shipped.length)
    n += Math.abs(rows.length - shipped.length);
  for (const r of rows) {
    const s = byCode.get(r.code);
    if (!s) {
      n += 1;
      continue;
    }
    if (
      (s.label_fr || "") !== r.label_fr ||
      (s.label_en || "") !== r.label_en ||
      String(s.weight ?? 0) !== r.weight ||
      String(s.min_duration_hours ?? 0) !== r.min_duration_hours ||
      (s.owner_tier || "INTERNAL") !== r.owner_tier ||
      !!s.is_target_lock !== r.is_target_lock ||
      !!s.is_anchor !== r.is_anchor
    )
      n += 1;
  }
  return n;
}

export function TemplateForm({
  svc,
  onClose,
  onSaved,
  initial,
}: {
  svc: api.ServiceType;
  onClose: () => void;
  onSaved: () => void;
  /**
   * Stages to seed the editor from. When given — "Edit chain" on an existing
   * template — the editor starts from THAT version, so re-publishing a chain
   * does not silently revert it to the shipped default. Omitted for a first
   * template, which starts from what shipped.
   */
  initial?: api.MilestoneStage[];
}) {
  const shipped = useResource(
    () => api.milestoneSystemDefault(svc.service_type_id),
    [svc.service_type_id],
  );
  const documentTypes = useResource(() => listDictRefs("DOCUMENT_TYPE"), []);
  const docTypes = (documentTypes.data || []).filter((d) => d.is_active !== false);
  const [rows, setRows] = React.useState<Row[] | null>(null);
  const [open, setOpen] = React.useState<number | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // The owner registry (14400) and the gear that edits it. Nested dialog, same
  // shape as FieldOptionsDialog over the fields tab: the moment you notice the
  // party you need is missing is the moment to add it, not after cancelling out.
  const ownerReg = useMilestoneOwners();
  const [ownersOpen, setOwnersOpen] = React.useState(false);
  const [confirm, confirmDialog] = useConfirm();

  /** Put the shipped chain back, after saying what goes (ST-14). Every change
   *  made in the editor is lost, and nothing on screen can bring it back. */
  async function restoreDefault() {
    const ok = await confirm({
      title: tr("Restore the shipped chain?"),
      body: tr("Every change made in this editor is replaced by the chain that shipped. Nothing is published until you press Publish New Version."),
      confirmLabel: tr("Restore the Default"),
      cancelLabel: tr("Keep My Changes"),
      destructive: true,
    });
    if (ok && shipped.data) setRows(shipped.data.map(toRow));
  }

  // Seed from the current version when editing one; from what shipped when
  // publishing a first template. A tenant editing their chain wants the REAL
  // stages in front of them — either their own, or the 14 that shipped.
  React.useEffect(() => {
    if (rows) return;
    if (initial && initial.length) {
      setRows(initial.map(toRow));
      return;
    }
    if (!shipped.data) return;
    setRows(shipped.data.length ? shipped.data.map(toRow) : [{ ...BLANK }]);
  }, [initial, shipped.data, rows]);

  const list = rows || [];
  const setRow = (i: number, patch: Partial<Row>) =>
    setRows((s) =>
      (s || []).map((r, ix) => (ix === i ? { ...r, ...patch } : r)),
    );
  const addRow = () => setRows((s) => [...(s || []), { ...BLANK }]);
  const removeRow = (i: number) =>
    setRows((s) => (s || []).filter((_, ix) => ix !== i));
  const move = (i: number, by: number) =>
    setRows((s) => {
      const next = [...(s || [])];
      const j = i + by;
      if (j < 0 || j >= next.length) return next;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const totals = segmentTotals(list);
  const balanced = totals.every(([seg, total]) => segmentOk(seg, total));
  const named = list.every((r) => r.code.trim() && r.label_fr.trim());
  const counted = list.length >= MIN_STAGES && list.length <= MAX_STAGES;
  const locks = list.filter((r) => r.is_target_lock).length;
  const drift = driftCount(list, shipped.data || []);

  const canPublish = balanced && named && counted && locks >= 1 && !busy;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.publishMilestoneTemplate({
        service_type_id: svc.service_type_id,
        stages: list.map((s, i) => ({
          stage_seq: i + 1,
          code: s.code.trim().toUpperCase(),
          label_fr: s.label_fr.trim(),
          label_en: s.label_en.trim() || undefined,
          weight: Number(s.weight) || 0,
          min_duration_hours: Number(s.min_duration_hours) || 0,
          owner_tier: s.owner_tier,
          is_anchor: s.is_anchor,
          is_target_lock: s.is_target_lock,
          is_client_visible: s.is_client_visible,
          is_optional: s.is_optional,
          chain_segment: s.chain_segment || "MAIN",
          cadence: (s.cadence || undefined) as api.Cadence | undefined,
          required_evidence_doc_type:
            s.required_evidence_doc_type.trim() || undefined,
          auto_advance_on_event: s.auto_advance_on_event.trim() || undefined,
          is_clearance_start: s.is_clearance_start,
          is_clearance_end: s.is_clearance_end,
        })),
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      /* Full width, not `xl` (max-w-3xl): two labels, a code, a weight and an
         owner on one row do not fit in 768px, which is what pushed the English
         label behind an expander in the first place (meeting 7, 01:55:13). */
      size="wide"
      title={tv("Milestone Chain: {{name}}", { name: svc.name_en || svc.name_fr })}
      description={tr("The stages every new file of this service type starts with. Publishing creates a new active version; files already open keep the stages they were given.")}
      headerRight={
        drift > 0 ? (
          <Pill tone="warn">
            {drift === 1
              ? tr("1 Change from Default")
              : tv("{{count}} Changes from Default", { count: drift })}
          </Pill>
        ) : shipped.data?.length ? (
          <Pill tone="ok">{tr("Matches the Shipped Default")}</Pill>
        ) : null
      }
    >
      {shipped.loading && !rows ? (
        <p className="micro">{tr("Loading the shipped chain…")}</p>
      ) : (
        <form className="space-y-4" onSubmit={submit}>
          {/* The weight meter. Publishing is gated on this, so it leads. */}
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2">
            <span className="micro">{tr("Weight per Segment")}</span>
            {totals.map(([seg, total]) => (
              <Pill key={seg} tone={segmentOk(seg, total) ? "ok" : "bad"}>
                {seg === "MAIN" ? "" : `${segmentLabel(seg)} `}
                {total}
                {seg === "STEADY" ? "" : " / 100"}
              </Pill>
            ))}
            {svc.default_duration_days ? (
              <span className="micro text-muted-foreground">
                {tv("over {{count}} {{unit}}", { count: svc.default_duration_days, unit: tr(durationUnit(svc)) })}
              </span>
            ) : null}
            <span className="ml-auto micro">
              {tv("{{count}} of {{min}} to {{max}} stages", { count: list.length, min: MIN_STAGES, max: MAX_STAGES })}
            </span>
            {/* The configuration button the meeting asked for (01:57:20), beside
                the owners it configures rather than on a settings page nobody is
                on when they notice the gap. */}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setOwnersOpen(true)}
            >
              {tr("Milestone Owners…")}
            </Button>
          </div>

          <div className="space-y-1">
            {list.map((r, i) => (
              <div key={i} className="rounded-lg border border-border">
                {/* Summary line — what a user scans, and now everything a user
                    EDITS: both labels included (meeting 7, 01:38:25). */}
                <div className="grid items-center gap-2 px-2 py-1.5 lg:grid-cols-[auto_2fr_3fr_3fr_auto_auto_auto]">
                  <span className="num micro w-6 text-right">{i + 1}</span>
                  <Input
                    value={r.code}
                    onChange={(e) =>
                      setRow(i, { code: e.target.value.toUpperCase() })
                    }
                    placeholder="VESSEL_ARRIVED"
                    aria-label={tv("Stage {{n}} code", { n: i + 1 })}
                  />
                  <Input
                    value={r.label_fr}
                    onChange={(e) => setRow(i, { label_fr: e.target.value })}
                    placeholder="Navire arrivé"
                    aria-label={tv("Stage {{n}} label (French)", { n: i + 1 })}
                  />
                  {/* Beside the French one, not behind the expander. */}
                  <Input
                    value={r.label_en}
                    onChange={(e) => setRow(i, { label_en: e.target.value })}
                    placeholder="Vessel arrived"
                    aria-label={tv("Stage {{n}} label (English)", { n: i + 1 })}
                  />
                  <div className="flex items-center gap-1">
                    <Input
                      value={r.weight}
                      onChange={(e) =>
                        setRow(i, {
                          weight: e.target.value.replace(/[^0-9]/g, ""),
                        })
                      }
                      className="num w-14"
                      aria-label={tv("Stage {{n}} weight", { n: i + 1 })}
                    />
                    <span className="micro whitespace-nowrap">
                      %
                      {/* What the percentage is, in the unit the operator thinks
                          in. Approximate on purpose — the real dates come off the
                          working calendar and the per-stage floors. */}
                      {(() => {
                        const d = weightDays(svc, r.weight, r.chain_segment);
                        return d === null ? null : (
                          <span className="text-muted-foreground"> ≈{d}</span>
                        );
                      })()}
                    </span>
                  </div>
                  <Select
                    value={r.owner_tier}
                    onChange={(e) =>
                      setRow(i, { owner_tier: e.target.value as api.OwnerTier })
                    }
                    aria-label={tv("Stage {{n}} owner", { n: i + 1 })}
                    className="max-w-[11rem]"
                  >
                    {/* `optionsWith` keeps a stage's stored owner in its own
                        dropdown even after the tenant deactivates it — otherwise
                        editing the weight silently reassigns the owner. */}
                    {ownerReg.optionsWith(r.owner_tier).map((o) => (
                      <option key={o.code} value={o.code}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                  <div className="flex items-center justify-end gap-0.5">
                    {r.is_anchor && <Pill tone="blue">{tr("Anchor")}</Pill>}
                    {r.is_target_lock && <Pill tone="orange">{tr("SLA")}</Pill>}
                    {!r.is_client_visible && <Pill tone="mute">{tr("Internal")}</Pill>}
                    <button
                      type="button"
                      onClick={() => move(i, -1)}
                      disabled={i === 0}
                      aria-label={tv("Move {{stage}} earlier", { stage: r.code || tv("stage {{n}}", { n: i + 1 }) })}
                      className="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={() => move(i, 1)}
                      disabled={i === list.length - 1}
                      aria-label={tv("Move {{stage}} later", { stage: r.code || tv("stage {{n}}", { n: i + 1 }) })}
                      className="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={() => setOpen(open === i ? null : i)}
                      aria-expanded={open === i}
                      aria-label={
                        open === i
                          ? tv("Hide details for {{stage}}", { stage: r.code || tv("stage {{n}}", { n: i + 1 }) })
                          : tv("Show details for {{stage}}", { stage: r.code || tv("stage {{n}}", { n: i + 1 }) })
                      }
                      className="px-1 text-muted-foreground hover:text-foreground"
                    >
                      {open === i ? "▾" : "▸"}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeRow(i)}
                      disabled={list.length <= MIN_STAGES}
                      aria-label={tv("Remove {{stage}}", { stage: r.code || tv("stage {{n}}", { n: i + 1 }) })}
                      className="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                    >
                      ×
                    </button>
                  </div>
                </div>

                {open === i && (
                  <div className="grid gap-3 border-t border-border px-3 py-3 sm:grid-cols-2 lg:grid-cols-3">
                    {/* The English label used to be here. It is on the summary
                        row now — see the header. */}
                    <Field
                      label={tr("Minimum Duration (Hours)")}
                      about={tr("The floor this stage can never be compressed below, however late the file runs.")}
                    >
                      <Input
                        value={r.min_duration_hours}
                        onChange={(e) =>
                          setRow(i, {
                            min_duration_hours: e.target.value.replace(
                              /[^0-9]/g,
                              "",
                            ),
                          })
                        }
                        className="num"
                      />
                    </Field>
                    {/* A select of the four segments (ST-10). Free text let a
                        typo open a fifth segment that then had to total 100 on
                        its own, with a message that did not say why. A stored
                        value outside the four stays visible so it can be fixed. */}
                    <Field
                      label={tr("Segment")}
                      about={tr("Main for a normal chain. Inbound, Steady and Outbound for open-ended services such as warehousing: each totals 100 on its own, and Steady stages run on a cadence and carry no weight.")}
                    >
                      <Select
                        value={r.chain_segment || "MAIN"}
                        onChange={(e) => setRow(i, { chain_segment: e.target.value })}
                      >
                        {(CHAIN_SEGMENTS as readonly string[]).includes(r.chain_segment || "MAIN") ? null : (
                          <option value={r.chain_segment}>{r.chain_segment}</option>
                        )}
                        {CHAIN_SEGMENTS.map((seg) => (
                          <option key={seg} value={seg}>
                            {segmentLabel(seg)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field
                      label={tr("Cadence")}
                      about={tr("Set only for steady-state stages, which run on a rhythm and are never overdue.")}
                    >
                      <Select
                        value={r.cadence}
                        onChange={(e) => setRow(i, { cadence: e.target.value })}
                      >
                        <option value="">{tr("None: scheduled normally")}</option>
                        {api.CADENCES.map((c) => (
                          <option key={c} value={c}>
                            {tr(c.charAt(0) + c.slice(1).toLowerCase())}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    {/* Both were typed as codes, and a code nobody can choose
                        on a document asks for a proof that can never be given
                        (15758). A stored value outside the list stays visible
                        so it can be fixed. */}
                    <Field
                      label={tr("Required Document")}
                      about={tr("This stage is completed with this document, or with a reason why there is none.")}
                    >
                      <Select
                        value={r.required_evidence_doc_type}
                        onChange={(e) => setRow(i, { required_evidence_doc_type: e.target.value })}
                      >
                        <option value="">{tr("None")}</option>
                        {r.required_evidence_doc_type && !docTypes.some((d) => d.code === r.required_evidence_doc_type) ? (
                          <option value={r.required_evidence_doc_type}>{tr(docTypeLabel(r.required_evidence_doc_type))}</option>
                        ) : null}
                        {docTypes.map((d) => (
                          <option key={d.code} value={d.code}>
                            {localName(d.name_en, d.name_fr) || d.code}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field
                      label={tr("Completed Automatically When")}
                      about={tr("What completes this stage by itself. Somebody can still complete it by hand, except the one that closes with the file.")}
                    >
                      <Select
                        value={r.auto_advance_on_event}
                        onChange={(e) => setRow(i, { auto_advance_on_event: e.target.value })}
                      >
                        <option value="">{tr("Never: somebody completes it")}</option>
                        {r.auto_advance_on_event && !(fileClosing.STAGE_EVENTS as readonly string[]).includes(r.auto_advance_on_event) ? (
                          <option value={r.auto_advance_on_event}>{r.auto_advance_on_event}</option>
                        ) : null}
                        {fileClosing.STAGE_EVENTS.map((event) => (
                          <option key={event} value={event}>
                            {stageEventLabel(event)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <div className="space-y-2 sm:col-span-2 lg:col-span-3">
                      <Checkbox
                        checked={r.is_anchor}
                        onCheckedChange={(v) => setRow(i, { is_anchor: v })}
                        label={tr("Anchor: the schedule stays provisional until this happens")}
                      />
                      <Checkbox
                        checked={r.is_target_lock}
                        onCheckedChange={(v) =>
                          setRow(i, { is_target_lock: v })
                        }
                        label={tr("SLA date. Hold this commitment and compress what remains instead of moving it")}
                      />
                      <Checkbox
                        checked={r.is_client_visible}
                        onCheckedChange={(v) =>
                          setRow(i, { is_client_visible: v })
                        }
                        label={tr("Visible to the client on the portal")}
                      />
                      <Checkbox
                        checked={r.is_optional}
                        onCheckedChange={(v) => setRow(i, { is_optional: v })}
                        label={tr("Optional. May be skipped without blocking the chain")}
                      />
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={addRow}
              disabled={list.length >= MAX_STAGES}
            >
              {tr("Add Stage")}
            </Button>
            {shipped.data?.length ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void restoreDefault()}
                disabled={drift === 0}
              >
                {tr("Restore the Default")}
              </Button>
            ) : null}
          </div>

          {/* Why publishing is blocked, said plainly rather than as a dead button. */}
          {!canPublish && (
            <ul className="space-y-1 micro">
              {!balanced && (
                <li>
                  {tv("The weights in each segment must total 100: {{segments}}. A weight is the share of the file's time a stage gets.", {
                    segments: totals
                      .filter(([seg, total]) => !segmentOk(seg, total))
                      .map(([seg, total]) => `${segmentLabel(seg)} ${tv("is at {{total}}", { total })}`)
                      .join(", "),
                  })}
                </li>
              )}
              {!named && <li>{tr("Every stage needs a code and a French label.")}</li>}
              {!counted && (
                <li>
                  {tv("A chain must have between {{min}} and {{max}} stages.", { min: MIN_STAGES, max: MAX_STAGES })}
                </li>
              )}
              {locks === 0 && (
                <li>
                  {tr("Mark one stage as the SLA date, so there is a commitment to protect.")}
                </li>
              )}
            </ul>
          )}

          <MilestoneOwnersDialog
            open={ownersOpen}
            onClose={() => setOwnersOpen(false)}
            onChanged={ownerReg.reload}
          />
          {confirmDialog}

          {error && <p className="text-sm text-[rgb(var(--bad))]">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {tr("Cancel")}
            </Button>
            <Button type="submit" loading={busy} disabled={!canPublish}>
              {tr("Publish New Version")}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
