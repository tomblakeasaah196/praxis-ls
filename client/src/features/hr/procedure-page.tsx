/**
 * One procedure on its own page: /hr/training/procedures/:procedureId (APP-51,
 * owner 31/12/2026). It was a window over the register until then.
 *
 * The page IS the procedure: its text, its versions, and everything a person can
 * do to it. The company's own words go in, Praxis AI writes the document around
 * them, and nobody's text is ever replaced without being asked (HIR-04).
 */
import * as React from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Markdown } from "@/components/markdown";
import { RecordDetails } from "@/components/record-details";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { WorksheetActions, WorksheetHeader, type WorksheetStep } from "@/components/worksheet";
import { dateFmt, num } from "@/lib/format";
import * as api from "@/lib/hr-api";
import { tr, trc, tv } from "@/lib/i18n";
import { pageShell } from "@/lib/layout";
import { useCan } from "@/lib/route-access";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { useRecordAct, type RecordAct } from "@/lib/use-record-act";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { useResource } from "@/lib/use-resource";
import { FormattedText } from "./formatted-text";
import { DraftFactsFields, NewVersionForm, SopDetailsForm } from "./procedure-forms";
import { SCOPE_LABEL, procedurePath, stepLines } from "./procedure-words";
import { useProceduresAsLeft } from "./section-views";

const hasText = (sop: api.SopDocument) => Boolean(sop.body_md && sop.body_md.trim());

/** On MOD-16: the text, the details, a version and Restore are `edit`; the PDF is
 *  `approve`; archiving is `delete`. Signed, the words change in the next version (SIG-08). */
function useMay(sop: api.SopDocument) {
  const can = useCan("MOD-16");
  const active = sop.is_active !== false;
  return {
    write: active && can("edit"),
    reword: active && can("edit") && !sop.signed,
    restore: !active && can("edit"),
    archive: active && can("delete"),
    print: can("approve"),
  };
}

/** What Praxis AI writes from: the company's own words, and only ever its own. */
function DraftPanel({ sop, act, busy, onClose }: { sop: api.SopDocument; act: RecordAct; busy: boolean; onClose: () => void }) {
  const [facts, setFacts] = React.useState({ purpose: sop.summary || "", steps: "" });
  const written = hasText(sop);
  const draft = () =>
    act(() => api.draftSop(sop.sop_document_id, { purpose: facts.purpose, steps: stepLines(facts.steps), replace: written || undefined }), {
      ask: written
        ? {
            title: tr("Replace the text with a new draft?"),
            body: tr("Praxis AI reads the text you have and what is written here, then writes a new one in its place. Anything changed by hand can be lost."),
            confirmLabel: tr("Replace the Text"),
            cancelLabel: tr("Keep My Text"),
            destructive: true,
          }
        : undefined,
    }).then((ok) => {
      if (ok) onClose();
    });
  return (
    <Panel
      title={tr("What Praxis AI Is Allowed to Use")}
      about={tr("The document says only what is written here and in the text you already have. Where something is missing it says so, and never adds a rule the company did not agree.")}
      action={
        <Button size="sm" variant="ghost" onClick={onClose}>
          {tr("Close")}
        </Button>
      }
    >
      <div className="space-y-3">
        <DraftFactsFields f={facts} set={(k, v) => setFacts((s) => ({ ...s, [k]: v }))} />
        <div className="flex justify-end">
          <Button loading={busy} onClick={() => void draft()}>
            {written ? tr("Redraft with AI") : tr("Draft with AI")}
          </Button>
        </div>
      </div>
    </Panel>
  );
}

/** The text being written, from what is saved NOW: it is mounted when writing
 *  begins, so it never opens on the words of before a redraft (HIR-04). */
function TextEditor({ sop, act, busy, onClose }: { sop: api.SopDocument; act: RecordAct; busy: boolean; onClose: () => void }) {
  const [from] = React.useState(sop.body_md || "");
  const [md, setMd] = React.useState(from);
  const [confirm, confirmDialog] = useConfirm();
  const dirty = md !== from;
  const guard = useLeaveGuard(dirty, undefined);

  async function cancel() {
    if (
      dirty &&
      !(await confirm({
        title: tr("Leave without saving?"),
        body: tr("What you changed in the text will be lost."),
        confirmLabel: tr("Leave Without Saving"),
        cancelLabel: tr("Keep Writing"),
        destructive: true,
      }))
    )
      return;
    onClose();
  }
  async function save() {
    // Unchanged is unchanged: opening and saving is not an edit.
    if (!dirty || (await act(() => api.updateSop(sop.sop_document_id, { body_md: md })))) onClose();
  }

  return (
    <Panel title={tr("Procedure Text")}>
      <div className="space-y-3">
        <FormattedText initialMd={from} onChange={setMd} ariaLabel={tr("Procedure text")} placeholder={tr("Write the procedure here.")} className="h-[60vh]" />
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => void cancel()} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button loading={busy} onClick={() => void save()}>
            {tr("Save Text")}
          </Button>
        </div>
      </div>
      {guard}
      {confirmDialog}
    </Panel>
  );
}

function Versions({ sop }: { sop: api.SopDocument }) {
  const navigate = useNavigate();
  const versions = sop.versions || [];
  if (versions.length < 2) return null;
  return (
    <div className="chips" role="group" aria-label={tr("Versions")}>
      {versions.map((v) => {
        const here = v.sop_document_id === sop.sop_document_id;
        return (
          <button
            key={v.sop_document_id}
            type="button"
            className={`chip ${here ? "on" : ""}`}
            aria-pressed={here}
            onClick={() => navigate(procedurePath(v.sop_document_id))}
          >
            {tv("Version {{n}}", { n: num(v.version_no) })}
            {v.is_active && ` · ${tr("In Force")}`}
          </button>
        );
      })}
    </div>
  );
}

function ProcedureView({ sop, reload }: { sop: api.SopDocument; reload: () => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const may = useMay(sop);
  const { act, busy, dialog } = useRecordAct(reload);
  const [open, setOpen] = React.useState<"text" | "draft" | "details" | "version" | null>(null);
  const id = sop.sop_document_id;
  const written = hasText(sop);
  const title = sop.title || tr("Procedure");
  const active = sop.is_active !== false;
  const close = () => setOpen(null);

  const makePdf = (done: string) => void act(() => api.renderSopPdf(id), { done });
  const draft = { label: written ? tr("Redraft with AI") : tr("Draft with AI"), onSelect: () => setOpen("draft") };

  let next: WorksheetStep | null = null;
  if (!written && may.reword) next = draft;
  else if (written && active && !sop.pdf_vault_id && may.print)
    next = { label: tr("Make PDF"), onSelect: () => makePdf(tr("The PDF is made and filed. Open it with View.")) };
  else if (may.restore)
    next = {
      label: tr("Restore"),
      onSelect: () =>
        void act(() => api.updateSop(id, { is_active: true }), {
          ask: {
            title: tr("Put this procedure back in force?"),
            body: tr("Staff must follow it again, and it shows as Active in the register."),
            confirmLabel: tr("Restore"),
          },
        }),
    };

  const actions =
    open === "text" ? null : (
      <WorksheetActions
        menuLabel={tr("Procedure actions")}
        paper={sop.pdf_vault_id ? { docType: "SOP_DOCUMENT", id, title } : null}
        next={next}
        change={may.write ? { kind: "edit", label: tr("Edit Details"), onSelect: () => setOpen("details") } : null}
        more={[
          !written && may.reword && { label: tr("Write Text"), onSelect: () => setOpen("text") },
          written && may.write && { label: tr("New Version"), onSelect: () => setOpen("version") },
          written && may.reword && draft,
          // An archived one can be printed too: it stays what staff followed then.
          written && !active && !sop.pdf_vault_id && may.print && {
            label: tr("Make PDF"),
            onSelect: () => makePdf(tr("The PDF is made and filed. Open it with View.")),
          },
        ]}
        destructive={[
          may.archive && {
            label: tr("Archive"),
            onSelect: () =>
              void act(() => api.archiveSop(id), {
                ask: {
                  title: tr("Archive this procedure?"),
                  body: tr("It is no longer in force, and stays in the register marked Archived. You can bring it back at any time."),
                  confirmLabel: tr("Archive"),
                  cancelLabel: tr("Keep It Active"),
                },
              }),
          },
        ]}
        busy={busy}
        onChanged={reload}
      />
    );

  return (
    <div className="space-y-5">
      <WorksheetHeader
        title={title}
        pills={
          <>
            {!active && <Pill tone="mute">{trc("Archived", "entity")}</Pill>}
            {sop.signed && <Pill tone="ok">{tr("Signed")}</Pill>}
            {written && (
              <Pill tone={sop.ai_generated ? "blue" : "mute"}>{sop.ai_generated ? tr("Drafted by Praxis AI") : tr("Written by Hand")}</Pill>
            )}
          </>
        }
        meta={[
          sop.doc_number,
          sop.category,
          tv("Version {{n}}", { n: num(sop.version_no) }),
          sop.scope === "DEPARTMENT" && sop.department ? sop.department : sop.scope && tr(SCOPE_LABEL[sop.scope]),
          sop.owner_role,
          sop.effective_on && tv("In force from {{date}}", { date: dateFmt(sop.effective_on) }),
        ]}
        actions={actions}
      />
      {dialog}

      {open === "text" ? (
        <TextEditor sop={sop} act={act} busy={busy} onClose={close} />
      ) : (
        <>
          <Versions sop={sop} />
          {sop.pdf_is_stale ? (
            <Callout
              tone="warn"
              title={tr("The filed PDF is out of date")}
              action={
                may.print ? (
                  <Button size="sm" variant="outline" loading={busy} onClick={() => makePdf(tr("The PDF is up to date again."))}>
                    {tr("Make It Again")}
                  </Button>
                ) : undefined
              }
            >
              {tr("The procedure changed after it was made.")}
            </Callout>
          ) : null}
          {open === "draft" ? <DraftPanel sop={sop} act={act} busy={busy} onClose={close} /> : null}
          <Panel
            title={tr("Procedure Text")}
            action={
              written && may.reword ? (
                <Button size="sm" variant="outline" onClick={() => setOpen("text")}>
                  {tr("Edit Text")}
                </Button>
              ) : undefined
            }
          >
            {written ? (
              <Markdown text={sop.body_md || ""} />
            ) : (
              <div className="flex items-center gap-1.5">
                <p className="text-sm text-muted-foreground">{tr("No document yet.")}</p>
                {may.reword && (
                  <InfoHint label={tr("About writing the document")}>
                    {tr("Give the purpose and the steps the company already knows, and Praxis AI writes the document around them. Or type the text yourself with Write Text.")}
                  </InfoHint>
                )}
              </div>
            )}
          </Panel>
          <RecordDetails kind="sop_document" id={id} readWith={sop} />
        </>
      )}

      {open === "details" ? (
        <SopDetailsForm
          sop={sop}
          onClose={close}
          onSaved={() => {
            close();
            reload();
          }}
        />
      ) : null}
      {open === "version" ? (
        <NewVersionForm
          sop={sop}
          onClose={close}
          onStarted={(started) => {
            close();
            reload();
            toast.success(tr("The next version is started."));
            navigate(procedurePath(started));
          }}
        />
      ) : null}
    </div>
  );
}

export function ProcedurePage() {
  const { procedureId = "" } = useParams();
  // Read again each time: starting a version archives the one it replaces, and
  // the copy of that one kept from a moment ago still says it is in force.
  const q = useResource(() => api.getSop(procedureId), [procedureId], { fresh: true });
  const refresh = useRecordRefresh([q.reload]);
  const list = useProceduresAsLeft();
  React.useLayoutEffect(() => {
    const main = document.getElementById("main-content");
    if (main) main.scrollTop = 0;
  }, [procedureId]);

  return (
    <section className={`${pageShell.wide} space-y-4 pb-10`}>
      <div className="micro">
        <Link to={list} className="text-muted-foreground hover:text-foreground">
          ← {tr("Procedures")}
        </Link>
      </div>
      {q.data ? (
        // Keyed: another version is another text, and nothing half open follows to it.
        <ProcedureView key={q.data.sop_document_id} sop={q.data} reload={refresh} />
      ) : q.loading ? (
        <LoadingRow />
      ) : (
        <ErrorState message={q.error || tr("Not found")} />
      )}
    </section>
  );
}

export default ProcedurePage;
