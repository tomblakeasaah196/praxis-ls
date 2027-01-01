/**
 * The stages a service opens its files with, changed where they are read (owner,
 * 26/12/2026: "we just go and edit and it edits"). There is no version to publish:
 * each change is saved at once and the next file opens with it. Files already open
 * keep their own stages.
 *
 * The shares are balanced by the rule the server keeps (@shared stageShares), so the
 * total is 100 % whatever is added, changed or taken off.
 */
import * as React from "react";
import { fileClosing, stageShares } from "@shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { Field, Select } from "@/components/ui/modal";
import { InfoHint } from "@/components/ui/info-hint";
import { MoreMenu } from "@/components/ui/more-menu";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { MilestoneOwnersDialog } from "@/features/masterdata/milestone-owners-dialog";
import { durationLabel, segmentLabel, stageEventLabel } from "@/features/masterdata/service-type-labels";
import { useLiveOnly } from "@/features/masterdata/service-types-live";
import { ServiceTypesLiveNote } from "@/features/masterdata/service-types-live-note";
import { num } from "@/lib/format";
import { localName, tr, tv } from "@/lib/i18n";
import { listDictRefs, type DictRef } from "@/lib/masterdata-api";
import { useMilestoneOwners } from "@/lib/milestone-owners";
import * as api from "@/lib/operations-api";
import { useCan } from "@/lib/route-access";
import { errMsg, useResource } from "@/lib/use-resource";
import { StageForm } from "./milestone-stage-form";
import { daysOf, partOf, proofName, shareBeside, stageCode, stageName, startsItsPart } from "./milestone-words";

type Stage = api.MilestoneStage;

/** The database keeps no more for one service (0650). */
const MOST_STAGES = 15;

const nameOf = (s: api.ServiceType) => localName(s.name_en, s.name_fr) || s.key;

/** A document by the name this company gave it, also once it is switched off. */
const paperName = (papers: DictRef[], code: string) => {
  const paper = papers.find((d) => d.code === code);
  return localName(paper?.name_en, paper?.name_fr) || proofName(code);
};

/** What is sent of a stage. Its days are not: they follow from the shares. */
const SENT = [
  "code", "label_fr", "label_en", "weight", "owner_tier", "is_anchor", "is_target_lock", "is_client_visible", "is_optional", "is_before_goods_leave",
  "is_clearance_start", "is_clearance_end", "chain_segment", "cadence", "required_evidence_doc_type", "auto_advance_on_event",
] as const;
const sent = (s: Stage) => Object.fromEntries(SENT.filter((k) => s[k] != null).map((k) => [k, s[k]])) as Stage;
const same = (a: Stage[], b: Stage[]) => JSON.stringify(a.map(sent)) === JSON.stringify(b.map(sent));

export function ServiceStages({ service, onChanged }: { service: api.ServiceType; onChanged?: () => void }) {
  const id = service.service_type_id;
  const can = useCan("MOD-31");
  // PUT /milestones/services/:id/stages is MOD-31 `create`, on LIVE only (OPS-01).
  const mayChange = useLiveOnly(can)("create");
  const mayManageOwners = can("create") || can("edit") || can("delete");
  const every = useResource(() => api.listServiceStages(), []);
  const shipped = useResource(() => api.milestoneSystemDefault(id), [id]);
  const owners = useMilestoneOwners();
  const refs = useResource(() => listDictRefs("DOCUMENT_TYPE", true), []);
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [open, setOpen] = React.useState<{ title: string; stage: Stage | null; at: number; beside?: Stage } | null>(null);
  const [ownersOpen, setOwnersOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  if (every.loading && !every.data) return <SkeletonTable rows={5} cols={4} />;
  if (every.error) return <ErrorState message={every.error} />;

  const lists = every.data || [];
  const stages = lists.find((l) => l.service_type_id === id)?.stages || [];
  const parts = [...new Set(stages.map(partOf))];
  const papers = refs.data || [];
  const original = shipped.data || [];

  async function save(next: Stage[]) {
    try {
      const { open_files_renamed: n } = await api.saveServiceStages(id, { stages: next.map(sent), seen: stages[0]?.stage_id ?? null });
      toast.success(
        !n
          ? tr("Saved. New files start with it.")
          : n === 1
            ? tr("Saved, and the name is corrected on 1 open file.")
            : tv("Saved, and the name is corrected on {{n}} open files.", { n: num(n) }),
      );
      onChanged?.();
    } finally {
      // After a refusal too: somebody else may have changed them.
      every.reload();
    }
  }

  async function run(next: Stage[]) {
    setBusy(true);
    setError(null);
    try {
      await save(next);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  function move(at: number, by: number) {
    const next = [...stages];
    [next[at], next[at + by]] = [next[at + by], next[at]];
    void run(next);
  }

  async function takeOff(stage: Stage) {
    const ok = await confirm({
      title: tv("Take {{stage}} Off This Service?", { stage: stageName(stage) }),
      body: tr("New files open without it, and the other stages share its time. Files already open keep it."),
      confirmLabel: tr("Take It Off"),
      destructive: true,
    });
    if (ok) void run(stageShares.balance(stages.filter((s) => s !== stage)));
  }

  async function goBack() {
    const ok = await confirm({
      title: tr("Go Back to the Original Stages?"),
      body: tr("The stages this service came with replace the ones it has now. Files already open keep theirs."),
      confirmLabel: tr("Use the Original Stages"),
      destructive: true,
    });
    if (ok) void run(original);
  }

  const changed = original.length > 0 && !same(stages, original);
  const count = stages.length === 1 ? tr("1 stage") : tv("{{n}} stages", { n: num(stages.length) });

  return (
    <div className="space-y-3">
      {stages.length > 0 && (
        <div className="flex items-center justify-between gap-2">
          <p className="micro flex items-center gap-1">
            {service.default_duration_days ? tv("{{duration}}, shared by {{stages}}", { duration: durationLabel(service), stages: count }) : count}
            <InfoHint label={tr("About these stages")}>
              {tr("New files of this service open with these stages. Files already open keep their own, and you change those on the file.")}
            </InfoHint>
          </p>
          {((mayChange && changed) || mayManageOwners) && (
            <MoreMenu label={tr("All the Stages")} disabled={busy}>
              {mayManageOwners && <DropdownItem onSelect={() => setOwnersOpen(true)}>{tr("Milestone Owners")}</DropdownItem>}
              {mayChange && changed && <DropdownItem onSelect={() => void goBack()}>{tr("Go Back to the Original Stages")}</DropdownItem>}
            </MoreMenu>
          )}
        </div>
      )}
      {error && <ErrorState message={error} />}

      {stages.length === 0 && (
        <EmptyState
          title={tr("No stages yet")}
          hint={tr("New files of this service open without milestones.")}
          action={mayChange && <FirstStages lists={lists} busy={busy} onAdd={() => setOpen({ title: tr("Add a Stage"), stage: null, at: 0 })} onCopy={(l) => void run(l)} />}
        />
      )}

      <ol className="space-y-1.5">
        {stages.map((s, i) => {
          const name = stageName(s);
          const edit = tv("Edit {{stage}}", { stage: name });
          const days = daysOf(service, stages, s);
          const facts = [
            s.is_target_lock && tr("The date promised to the client"),
            s.is_anchor && (startsItsPart(stages, s) ? tr("This part of the work starts here") : tr("The days to the delivery are counted from here")),
            s.required_evidence_doc_type && tv("Document expected: {{document}}", { document: paperName(papers, s.required_evidence_doc_type) }),
            s.auto_advance_on_event && tv("Completed by itself: {{event}}", { event: stageEventLabel(s.auto_advance_on_event) }),
            s.is_before_goods_leave && tr("Must be done before the goods leave"),
            s.is_optional && tr("Optional"),
            s.cadence && api.cadenceLabel(s.cadence),
          ].filter(Boolean);
          const first = !i || partOf(stages[i - 1]) !== partOf(s);
          const last = i === stages.length - 1 || partOf(stages[i + 1]) !== partOf(s);
          return (
            <React.Fragment key={s.code}>
              {parts.length > 1 && first && <li className="micro pt-2 font-medium">{segmentLabel(partOf(s))}</li>}
              <li className="rounded-md border border-border px-3 py-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-center gap-1.5">
                    <span className="micro num w-5 shrink-0 text-right">{num(i + 1)}</span>
                    <span className="text-sm text-foreground">{name}</span>
                    {s.is_client_visible === false && <Pill tone="mute">{tr("Internal")}</Pill>}
                  </div>
                  <span className="micro num w-10 shrink-0 text-right">{Number(s.weight) > 0 && tv("{{n}} %", { n: num(s.weight) })}</span>
                  <span className="micro w-20 shrink-0">{days !== null && (days === 1 ? tr("≈ 1 day") : tv("≈ {{n}} days", { n: num(days) }))}</span>
                  <span className="micro w-32 shrink-0">{owners.label(s.owner_tier)}</span>
                  {mayChange && (
                    <div className="ml-auto flex items-center gap-1">
                      <Button size="sm" variant="ghost" disabled={busy} aria-label={edit} onClick={() => setOpen({ title: edit, stage: s, at: i })}>
                        {tr("Edit")}
                      </Button>
                      <MoreMenu label={tv("More for {{stage}}", { stage: name })} disabled={busy}>
                        {!first && <DropdownItem onSelect={() => move(i, -1)}>{tr("Move Up")}</DropdownItem>}
                        {!last && <DropdownItem onSelect={() => move(i, 1)}>{tr("Move Down")}</DropdownItem>}
                        {stages.length < MOST_STAGES && (
                          <>
                            <DropdownItem onSelect={() => setOpen({ title: tv("Add a Stage Before {{stage}}", { stage: name }), stage: null, at: i, beside: s })}>
                              {tr("Add a Stage Before")}
                            </DropdownItem>
                            <DropdownItem onSelect={() => setOpen({ title: tv("Add a Stage After {{stage}}", { stage: name }), stage: null, at: i + 1, beside: s })}>
                              {tr("Add a Stage After")}
                            </DropdownItem>
                          </>
                        )}
                        {!s.is_target_lock && (
                          <>
                            <DropdownSeparator />
                            <DropdownItem destructive onSelect={() => void takeOff(s)}>
                              {tr("Take Off This Service")}
                            </DropdownItem>
                          </>
                        )}
                      </MoreMenu>
                    </div>
                  )}
                </div>
                {facts.length > 0 && <p className="micro pl-6">{facts.join(" · ")}</p>}
              </li>
            </React.Fragment>
          );
        })}
      </ol>

      {open && <ServiceStageDialog {...open} stages={stages} papers={papers} onSave={save} onClose={() => setOpen(null)} />}
      <MilestoneOwnersDialog open={ownersOpen} onClose={() => setOwnersOpen(false)} onChanged={owners.reload} />
      {confirmDialog}
    </div>
  );
}

/** A service with none starts from its first stage, or from what another service has. */
function FirstStages({
  lists,
  busy,
  onAdd,
  onCopy,
}: {
  lists: api.MilestoneTemplate[];
  busy: boolean;
  onAdd: () => void;
  onCopy: (stages: Stage[]) => void;
}) {
  const filled = lists.filter((l) => l.stages?.length);
  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <Button size="sm" disabled={busy} onClick={onAdd}>
        {tr("Add a Stage")}
      </Button>
      {filled.length > 0 && (
        <Select
          value=""
          disabled={busy}
          aria-label={tr("Copy the Stages of Another Service")}
          onChange={(e) => onCopy(filled.find((l) => l.milestone_template_id === e.target.value)?.stages || [])}
        >
          <option value="">{tr("Copy another service…")}</option>
          {filled.map((l) => (
            <option key={l.milestone_template_id} value={l.milestone_template_id}>
              {localName(l.service_type_name_en, l.service_type_name_fr) || l.service_type_code || ""}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}

/** One stage of a service: the questions a file's stage asks, and the rules behind More Rules. */
function ServiceStageDialog({
  title,
  stage,
  at,
  beside,
  stages,
  papers,
  onSave,
  onClose,
}: {
  title: string;
  /** The one being changed, or null for a new one at `at`. */
  stage: Stage | null;
  at: number;
  /** The one it is added beside: it is in the same part of the work. */
  beside?: Stage;
  stages: Stage[];
  papers: DictRef[];
  onSave: (next: Stage[]) => Promise<void>;
  onClose: () => void;
}) {
  const start: Stage = stage || {
    code: "",
    label_fr: "",
    owner_tier: "INTERNAL",
    is_client_visible: true,
    // The first one of a service carries its promise until another does.
    is_target_lock: !stages.length,
    chain_segment: beside ? partOf(beside) : "MAIN",
  };
  const [rules, setRules] = React.useState(start);
  const set = (patch: Partial<Stage>) => setRules((r) => ({ ...r, ...patch }));
  const others = stages.filter((s) => s !== stage);
  const { others: sharing, even } = shareBeside(others, rules);

  return (
    <StageForm
      title={title}
      start={{
        fr: start.label_fr,
        en: start.label_en || "",
        owner: start.owner_tier || "INTERNAL",
        share: stage ? Number(stage.weight) || 0 : even,
        visible: start.is_client_visible !== false,
      }}
      others={partOf(rules) === "STEADY" ? 0 : sharing}
      saveLabel={stage ? tr("Save Changes") : tr("Add Stage")}
      extra={<StageRules rules={rules} stages={stages} papers={papers} set={set} />}
      extraDirty={rules !== start && !same([rules], [start])}
      act={({ fr, en, owner, share, visible }) => {
        const next: Stage = {
          ...rules,
          code: stage?.code || stageCode(en || fr, stages.map((s) => s.code)),
          label_fr: fr,
          label_en: en || null,
          owner_tier: owner,
          weight: share,
          is_client_visible: visible,
        };
        // One stage of each part carries the promise.
        const rest = others.map((s) => (next.is_target_lock && partOf(s) === partOf(next) ? { ...s, is_target_lock: false } : s));
        rest.splice(at, 0, next);
        return onSave(stageShares.balance(rest, next));
      }}
      onClose={onClose}
      onDone={() => {}}
    />
  );
}

/** What few stages need: its document, what completes it, and its part in the plan. */
function StageRules({ rules, stages, papers, set }: { rules: Stage; stages: Stage[]; papers: DictRef[]; set: (patch: Partial<Stage>) => void }) {
  const offered = papers.filter((d) => d.is_active !== false);
  const paper = rules.required_evidence_doc_type || "";
  const event = rules.auto_advance_on_event || "";
  const holds = stages.find((s) => s.code === rules.code)?.is_target_lock;
  const inParts = stages.some((s) => partOf(s) !== "MAIN");
  const opens = startsItsPart(stages, rules);
  return (
    <details className="rounded-md border border-border">
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-foreground">{tr("More Rules")}</summary>
      <div className="space-y-4 border-t border-border px-3 py-3">
        <Field label={tr("Required Document")} about={tr("This stage is completed with this document, or with a reason why there is none.")}>
          <Select value={paper} onChange={(e) => set({ required_evidence_doc_type: e.target.value || null })}>
            <option value="">{tr("None")}</option>
            {/* One the company has switched off since is still said by its name. */}
            {paper && !offered.some((d) => d.code === paper) && <option value={paper}>{paperName(papers, paper)}</option>}
            {offered.map((d) => (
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
          <Select value={event} onChange={(e) => set({ auto_advance_on_event: e.target.value || null })}>
            <option value="">{tr("Never: somebody completes it")}</option>
            {event && !(fileClosing.STAGE_EVENTS as readonly string[]).includes(event) && <option value={event}>{stageEventLabel(event)}</option>}
            {fileClosing.STAGE_EVENTS.map((e) => (
              <option key={e} value={e}>
                {stageEventLabel(e)}
              </option>
            ))}
          </Select>
        </Field>
        {inParts && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={tr("Part of the Work")} about={tr("Each part has its own 100 %. Steady work repeats, so it has no share and is never late.")}>
              <Select value={partOf(rules)} onChange={(e) => set({ chain_segment: e.target.value })}>
                {fileClosing.CHAIN_SEGMENTS.map((part) => (
                  <option key={part} value={part}>
                    {segmentLabel(part)}
                  </option>
                ))}
              </Select>
            </Field>
            {partOf(rules) === "STEADY" && (
              <Field label={tr("Repeats")}>
                <Select value={rules.cadence || ""} onChange={(e) => set({ cadence: (e.target.value || null) as api.Cadence | null })}>
                  <option value="">{tr("Not set")}</option>
                  {api.CADENCES.map((c) => (
                    <option key={c} value={c}>
                      {api.cadenceLabel(c)}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
        )}
        <div className="space-y-2">
          <div className="flex items-center gap-1">
            {/* Unticked by ticking another one: a service always promises a date. */}
            <Checkbox
              checked={!!rules.is_target_lock}
              disabled={!!holds || !stages.length}
              onCheckedChange={(v) => set({ is_target_lock: v })}
              label={tr("Carries the date promised to the client")}
            />
            <InfoHint label={tr("About the promised date")}>
              {tr("One stage carries it, usually the delivery. Tick it on another stage to move it there.")}
            </InfoHint>
          </div>
          <div className="flex items-center gap-1">
            <Checkbox
              checked={!!rules.is_anchor}
              onCheckedChange={(v) => set({ is_anchor: v })}
              label={opens ? tr("This part of the work starts with this stage") : tr("Count the days to the delivery from this stage")}
            />
            <InfoHint label={opens ? tr("About the start of a part") : tr("About this count")}>
              {opens
                ? tr("This part waits until its work begins: its stages have no date before. Goods leave the warehouse once their release order is received, for example.")
                : tr("The average from arrival to delivery on the dashboard starts on the day this stage is done. No date of a file changes.")}
            </InfoHint>
          </div>
          <div className="flex items-center gap-1">
            <Checkbox
              checked={!!rules.is_before_goods_leave}
              onCheckedChange={(v) => set({ is_before_goods_leave: v })}
              label={tr("Must be done before the goods leave")}
            />
            <InfoHint label={tr("About goods that leave")}>
              {tr("A delivery note is refused until this stage is done, on the files already open too. Only the CEO can let one through, with a reason.")}
            </InfoHint>
          </div>
          <Checkbox checked={!!rules.is_optional} onCheckedChange={(v) => set({ is_optional: v })} label={tr("Optional: a file can be completed without it")} />
        </div>
      </div>
    </details>
  );
}

/** Every service's stages, one service at a time (Operations · Milestones). */
export function StagesByService() {
  const services = useResource(() => api.listServiceTypes(), []);
  const [picked, setPicked] = React.useState<string | null>(null);
  if (services.loading && !services.data) return <SkeletonTable rows={5} cols={4} />;
  if (services.error) return <ErrorState message={services.error} />;
  const rows = services.data || [];
  const service = rows.find((r) => r.service_type_id === picked) || rows[0];
  if (!service) return <EmptyState title={tr("No service types yet")} hint={tr("Add one in Master Data, under Service Types.")} />;
  return (
    <div className="max-w-4xl space-y-4">
      <ServiceTypesLiveNote />
      <Field label={tr("Service Type")}>
        <Select value={service.service_type_id} onChange={(e) => setPicked(e.target.value)}>
          {rows.map((r) => (
            <option key={r.service_type_id} value={r.service_type_id}>
              {r.has_active_template ? nameOf(r) : tv("{{service}} (no stages yet)", { service: nameOf(r) })}
            </option>
          ))}
        </Select>
      </Field>
      <ServiceStages key={service.service_type_id} service={service} onChanged={services.reload} />
    </div>
  );
}
