/**
 * What is done with the extra charges once they are known: the file's costing, a
 * quotation, and the PDF a client receives. One row of buttons under the
 * estimate, on an operations file and in the simulator alike.
 *
 * Everything here uses what is SAVED. A button pressed with changes not saved yet
 * offers to save them first, or the costing would say one thing and the file
 * another. An estimated discount prints on the PDF; the costing and the quotation
 * take the exact amounts, as the shipping line has not agreed to it.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { SearchSelect } from "@/components/ui/search-select";
import { Segmented } from "@/components/ui/segmented";
import { SkeletonTable } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { ClientSelect } from "@/components/record-select";
import {
  chargeLabel, costingPreview, quoteExtraCharges, quoteFileExtraCharges, updateFileCosting,
  type CostingPreview, type Question,
} from "@/lib/extra-charges";
import { dateFmt, money } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { quotationHref } from "@/lib/quotation-api";
import { useCan } from "@/lib/route-access";
import { errMsg, useResource } from "@/lib/use-resource";

/** Where the figures come from: a file, or the simulator before there is one. */
export type ChargesOf =
  | { file: { dossier_id: string; client_id?: string | null } }
  | { question: Question };

export function UseTheCharges({
  of,
  pdf,
  ready,
  disabled,
  onSaved,
}: {
  of: ChargesOf;
  /** The document, and the saved record it is made from: null when the person stays. */
  pdf: { docType: "EXTRA_CHARGES" | "EXTRA_CHARGE_SIMULATION"; id: () => Promise<string | null> } | null;
  /** Saves what is not saved yet, after asking. False when the person stays. */
  ready: () => Promise<boolean>;
  /** The figures on the screen are still being counted. */
  disabled?: boolean;
  onSaved: () => void;
}) {
  const navigate = useNavigate();
  const can = useCan("MOD-27");
  const [open, setOpen] = React.useState<"costing" | "quotation" | null>(null);
  const file = "file" in of ? of.file : null;
  const mayQuote = can("create") || can("edit");
  const mayCost = Boolean(file) && can("edit", "MOD-46");
  const start = async (what: "costing" | "quotation") => {
    if (await ready()) setOpen(what);
  };

  async function print(p: NonNullable<typeof pdf>) {
    const id = await p.id();
    if (id) navigate(`/documents/${p.docType}/${id}?title=${encodeURIComponent(tr("Extra Charges Estimate"))}`);
  }

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {mayCost && <Button size="sm" variant="outline" disabled={disabled} onClick={() => void start("costing")}>{tr("Update Costing")}</Button>}
        {mayQuote && <Button size="sm" variant="outline" disabled={disabled} onClick={() => void start("quotation")}>{tr("Add to a Quotation")}</Button>}
        {/* @access:open opens the document's own page, which asks for the grant that reads it. */}
        {pdf && <Button size="sm" variant="outline" disabled={disabled} onClick={() => void print(pdf)}>{tr("PDF for the Client")}</Button>}
      </div>
      {open === "costing" && file && (
        <CostingWindow dossierId={file.dossier_id} onClose={() => setOpen(null)} onDone={() => { setOpen(null); onSaved(); }} />
      )}
      {open === "quotation" && <QuotationWindow of={of} onClose={() => setOpen(null)} />}
    </>
  );
}

/* ── The costing ──────────────────────────────────────────────────────────── */

/** What happens to the costing, in one sentence. */
function whatHappens(p: CostingPreview): string {
  const number = p.costing?.doc_number;
  if (p.how === "CREATE") return tr("This file has no costing yet. A draft is created with these charges.");
  if (p.how === "EDIT") return tr("The costing is a draft: these amounts are written on it.");
  if (p.how === "WAIT") return tr("The costing is waiting for a decision. Update it once it is decided.");
  const stays = number
    ? tv("Costing {{number}} is approved and stays as it is. The new amounts go for approval as its next version.", { number })
    : tr("The costing is approved and stays as it is. The new amounts go for approval as its next version.");
  return p.replaces ? `${stays} ${tr("They replace the version that is waiting now.")}` : stays;
}

const DONE: Record<CostingPreview["how"], string> = {
  CREATE: "Costing created.",
  EDIT: "Costing updated.",
  VERSION: "New version sent for approval.",
  WAIT: "",
};
const PRESS: Record<CostingPreview["how"], string> = {
  CREATE: "Create Costing",
  EDIT: "Update Costing",
  VERSION: "Send for Approval",
  WAIT: "",
};

function CostingWindow({ dossierId, onClose, onDone }: { dossierId: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const can = useCan("MOD-46");
  const asked = useResource(() => costingPreview(dossierId), [dossierId]);
  const p = asked.data;
  /** Null until it is typed over: the sentence proposed is the date they leave on. */
  const [typed, setTyped] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const reason = typed ?? (p ? tv("Extra charges counted to a gate-out on {{date}}.", { date: dateFmt(p.leave_on) }) : "");
  const nothing = Boolean(p && !p.changes.length);
  const mayCreate = p?.how !== "CREATE" || can("create");
  const possible = Boolean(p) && p?.how !== "WAIT" && !nothing && mayCreate;

  async function go() {
    if (!p) return;
    if (p.how === "VERSION" && !reason.trim()) return setProblem(tr("Say why the costing changes."));
    setSaving(true);
    setProblem(null);
    try {
      const { how } = await updateFileCosting(dossierId, p.how === "VERSION" ? reason.trim() : null);
      toast.success(tr(DONE[how]));
      onDone();
    } catch (e) {
      setProblem(errMsg(e));
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Update the Costing")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>{possible ? tr("Cancel") : tr("Close")}</Button>
          {p && possible && <Button loading={saving} onClick={() => void go()}>{tr(PRESS[p.how])}</Button>}
        </>
      }
    >
      <div className="space-y-4">
        {(problem || asked.error) && <ErrorState message={(problem || asked.error) as string} />}
        {asked.loading && !p && <SkeletonTable rows={3} cols={3} />}
        {p && (
          <>
            {nothing && p.how !== "WAIT" ? (
              <Callout tone="info">{tr("The costing already has these amounts. There is nothing to change.")}</Callout>
            ) : (
              <p className="text-sm text-muted-foreground">{whatHappens(p)}</p>
            )}
            {!mayCreate && !nothing && <Callout tone="warn">{tr("Creating a costing is not in your access. Ask someone who prepares them.")}</Callout>}
            {!nothing && p.how !== "WAIT" && <Moves p={p} />}
            {possible && p.how === "VERSION" && (
              <Field label={tr("Why It Changes")} required>
                <Textarea rows={2} maxLength={500} value={reason} onChange={(e) => setTyped(e.target.value)} />
              </Field>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

/** Each charge that moves, before and after. */
function Moves({ p }: { p: CostingPreview }) {
  const amount = (n: number) => money(n, p.currency);
  // Where there is no costing yet there is nothing before.
  const before = p.how !== "CREATE";
  return (
    <Table>
      <THead>
        <TR>
          <TH>{tr("Charge")}</TH>
          {before && <TH className="whitespace-normal text-right">{tr("On the Costing")}</TH>}
          <TH className="whitespace-normal text-right">{before ? tr("New Amount") : tr("Amount")}</TH>
        </TR>
      </THead>
      <TBody>
        {p.changes.map((m) => (
          <TR key={m.charge}>
            <TD>{chargeLabel(m.charge)}</TD>
            {before && <TD className="num text-right text-muted-foreground">{amount(m.was)}</TD>}
            <TD className="num text-right">{amount(m.now)}</TD>
          </TR>
        ))}
        <TR>
          <TD className="font-semibold">{tr("Costing Total Before VAT")}</TD>
          {before && <TD className="num text-right text-muted-foreground">{amount(p.was)}</TD>}
          <TD className="num text-right font-semibold">{amount(p.now)}</TD>
        </TR>
      </TBody>
    </Table>
  );
}

/* ── A quotation ──────────────────────────────────────────────────────────── */

type Picked = { id: string; name: string };

function QuotationWindow({ of, onClose }: { of: ChargesOf; onClose: () => void }) {
  const navigate = useNavigate();
  const can = useCan("MOD-27");
  const [into, setInto] = React.useState<"new" | "draft">(can("create") ? "new" : "draft");
  const [draft, setDraft] = React.useState<Picked | null>(null);
  const [client, setClient] = React.useState<Picked | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);

  const file = "file" in of ? of.file : null;
  const question = "question" in of ? of.question : null;
  // The file says whose it is. Before there is one, whoever is chosen here.
  const known = Boolean(file || question?.dossier_id);
  const clientId = file?.client_id ?? client?.id ?? null;

  async function go() {
    if (into === "draft" && !draft) return setProblem(tr("Choose the quotation."));
    setSaving(true);
    setProblem(null);
    try {
      const quotation_id = into === "draft" ? (draft as Picked).id : null;
      const made = file
        ? await quoteFileExtraCharges(file.dossier_id, { quotation_id })
        : await quoteExtraCharges({ quotation_id, client_id: clientId, question: question as Question });
      navigate(quotationHref(made.quotation_id));
    } catch (e) {
      setProblem(errMsg(e));
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Add to a Quotation")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>{tr("Cancel")}</Button>
          <Button loading={saving} onClick={() => void go()}>{into === "new" ? tr("Create Quotation") : tr("Add to the Quotation")}</Button>
        </>
      }
    >
      <div className="space-y-4">
        {problem && <ErrorState message={problem} />}
        <p className="text-sm text-muted-foreground">
          {tr("Each charge becomes one line, at the exact amount and with the supplier's VAT. The estimated discount is not included.")}
        </p>
        {can("create") && can("edit") && (
          <Segmented
            label={tr("Which Quotation")}
            value={into}
            onChange={(v) => { setInto(v); setProblem(null); }}
            options={[{ value: "new", label: tr("New Quotation") }, { value: "draft", label: tr("One Already Started") }]}
          />
        )}
        {!known && into === "new" && (
          <Field label={tr("Client")} about={tr("Optional here. It is needed before the quotation is sent.")} aboutLabel={tr("About the client")}>
            <ClientSelect value={client} onChange={setClient} clearable disabled={saving} />
          </Field>
        )}
        {into === "draft" && (
          <Field label={tr("Draft Quotation")} required>
            <SearchSelect
              path={`/quotations?status=DRAFT${clientId ? `&client_id=${encodeURIComponent(clientId)}` : ""}`}
              label={tr("Draft Quotation")}
              value={draft?.name ?? null}
              placeholder={tr("Search draft quotations…")}
              disabled={saving}
              // One waiting for its approval cannot be changed until it is decided.
              filter={(r) => r.approval_state !== "PENDING"}
              getKey={(r) => String(r.quotation_id)}
              getLabel={(r) => [r.title || r.doc_number || tr("Quotation with no title"), r.client_name].filter(Boolean).join(" · ")}
              onSelect={(r) => { setProblem(null); setDraft({ id: String(r.quotation_id), name: String(r.title || r.doc_number || tr("Quotation with no title")) }); }}
              noMatch={tr("No draft matches. Make a new quotation instead.")}
            />
          </Field>
        )}
      </div>
    </Dialog>
  );
}
