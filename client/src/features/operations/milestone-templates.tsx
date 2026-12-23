/**
 * The milestone templates, one chain of stages per service type.
 *
 * ── WHAT THE TEMPLATE REGISTER IS FOR (10708) ─────────────────────────────
 *
 * A template is a service type's promise about how a shipment will run: the
 * stages every dossier of that type opens with, who owns each stage, how much
 * of the timeline it is due after, which ones the client sees, which ones
 * count as hard commitments. The register below states that promise in full —
 * the previous table showed an id, a version and four numbers, which told a
 * reader nothing about what the template DOES.
 */
import * as React from "react";
import { DataList, type Column } from "@/components/data-list";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { InfoHint } from "@/components/ui/info-hint";
import { Pill } from "@/components/ui/pill";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { TemplateForm } from "@/features/masterdata/service-type-template-form";
import { useLiveOnly } from "@/features/masterdata/service-types-live";
import { ServiceTypesLiveNote } from "@/features/masterdata/service-types-live-note";
import { dateTimeFmt, num } from "@/lib/format";
import { localName, tr, tv } from "@/lib/i18n";
import { useMilestoneOwners } from "@/lib/milestone-owners";
import { useCan } from "@/lib/route-access";
import { stageLabel } from "@/lib/stage-name";
import { useIsDesktop } from "@/lib/use-media-query";
import { errMsg, useList, useResource } from "@/lib/use-resource";
import * as api from "@/lib/operations-api";
import { proofName } from "./milestone-words";

type Template = api.MilestoneTemplate;

const serviceOf = (t: Template) =>
  localName(t.service_type_name_en ?? t.service_type_name, t.service_type_name_fr) || t.service_type_code || tr("Template");

const titleOf = (t: Template) => tv("{{service}}, Version {{n}}", { service: serviceOf(t), n: t.version });

const StatusPill = ({ active }: { active: boolean }) =>
  active ? <Pill tone="ok">{tr("In Use")}</Pill> : <Pill tone="mute">{tr("Superseded")}</Pill>;

/** The stage's name in the language the reader is NOT using, or "" when there is
 *  only one name. Shown beneath the main one so both stay findable. */
function otherName(s: api.MilestoneStage): string {
  const main = stageLabel(s.label_fr, s.label_en);
  return [s.label_fr, s.label_en].find((v) => v && v !== main) || "";
}

/** A column whose heading needs a sentence. */
const Explained = ({ label, about, children }: { label: string; about: string; children: React.ReactNode }) => (
  <span className="inline-flex items-center gap-1">
    {label}
    <InfoHint label={about}>{children}</InfoHint>
  </span>
);

/** One row per stage, with its flags in words: the part that turns the
 *  register from an id list into something readable. */
export function StageRows({ stages }: { stages: api.MilestoneStage[] }) {
  // The tenant's owner registry (14400), so this register reads the party's name
  // and not the stored code.
  const owners = useMilestoneOwners();
  if (!stages.length) return <p className="micro px-3 py-2">{tr("This template has no stages.")}</p>;
  return (
    <Table>
      <THead>
        <TR>
          <TH>{tr("No.")}</TH>
          <TH>{tr("Stage")}</TH>
          <TH className="text-right">
            <Explained label={tr("Due After")} about={tr("About due after")}>
              {tr("How many days after the stage before it this one is due.")}
            </Explained>
          </TH>
          <TH className="text-right">
            <Explained label={tr("Weight")} about={tr("About the weight")}>
              {tr("The share of the file's time this stage gets.")}
            </Explained>
          </TH>
          <TH>{tr("Owned By")}</TH>
          <TH>
            <Explained label={tr("Rules")} about={tr("About the rules of a stage")}>
              <span className="block">{tr("Anchor: the dates count from the day it really happens.")}</span>
              <span className="block">{tr("SLA date: the date promised to the client. It never moves by itself.")}</span>
              <span className="block">{tr("Internal: the client does not see it.")}</span>
              <span className="block">{tr("Optional: the chain can go on without it.")}</span>
              <span className="block">{tr("Automatic: it is completed when the work is recorded, like a signed delivery note.")}</span>
              <span className="block">{tr("A document: the one that proves it happened.")}</span>
            </Explained>
          </TH>
          <TH>{tr("Code")}</TH>
        </TR>
      </THead>
      <TBody>
        {stages.map((s, i) => (
          <TR key={s.stage_id || s.code || String(i)}>
            <TD className="num text-muted-foreground">{num(s.stage_seq ?? i + 1)}</TD>
            <TD>
              {/* The reader's language first, the other beneath it when it
                  differs (08/12/2026: this register put French first for
                  everyone). */}
              {stageLabel(s.label_fr, s.label_en) || "—"}
              {otherName(s) && <span className="micro block">{otherName(s)}</span>}
            </TD>
            <TD className="num text-right text-muted-foreground">
              {s.default_offset_days != null ? tv("{{n}} d", { n: num(s.default_offset_days) }) : "—"}
            </TD>
            <TD className="num text-right text-muted-foreground">{s.weight != null ? `${num(s.weight)}%` : "—"}</TD>
            <TD>{owners.label(s.owner_tier)}</TD>
            <TD>
              <span className="flex flex-wrap gap-1">
                {s.is_anchor && <Pill tone="blue">{tr("Anchor")}</Pill>}
                {s.is_target_lock && <Pill tone="orange">{tr("SLA Date")}</Pill>}
                {s.is_client_visible === false && <Pill tone="mute">{tr("Internal")}</Pill>}
                {s.is_optional && <Pill tone="mute">{tr("Optional")}</Pill>}
                {s.auto_advance_on_event && <Pill tone="ok">{tr("Automatic")}</Pill>}
                {s.required_evidence_doc_type && <Pill tone="blue">{proofName(s.required_evidence_doc_type)}</Pill>}
              </span>
            </TD>
            <TD className="num text-muted-foreground">{s.code}</TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

/**
 * A template's stages, plus the actions that operate on that version.
 *
 * The BODY only — no dialog, no page shell. Both hosts (the desktop window and
 * the <1024px page) render this exact tree, which is the whole point: "Read
 * Stages" has to answer the same question the same way on both.
 */
function TemplateStages({
  tpl,
  onEdit,
  onActivate,
  busy,
}: {
  tpl: Template;
  onEdit: (tpl: Template) => void;
  onActivate: (tpl: Template) => void;
  busy: boolean;
}) {
  // Editing publishes a new version, POST /milestones/templates (MOD-31
  // `create`); activating one is /templates/:id/activate (`approve`). Both on
  // LIVE only: TEST takes its chains from there (OPS-01).
  const can = useLiveOnly(useCan("MOD-31"));
  const stages = tpl.stages || [];
  const internal = stages.filter((s) => s.is_client_visible === false).length;
  // The shape of the promise in one line, before twenty rows of it.
  const summary = [
    stages.length === 1 ? tr("1 stage") : tv("{{n}} stages", { n: num(stages.length) }),
    internal > 0 && tv("{{n}} not shown to the client", { n: num(internal) }),
    tpl.published_at && tv("Published {{date}}", { date: dateTimeFmt(tpl.published_at) }),
  ].filter(Boolean);
  const mayEdit = can("create");
  const mayActivate = !tpl.is_active && can("approve");

  return (
    <div className="flex flex-col gap-3">
      <p className="micro">{summary.join(" · ")}</p>
      <StageRows stages={stages} />
      {(mayEdit || mayActivate) && (
        <div className="flex flex-wrap gap-2">
          {mayEdit && (
            <Button size="sm" variant="outline" onClick={() => onEdit(tpl)}>
              {tr("Edit Chain")}
            </Button>
          )}
          {mayActivate && (
            <Button size="sm" variant="outline" loading={busy} onClick={() => onActivate(tpl)}>
              {tr("Use This Version")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** Pick which service type a new template is for. The ones without a chain
 *  come first — they are the dossiers currently opening with no milestones. */
function NewTemplatePicker({
  rows,
  onClose,
  onPicked,
}: {
  rows: Template[];
  onClose: () => void;
  onPicked: (svc: api.ServiceType) => void;
}) {
  const types = useResource(() => api.listServiceTypes(), []);
  const hasActive = new Set(rows.filter((r) => r.is_active).map((r) => r.service_type_id));
  const name = (t: api.ServiceType) => localName(t.name_en, t.name_fr);
  const list = (types.data || [])
    .filter((t) => t.is_active !== false)
    .sort(
      (a, b) =>
        Number(hasActive.has(a.service_type_id)) - Number(hasActive.has(b.service_type_id)) ||
        name(a).localeCompare(name(b)),
    );

  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("New Milestone Template")}
      description={tr("The chain every new file of a service type opens with. Choose the service type.")}
      footer={
        <Button variant="outline" onClick={onClose}>
          {tr("Cancel")}
        </Button>
      }
    >
      {types.loading ? (
        <LoadingRow />
      ) : types.error ? (
        <ErrorState message={types.error} />
      ) : list.length === 0 ? (
        <p className="micro px-3 py-4">{tr("There are no active service types yet. Add one under Service Types first.")}</p>
      ) : (
        <ul className="space-y-1">
          {list.map((t) => (
            <li key={t.service_type_id}>
              <button
                type="button"
                onClick={() => onPicked(t)}
                className="flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="font-medium text-foreground">{name(t)}</span>
                {hasActive.has(t.service_type_id) ? (
                  <span className="micro">{tr("Replaces its chain")}</span>
                ) : (
                  <Pill tone="warn">{tr("No chain yet")}</Pill>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

export function MilestoneTemplates() {
  // A template is published with POST /milestones/templates (MOD-31 `create`)
  // and a superseded version re-activated with /:id/activate (`approve`), on
  // LIVE only (OPS-01).
  const can = useLiveOnly(useCan("MOD-31"));
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  // The most the list returns: a chain keeps every version it ever had.
  const templates = useList<Template>("/milestones/templates?limit=200");
  // Which template is being READ. On desktop this opens a wide window; below
  // 1024px the panel hands the whole surface over to the reader instead (see
  // the early return further down) — a 7-column register does not survive
  // being squeezed into a phone-width dialog.
  const [openId, setOpenId] = React.useState<string | null>(null);
  const isDesktop = useIsDesktop();
  const [picking, setPicking] = React.useState(false);
  // What the editor is working on: a service type + the version it starts
  // from (undefined = a first template, seeded from what shipped).
  const [editing, setEditing] = React.useState<{ svc: api.ServiceType; initial?: api.MilestoneStage[] } | null>(null);
  const [activating, setActivating] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const rows = templates.rows || [];
  const inUse = rows.filter((r) => r.is_active).length;
  const openTpl = rows.find((r) => r.milestone_template_id === openId) || null;

  /** The editor for a service type: from the chain it uses, or from what shipped. */
  function openEditor(svc: api.ServiceType) {
    const current = rows.find((r) => r.is_active && r.service_type_id === svc.service_type_id);
    setEditing({ svc, initial: current?.stages });
  }

  function editTemplate(tpl: Template) {
    // Close the reader first: the editor is itself a dialog, and one opened
    // from inside another stacks two focus traps.
    setOpenId(null);
    setEditing({
      svc: {
        service_type_id: tpl.service_type_id || "",
        key: tpl.service_type_code || "",
        name_fr: tpl.service_type_name_fr || serviceOf(tpl),
        name_en: tpl.service_type_name_en || null,
      },
      initial: tpl.stages,
    });
  }

  /** Publishing could never express this: use this exact version again instead
   *  of minting a byte-identical "v4". */
  async function putInUse(tpl: Template) {
    const ok = await confirm({
      title: tv("Use Version {{n}} Again?", { n: tpl.version }),
      body: tv("New {{service}} files will open with these stages. Files already open keep theirs.", { service: serviceOf(tpl) }),
      confirmLabel: tr("Use This Version"),
      cancelLabel: tr("Cancel"),
    });
    if (!ok) return;
    setActivating(tpl.milestone_template_id);
    setError(null);
    try {
      await api.activateMilestoneTemplate(tpl.milestone_template_id);
      templates.reload();
      toast.success(tv("New {{service}} files now open with version {{n}}.", { service: serviceOf(tpl), n: tpl.version }));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setActivating(null);
    }
  }

  const cols: Column<Template>[] = [
    { key: "service", label: tr("Service Type"), render: (r) => <span className="font-medium text-foreground">{serviceOf(r)}</span> },
    { key: "version", label: tr("Version"), className: "num text-right", render: (r) => num(r.version) },
    { key: "stages", label: tr("Stages"), className: "num text-right", render: (r) => num(r.stage_count) },
    {
      key: "published",
      label: tr("Published"),
      render: (r) => <span className="num text-muted-foreground">{r.published_at ? dateTimeFmt(r.published_at) : "—"}</span>,
    },
    { key: "status", label: tr("Status"), render: (r) => <StatusPill active={r.is_active} /> },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => setOpenId(r.milestone_template_id)}>
            {tr("Read Stages")}
          </Button>
          {!r.is_active && can("approve") && (
            <Button
              size="sm"
              variant="outline"
              loading={activating === r.milestone_template_id}
              disabled={!!activating}
              onClick={() => void putInUse(r)}
            >
              {tr("Use This Version")}
            </Button>
          )}
        </div>
      ),
    },
  ];

  const reader = openTpl && (
    <>
      {error && <ErrorState message={error} />}
      <TemplateStages
        tpl={openTpl}
        onEdit={editTemplate}
        onActivate={(tpl) => void putInUse(tpl)}
        busy={activating === openTpl.milestone_template_id}
      />
    </>
  );

  /**
   * BELOW 1024px, READING A TEMPLATE IS ITS OWN VIEW.
   *
   * Not a dialog: the register is a seven-column table, and a phone-width modal
   * turns it into a horizontally-scrolling strip inside a vertically-scrolling
   * sheet, with the only exit somewhere above the fold. Replacing the panel
   * gives the table the full width and puts an unmissable Back at the top.
   *
   * It is a view swap rather than a route so the register's loaded state
   * survives Back — pushing a route here would remount the panel and re-fetch
   * the list to return to a screen the user never actually left.
   *
   * Every hook above runs before this return, so the branch cannot change the
   * hook order between renders when the viewport crosses 1024px.
   */
  if (openTpl && !isDesktop) {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button size="sm" variant="ghost" onClick={() => setOpenId(null)}>
            {tr("Back to All Templates")}
          </Button>
          <StatusPill active={openTpl.is_active} />
        </div>
        <h3 className="text-h2 tracking-tight">{titleOf(openTpl)}</h3>
        {reader}
        {confirmDialog}
      </div>
    );
  }

  const add = can("create") && <Button onClick={() => setPicking(true)}>{tr("New Template")}</Button>;

  return (
    <div className="flex flex-col gap-3">
      <ServiceTypesLiveNote />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5">
            <h3 className="font-semibold">{tr("Templates")}</h3>
            <InfoHint label={tr("About the templates")}>
              {tr("The stages a service type opens its files with. A file is given the version in use on the day it is opened, and keeps it: a change reaches the next files only.")}
            </InfoHint>
          </div>
          {!!templates.rows && (
            <p className="micro">
              {inUse === 1 ? tr("1 service type with a chain") : tv("{{n}} service types with a chain", { n: num(inUse) })}
            </p>
          )}
        </div>
        {add}
      </div>

      {error && !openTpl && <ErrorState message={error} />}

      <DataList
        columns={cols}
        rows={templates.loading ? null : rows}
        error={templates.error}
        loading={templates.loading}
        rowKey={(r) => r.milestone_template_id}
        empty={{
          title: tr("No templates yet"),
          hint: tr("Without one, the files of a service type open with no milestones."),
          action: add,
        }}
      />

      {/* Reading a template on a desktop keeps the list behind it, so closing
          lands back on the same place. */}
      {openTpl && isDesktop && (
        <Dialog
          open
          size="wide"
          onClose={() => setOpenId(null)}
          title={titleOf(openTpl)}
          headerRight={<StatusPill active={openTpl.is_active} />}
        >
          {reader}
        </Dialog>
      )}

      {picking && (
        <NewTemplatePicker
          rows={rows}
          onClose={() => setPicking(false)}
          onPicked={(svc) => {
            setPicking(false);
            openEditor(svc);
          }}
        />
      )}
      {editing && (
        <TemplateForm
          svc={editing.svc}
          initial={editing.initial}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setOpenId(null);
            templates.reload();
          }}
        />
      )}
      {confirmDialog}
    </div>
  );
}
