/**
 * Budget Reconciliation (MOD-76) — what an operations file actually cost.
 *
 * ONE sheet per file, for ever. It does not close; it settles, and re-opens when
 * the costing is amended or more cash goes out (owner decision Q6). The grid is
 * PROJECTED from the file's approved costing lines, so a budget line added five
 * minutes ago is already here and a line nobody has touched still renders.
 *
 * Everything is TTC, because the question is a cash question: we disbursed
 * 119 250 — is that what you spent? The actual arrives pre-filled with the
 * disbursed amount as a hypothesis; confirming is one keystroke, and typing only
 * happens where the system is wrong.
 *
 * The footer and the meters re-compute on every keystroke, with no round trip —
 * the one thing the legacy's screen did that was worth copying wholesale
 * (`updateLine()` → `calculateTotals()`, operational-cost-reconciliation.php).
 */

import { pageShell } from "@/lib/layout";
import { localName, tn, tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AccessLink } from "@/components/ui/access-link";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Modal, Field } from "@/components/ui/modal";
import { RecordSelect, SupplierSelect, type Register } from "@/components/record-select";
import { AmountInput } from "@/components/amount-input";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { Callout } from "@/components/ui/callout";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { ConsumptionTrack } from "@/components/ui/chart";
import { Segmented } from "@/components/ui/segmented";
import { FullViewDrawer, GradesStrip } from "./reconciliation-full-view";
import { VarianceOverTime } from "./reconciliation-variance";
import { useReconView } from "./reconciliation-views";
import { StatementWindow } from "./reconciliation-statement";
import { budgetLineName, costName, costPaper, notInBooks, recordedBy, underBooks, waysOut } from "./cost-words";
import { budgetWord, signed, varianceRule } from "./budget-words";
import { Panel } from "@/components/ui/panel";
import { Pill, type Tone } from "@/components/ui/pill";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { useDossierRef } from "@/lib/use-dossier-refs";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { useUpload } from "@/lib/use-upload";
import { useToast } from "@/components/ui/toast";
import { StepBar } from "@/components/ui/workflow";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { WorksheetActions } from "@/components/worksheet";
import { leaveQuestion, useLeaveGuard } from "@/lib/use-leave-guard";
import { Select } from "@/components/ui/select";
import { useResource, errMsg } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { cell, dateFmt, money, todayISO } from "@/lib/format";
import { lineName } from "@/lib/dict-label";
import { serverWords } from "@/lib/server-words";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { uploadVaultFile } from "@/lib/masterdata-api";
import type { Colleague } from "@/lib/smartcomm-api";
import * as api from "@/lib/costing-api";
import { sendSigning } from "@/lib/signing-proof";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { roundedAmount } from "@/lib/amount";
import { PROOF_ACCEPT, PROOF_MAX_BYTES } from "@/lib/cost-proof";
import type { Picked } from "@/lib/picked";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { RecordDetails } from "@/components/record-details";

const statusTone = (s: api.ReconStatus): Tone =>
  s === "SETTLED" ? "ok" : s === "SUBMITTED" ? "warn" : "mute";

/** Spent beyond the cash paid out: nothing is left to account for. */
const owed = (outstanding: number) => Math.max(0, outstanding);

/** The cash a line used: its cost, less what a supplier's bill recorded. */
const cashSpent = (line: api.ReconLine, actual: number) => Math.max(0, actual - (line.recorded_ttc ?? 0));

/** Where the sheet stands, in words: "Submitted" does not say to whom. */
const statusName = (s: api.ReconStatus) =>
  s === "SETTLED" ? trc("Settled", "reconciliation") : s === "SUBMITTED" ? tr("With Finance") : trc("Open", "state");

/* ══════════════════════════ The line modal (Q5) ═══════════════════════════ */

/**
 * One budget line's whole story: where the money was authorised, what has been
 * claimed and paid against it, what was actually spent — and the documents that
 * prove it, MANY per line (Q8), because the first demurrage invoice covers one
 * day and the second covers two.
 */
function LineModal({
  dossierId,
  line,
  currency,
  editable,
  given,
  onGiven,
  onClose,
  onChanged,
}: {
  dossierId: string;
  line: api.ReconLine;
  currency: string;
  editable: boolean;
  /** The supplier's invoice somebody had begun to enter in Payables for this line. */
  given?: api.InvoiceToAttach;
  /** It is attached: nothing is waiting any more. */
  onGiven: () => void;
  onClose: () => void;
  onChanged: (sheet: api.ReconSheet) => void;
}) {
  const toast = useToast();
  const [confirm, confirmEl] = useConfirm();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [spentOn, setSpentOn] = React.useState(line.spent_on || "");
  const [note, setNote] = React.useState("");
  /** What each picked file proves, by its place in the list. Read as it is sent. */
  const [amounts, setAmounts] = React.useState<Record<string, string>>({});
  const decimals = useDecimalsOf()(currency);
  /** A supplier's invoice says whose it is and its VAT; a receipt does not. Asked, or its VAT would be lost in silence. */
  const [kind, setKind] = React.useState<"" | "invoice" | "receipt">(given ? "invoice" : "");
  const [supplier, setSupplier] = React.useState<Picked>(given?.supplier ?? null);
  const [inv, setInv] = React.useState({ ref: given?.supplier_ref ?? "", day: given?.invoice_date ?? "", vat: given?.vat ?? "" });
  const kindSaid = kind === "receipt" || (kind === "invoice" && !!supplier && !!inv.ref.trim());
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);

  /**
   * `autoStart: false` — the note is typed after the file is picked, and the
   * document is attached to the line only once the vault has answered with an
   * id. `profile: "document"` is required and is not cosmetic: auto-levelling a
   * customs scan makes it stop matching the paper, and document_signature takes
   * its artifact_hash from the vault row's content_hash.
   */
  const upload = useUpload({
    profile: "document",
    multiple: true,
    maxBytes: PROOF_MAX_BYTES,
    autoStart: false,
    send: async (file, ctx) => {
      const { doc_id } = await uploadVaultFile(
        file,
        { dossier_id: dossierId, doc_type: "COST_PROOF", original_name: file.name },
        { onProgress: ctx.onProgress, signal: ctx.signal },
      );
      const typed = roundedAmount(amounts[ctx.id] ?? given?.amount ?? "", decimals).trim();
      return { doc_id, amount: typed === "" ? null : Number(typed) };
    },
    onAllComplete: async (docs) => {
      try {
        let sheet: api.ReconSheet | null = null;
        for (const [i, d] of docs.entries()) {
          // Several files of one invoice: its number and its VAT count once.
          const invoice = kind === "invoice" && supplier && i === 0
            ? { supplier_id: supplier.id, supplier_ref: inv.ref.trim(), invoice_date: inv.day || null, vat_amount: Number(inv.vat || 0) }
            : undefined;
          sheet = await api.attachReconDocument(dossierId, line.costing_line_id, d.doc_id, note || undefined, d.amount, invoice);
        }
        upload.reset();
        setNote("");
        setAmounts({});
        setKind("");
        setSupplier(null);
        setInv({ ref: "", day: "", vat: "" });
        onGiven();
        if (sheet) onChanged(sheet);
        toast.success(tr("Proof attached"));
      } catch (e) {
        setError(errMsg(e));
      }
    },
  });

  /*
   * A document chosen and not attached, or a day not saved, was lost without a
   * word when the window closed (click test, 01/01/2027).
   */
  const waiting = upload.items.length > 0;
  const dayTyped = spentOn !== (line.spent_on || "");
  const notKept = waiting
    ? tr("The document you chose is not attached to this line yet. Closing leaves it out.")
    : tr("The day you chose is not saved yet. Closing leaves it out.");
  const leaveDialog = useLeaveGuard(editable && (waiting || dayTyped), notKept);
  async function close() {
    if (editable && (waiting || dayTyped) && !(await confirm({ ...leaveQuestion(notKept), destructive: true }))) return;
    onClose();
  }

  async function saveDate() {
    setBusy(true);
    setError(null);
    try {
      onChanged(
        await api.patchReconLine(dossierId, line.costing_line_id, {
          spent_on: spentOn || null,
        }),
      );
      toast.success(tr("Saved"));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function detach(docId: string) {
    const ok = await confirm({
      title: tr("Remove this proof from the line?"),
      body: tr(
        "The document stays in the file's vault. Only its link to this budget line is removed.",
      ),
      confirmLabel: tr("Remove from line"),
    });
    if (!ok) return;
    setBusy(true);
    try {
      onChanged(await api.detachReconDocument(dossierId, line.costing_line_id, docId));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      size="lg"
      onClose={() => void close()}
      title={budgetLineName(line)}
      description={tr("What this line allowed, what was paid out on it, and the documents that prove it.")}
      footer={
        <>
          <Button variant="outline" onClick={() => void close()}>
            {tr("Close")}
          </Button>
          {editable && waiting && (
            <Button onClick={upload.start} loading={upload.busy} disabled={!kindSaid}>
              {tr("Upload and Attach")}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-5">
        <KpiRow stack>
          <KpiTile label={tr("Budget")} value={money(line.budget_ttc, currency)} hint={tr("VAT included")} />
          <KpiTile label={tr("Disbursed")} value={money(line.disbursed, currency)} hint={tr("Cash paid out")} />
          <KpiTile
            label={tr("Actual")}
            value={money(line.actual_ttc, currency)}
            hint={
              line.actual_source === "DERIVED"
                ? line.actual_ttc > 0 && cashSpent(line, line.actual_ttc) === 0
                  ? tr("Recorded on the file")
                  : editable
                    ? tr("Not confirmed yet")
                    : undefined
                : line.actual_source === "CONFIRMED"
                  ? tr("Confirmed")
                  : tr("Entered by hand")
            }
          />
          <KpiTile
            label={tr("To Account For")}
            value={money(owed(line.outstanding), currency)}
            tone={line.outstanding > 0 ? "warn" : "accent"}
          />
        </KpiRow>

        {line.over_budget && (
          <Callout tone={line.reason_missing ? "bad" : "warn"}>
            <p>
              {tv("{{amount}} over the budget.", { amount: money(-line.variance, currency) })}{" "}
              {line.variance_reason
                ? cell(line.variance_reason)
                : line.reason_required
                  ? tr("It needs a reason before the sheet can go to Finance.")
                  : tr("Your company allows this much over the budget, so no reason is needed.")}
            </p>
          </Callout>
        )}

        {editable && (
          <Field
            label={tr("Day the Money Left")}
            about={tr("The day of the payment, not of the paperwork. A receipt handed in on Friday for a payment made on Tuesday is dated Tuesday.")}
          >
            <div className="flex items-end gap-2">
              <DateField value={spentOn} onChange={setSpentOn} />
              <Button variant="outline" onClick={saveDate} loading={busy} disabled={spentOn === (line.spent_on || "")}>
                {tr("Save")}
              </Button>
            </div>
          </Field>
        )}

        <div>
          <h3 className="mb-2 text-sm font-medium text-foreground">
            {tr("Supporting documents")}
            {line.justification_required && (
              <Pill tone={line.proof_missing ? "bad" : "ok"} className="ml-2">
                {line.proof_missing ? tr("Required") : tr("Provided")}
              </Pill>
            )}
          </h3>
          {line.documents?.length ? (
            <ul className="mb-3 space-y-2">
              {line.documents.map((d) => (
                <li
                  key={d.recon_document_id}
                  className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-sm"
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left hover:text-primary-ink"
                    onClick={() =>
                      setPreview({
                        doc_id: d.doc_id,
                        title: d.note || d.original_name || tr("Supporting document"),
                      })
                    }
                  >
                    <span className="block truncate text-foreground hover:underline">
                      {d.supplier_id ? [d.supplier_name, d.supplier_ref].filter(Boolean).join(" · ") : d.note || d.original_name || tr("Supporting document")}
                    </span>
                    <span className="micro">
                      {[d.amount === null || d.amount === undefined ? null : money(d.amount, currency), Number(d.vat_amount) > 0 ? tv("VAT {{amount}}", { amount: money(d.vat_amount, currency) }) : null, cell(d.uploaded_by_name ?? ""), dateFmt(d.uploaded_at)].filter(Boolean).join(" · ")}
                    </span>
                  </button>
                  {editable && (
                    <button
                      type="button"
                      className="micro shrink-0 text-primary-ink underline"
                      onClick={() => detach(d.doc_id)}
                      disabled={busy}
                    >
                      {tr("Remove")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="micro mb-3">{tr("Nothing attached to this line yet.")}</p>
          )}

          {editable && (
            <div className="space-y-2">
              <FilePicker
                accept={PROOF_ACCEPT}
                multiple
                onPick={upload.pick}
                label={tr("Attach an invoice or receipt")}
                hint={tr("PDF, image, Word or Excel, up to 15 MB each. You can add others later.")}
              />
              <UploadList items={upload.items} onRemove={upload.remove} onRetry={upload.retry} />
              {given && !waiting && <Callout tone="info">{tr("The invoice you were entering is filled in below. Choose its file, then attach it.")}</Callout>}
              {(waiting || given) && (
                <>
                  <Field label={tr("What This Is")} required className="sm:max-w-xs">
                    <Select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                      <option value="">{tr("Choose…")}</option>
                      <option value="invoice">{tr("Supplier's Invoice")}</option>
                      <option value="receipt">{tr("Receipt or Other Paper")}</option>
                    </Select>
                  </Field>
                  {kind === "invoice" && (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label={tr("Supplier")} required>
                        <SupplierSelect value={supplier} onChange={setSupplier} />
                      </Field>
                      <Field label={tr("Supplier's Invoice Number")} required>
                        <Input value={inv.ref} onChange={(e) => setInv((v) => ({ ...v, ref: e.target.value }))} />
                      </Field>
                      <Field label={tr("Invoice Date")}>
                        <DateField value={inv.day} onChange={(day) => setInv((v) => ({ ...v, day }))} />
                      </Field>
                      {!line.is_disbursement && (
                        <Field
                          label={tr("VAT on This Line")}
                          about={tr("The VAT the invoice shows for this line. It is deducted when Finance settles the file. Leave it empty when the invoice has none.")}
                        >
                          <AmountInput className="num text-right" value={inv.vat} onChange={(vat) => setInv((v) => ({ ...v, vat }))} decimals={decimals} />
                        </Field>
                      )}
                    </div>
                  )}
                </>
              )}
              {upload.items.length > 0 && (
                <>
                  {upload.items.map((item) => (
                    <Field
                      key={item.id}
                      label={upload.items.length > 1 ? tv("Amount on {{file}}", { file: item.file.name }) : tr("Amount on the Document")}
                      hint={upload.items.length > 1 ? undefined : tr("Leave it empty when this document alone covers the line.")}
                      className="sm:max-w-xs"
                    >
                      <AmountInput
                        className="num text-right"
                        value={amounts[item.id] ?? given?.amount ?? ""}
                        onChange={(typed) => setAmounts((all) => ({ ...all, [item.id]: typed }))}
                        decimals={decimals}
                      />
                    </Field>
                  ))}
                  <Field label={tr("What This Document Is")} hint={tr("Optional. For example: demurrage, days 1 and 2.")}>
                    <Input value={note} onChange={(e) => setNote(e.target.value)} />
                  </Field>
                </>
              )}
            </div>
          )}
        </div>

        {error && <ErrorState message={error} />}
      </div>
      {confirmEl}
      {leaveDialog}
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </Modal>
  );
}

/* ═══════════════════ One reason, several lines (Q12) ══════════════════════ */

/**
 * A customs network outage holds a container an extra day and demurrage, port
 * storage and yard occupancy all move together. That is one sentence, typed
 * once, applied to the lines it explains.
 *
 * `asked`: it opened by itself, because the figure just typed goes over the
 * budget by more than the company allows (owner, 31/12/2026). It then closes on a
 * reason, or on a figure that needs none: the one typed may be the mistake.
 */
function ReasonModal({
  dossierId,
  lines,
  currency,
  decimals,
  allowance,
  seed,
  asked,
  onClose,
  onChanged,
}: {
  dossierId: string;
  lines: api.ReconLine[];
  currency: string;
  decimals: number;
  allowance: number;
  seed: api.ReconLine;
  asked: boolean;
  onClose: () => void;
  onChanged: (sheet: api.ReconSheet) => void;
}) {
  const [reason, setReason] = React.useState(seed.variance_reason || "");
  const [spent, setSpent] = React.useState(String(seed.actual_ttc));
  const [told, setTold] = React.useState(false);
  const over = Math.round((Number(spent || 0) - seed.budget_ttc) * 100) / 100;
  const owes = !asked || over > allowance;
  const [picked, setPicked] = React.useState<string[]>([seed.costing_line_id]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Offer every other line that is over budget — those are the ones a shared
  // cause plausibly explains. A line that came in under budget is not something
  // anybody needs to account for.
  const candidates = lines.filter((l) => l.over_budget);

  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  async function save() {
    setBusy(true);
    setError(null);
    try {
      if (asked && Number(spent || 0) !== seed.actual_ttc) {
        onChanged(await api.patchReconLine(dossierId, seed.costing_line_id, { actual_ttc: Number(spent || 0) }));
      }
      if (owes) onChanged(await api.applyReconReason(dossierId, reason, picked));
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={asked ? () => setTold(true) : onClose}
      dismissible={!asked}
      title={tr("Why did this cost more than budgeted?")}
      description={tr("One cause often moves several lines. Write it once and tick the lines it explains.")}
    >
      <div className="space-y-4">
        {asked && (
          <>
            <p className="text-sm text-foreground">
              {over > 0
                ? tv("{{line}} is {{amount}} over its budget of {{budget}}.", {
                    line: budgetLineName(seed),
                    amount: money(over, currency),
                    budget: money(seed.budget_ttc, currency),
                  })
                : tv("{{line}} is within its budget of {{budget}}.", { line: budgetLineName(seed), budget: money(seed.budget_ttc, currency) })}
            </p>
            <Field label={tr("Actual")} hint={tr("Typed by mistake? Correct it here.")} className="sm:max-w-xs">
              <AmountInput className="num text-right" value={spent} onChange={setSpent} decimals={decimals} />
            </Field>
          </>
        )}
        {told && <Callout tone="warn">{tr("Write the reason, or correct the amount, to go on.")}</Callout>}
        {owes && (
          <Field label={tr("Reason")} required>
            <Textarea
              // The window opens by itself, and its first stop would be the ⓘ beside the title.
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
            />
          </Field>
        )}
        {owes && candidates.length > 1 && (
          <Field label={tr("Lines This Explains")}>
            <ul className="space-y-1">
              {candidates.map((l) => (
                <li key={l.costing_line_id}>
                  <Checkbox
                    checked={picked.includes(l.costing_line_id)}
                    onCheckedChange={() => toggle(l.costing_line_id)}
                    label={
                      <span className="flex items-center gap-2">
                        <span className="text-foreground">{budgetLineName(l)}</span>
                        <span className="micro">{signed(l.variance, currency)}</span>
                      </span>
                    }
                  />
                </li>
              ))}
            </ul>
          </Field>
        )}
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          {!asked && (
            <Button variant="outline" onClick={onClose} disabled={busy}>
              {tr("Cancel")}
            </Button>
          )}
          <Button onClick={save} loading={busy} disabled={owes && (reason.trim().length < 3 || !picked.length)}>
            {owes ? tr("Save Reason") : tr("Save")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/* ═════════════════════════════ The grid row ══════════════════════════════ */

type Keeping = "saving" | "saved" | "failed";

function LineRow({
  line,
  kept,
  noted,
  editable,
  currency,
  decimals,
  draft,
  onDraft,
  onCommit,
  onConfirm,
  onOpen,
  onReason,
}: {
  line: api.ReconLine;
  /** Whether the figure typed here has reached the server. */
  kept: Keeping | undefined;
  /** A note about it follows, in a row of its own. */
  noted: boolean;
  editable: boolean;
  currency: string;
  decimals: number;
  draft: string | undefined;
  onDraft: (v: string) => void;
  onCommit: () => void;
  onConfirm: () => void;
  onOpen: () => void;
  onReason: () => void;
}) {
  const shown = draft !== undefined ? Number(draft || 0) : line.actual_ttc;
  const variance = Math.round((line.budget_ttc - shown) * 100) / 100;
  const can = useCan("MOD-76");
  const named = budgetLineName(line);
  // Offered from the cash a person took. A supplier's bill, or a payment made
  // straight from an account, needs nobody to confirm it.
  const unconfirmed =
    editable &&
    line.actual_source === "DERIVED" &&
    (line.advanced ?? line.disbursed) > 0 &&
    cashSpent(line, line.actual_ttc) > 0;
  return (
    <tr className={noted ? undefined : "border-b border-border/60 last:border-0"}>
      <td className="min-w-[9rem] py-2 pr-3">
        <button type="button" className="text-left font-medium text-foreground hover:text-primary-ink" onClick={onOpen}>
          {lineName(line)}
        </button>
        <span className="micro block">
          {[
            line.item_code,
            localName(line.container_type_en, line.container_type_fr) || line.container_type_code,
            line.is_disbursement ? tr("disbursement") : "",
            unconfirmed ? tr("not confirmed") : "",
            line.spent_on && line.actual_ttc > 0 ? tv("paid {{date}}", { date: dateFmt(line.spent_on) }) : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </td>
      <td className="num hidden whitespace-nowrap py-2 pr-3 text-right tabular-nums text-muted-foreground sm:table-cell">{money(line.budget_ttc, currency)}</td>
      <td className="num hidden whitespace-nowrap py-2 pr-3 text-right tabular-nums text-muted-foreground sm:table-cell">{money(line.disbursed, currency)}</td>
      <td className="py-2 pr-3 text-right">
        {editable ? (
          <AmountInput
            className="num ml-auto w-[8.5rem] text-right"
            value={draft !== undefined ? draft : String(line.actual_ttc)}
            onChange={onDraft}
            onBlur={onCommit}
            decimals={decimals}
            aria-label={tv("Actual spent on {{line}}", { line: named })}
          />
        ) : (
          <span className="num whitespace-nowrap tabular-nums">{money(line.actual_ttc, currency)}</span>
        )}
        {kept && (
          <span role="status" className={`micro mt-1 block ${kept === "failed" ? "text-[rgb(var(--bad))]" : kept === "saved" ? "text-[rgb(var(--ok))]" : ""}`}>
            {kept === "saved" ? tr("Saved") : kept === "failed" ? tr("Not saved") : tr("Saving…")}
          </span>
        )}
        {can("edit") && unconfirmed && draft === undefined && !kept && (
          <button
            type="button"
            className="micro mt-1 text-primary-ink underline"
            onClick={onConfirm}
            aria-label={tv("Confirm what was spent on {{line}}", { line: named })}
          >
            {tr("Confirm")}
          </button>
        )}
      </td>
      <td
        className={`num whitespace-nowrap py-2 pr-3 text-right tabular-nums ${variance < 0 ? "text-[rgb(var(--bad))]" : "text-foreground"}`}
      >
        {signed(variance, currency)}
      </td>
      <td className="py-2 pr-3 text-center">
        {line.document_count > 0 ? (
          <button type="button" className="micro text-primary-ink underline" onClick={onOpen}>
            {line.document_count}
          </button>
        ) : line.justification_required ? (
          <button
            type="button"
            className="rounded-md border border-border px-2 py-0.5 text-sm text-primary-ink hover:bg-muted"
            onClick={onOpen}
            aria-label={tv("Attach proof to {{line}}", { line: named })}
          >
            +
          </button>
        ) : (
          <span className="micro">—</span>
        )}
      </td>
      <td className="py-2 text-sm">
        {line.variance_reason ? (
          <button type="button" className="text-left text-muted-foreground hover:text-primary-ink" onClick={onReason}>
            <span className="micro line-clamp-3">{cell(line.variance_reason)}</span>
          </button>
        ) : line.reason_required ? (
          <Button size="sm" variant="outline" onClick={onReason} disabled={!editable}>
            {tr("Add Reason")}
          </Button>
        ) : (
          <span className="micro">—</span>
        )}
      </td>
    </tr>
  );
}

/** Under a line lowered below what the books already hold: nothing takes that back, and only Settle used to say so (01/01/2027). */
function UnderBooksRow({ under, currency, withFinance }: { under: api.ReconUnderBooks[]; currency: string; withFinance: boolean }) {
  if (!under.length) return null;
  return (
    <tr className="border-b border-border/60 last:border-0">
      <td colSpan={7} className="pb-3">
        {/* Held to the left of the grid, which scrolls on a phone. */}
        <Callout tone="bad" className="sticky left-0 max-w-[min(100%,calc(100vw-5rem))]">
          {under.map((u) => (
            <p key={u.cash_request_id}>
              {underBooks(u, currency)} {withFinance ? tr("Send the sheet back to Operations, who correct the line.") : waysOut(u, currency)}
            </p>
          ))}
        </Callout>
      </td>
    </tr>
  );
}

/* ═══════════════════════════════ The page ════════════════════════════════ */

/**
 * Two views under one title: one file's sheet, or every settled file added up
 * (reconciliation-views.ts). Each mounts alone, so the report never waits on a
 * sheet and the sheet never loads the report.
 */
export function ReconciliationPage() {
  const [view, setView, views] = useReconView();
  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Costing" to="/costing" />}
        title={tr("Budget Reconciliation")}
        description={
          view === "variance"
            ? tr("Every file Finance has settled, added up: what we quoted, what was budgeted and what was really spent. Services only, before VAT, with disbursements left out.")
            : `${tr("What this file really cost, line by line, with the documents that prove it and the cash handed back. Amounts include VAT.")} ${varianceRule()}`
        }
      />
      <HubTabs />
      {views.length > 0 && (
        <div className="mb-4">
          <Segmented label={tr("Reconciliation view")} value={view} onChange={setView} options={views} />
        </div>
      )}
      {view === "variance" ? <VarianceOverTime /> : <FileSheet />}
    </section>
  );
}

function FileSheet() {
  /*
   * `?dossier=<id>&line=<costing line id>` opens the sheet on that file with
   * that line's modal open. It is how Today's "Cash to Account For" sends a
   * person straight to the line that owes a receipt. `dossier` seeds the pick;
   * `line` is consumed once the sheet has the line, so closing the modal does
   * not reopen it and a later pick does not inherit it.
   */
  const [params, setParams] = useSearchParams();
  // Read once: taking the line off the address drops it.
  const location = useLocation();
  const [given, setGiven] = React.useState(() => (location.state as { invoice?: api.InvoiceToAttach } | null)?.invoice);
  const [dossierId, setDossierId] = React.useState(() => params.get("dossier") || "");
  const wantedLine = params.get("line");
  /*
   * The file's reference, for the export filename and the conversation label.
   * Resolved from the id rather than remembered from the pick (13930): the
   * screen can be deep-linked straight to a dossier_id with nothing ever
   * picked, and a remembered label would be blank in exactly that case.
   */
  const { file: pickedFile } = useDossierRef(dossierId || null);
  const dossierLabel = pickedFile?.ref ? String(pickedFile.ref) : null;
  const [busy, setBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [openLine, setOpenLine] = React.useState<string | null>(null);
  /** The lines whose reason is asked, one after the other. `asked`: the page opened it, on a figure just typed. */
  const [toExplain, setToExplain] = React.useState<{ id: string; asked: boolean }[]>([]);
  const [keeping, setKeeping] = React.useState<Record<string, Keeping | undefined>>({});
  const [ask, askUi] = usePrompt();
  const [confirm, confirmUi] = useConfirm();
  const [rejectOpen, setRejectOpen] = React.useState(false);
  const [settleOpen, setSettleOpen] = React.useState(false);
  const [fullViewOpen, setFullViewOpen] = React.useState(false);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [sendOpen, setSendOpen] = React.useState(false);
  const toast = useToast();
  const navigate = useNavigate();
  const canOpen = useCanOpenRoute();
  // MOD-76: `edit` prepares and submits, `validate` is Finance's settle or
  // send back, `export` renders and sends the statement.
  const can = useCan("MOD-76");
  const canSet = useCan("MOD-70");
  const [confirmSign, signUi] = useSigningProof();

  /**
   * Local edits, keyed by budget line.
   *
   * The footer and the meters read THESE, so the sheet re-foots on every
   * keystroke with no round trip. The server is told on blur. A refetch merges
   * rather than clobbering — overwriting a half-typed number because a
   * colleague disbursed a tranche is worse than not refreshing at all.
   */
  const [drafts, setDrafts] = React.useState<Record<string, string>>({});

  const sheet = useResource(
    () => (dossierId ? api.getReconciliation(dossierId) : Promise.resolve(null)),
    [dossierId],
  );

  /**
   * The sheet the screen is actually rendering.
   *
   * Every mutation returns the WHOLE sheet, so applying it locally saves a
   * round trip and — more importantly — keeps the grid from flickering back to
   * its previous totals between the PATCH and the refetch. The resource stays
   * the source for loading and error; this is the live copy on top of it.
   */
  const [local, setLocal] = React.useState<api.ReconSheet | null>(null);
  React.useEffect(() => { setLocal(sheet.data ?? null); }, [sheet.data]);
  const s = local;
  const currency = s?.currency || "XAF";
  const decimals = useDecimalsOf()(currency);
  const apply = React.useCallback((next: api.ReconSheet) => setLocal(next), []);

  // Q16 — "live" is the form re-footing as you type, plus a refetch when the
  // facts can have moved while you were elsewhere. Dirty fields survive it.
  React.useEffect(() => {
    if (!dossierId) return;
    const onFocus = () => sheet.reload();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [dossierId, sheet]);

  // Memoised because the live footer's useMemo depends on it — a fresh []
  // every render would re-foot the sheet on every keystroke anywhere on it.
  const lines = React.useMemo(() => s?.lines ?? [], [s]);
  const editable = s?.status === "OPEN" && s?.can_reconcile === true && !s.nothing_paid && can("edit");

  /**
   * §8.1 (owner decision B) — the Unaccounted spend tray.
   *
   * A cost posted on the file that the approved costing does not carry: the
   * entry posted (the ledger records what happened), and this is where it must
   * find a home — a budget line to be mapped onto, or the costing amended to
   * carry it. Submit stays blocked while the tray is not empty, and the
   * server's UNACCOUNTED_SPEND error carries the whole list, one list, §5.
   */
  const unaccounted = s?.unaccounted ?? [];
  const lowered = s?.under_books ?? [];
  const loweredOn = (l: api.ReconLine) => lowered.filter((u) => u.costing_line_ids.includes(l.costing_line_id));
  const [unaccountedPick, setUnaccountedPick] = React.useState<Record<string, string>>({});
  /** The budget line offered for a cost: the one picked, else the only line of
   *  the sheet that carries the same charge. A person still confirms it. */
  const budgetLineFor = (u: api.ReconUnaccounted) => {
    if (u.cost_entry_id in unaccountedPick) return unaccountedPick[u.cost_entry_id];
    const same = lines.filter((l) => u.dictionary_item_id && l.dictionary_item_id === u.dictionary_item_id);
    return same.length === 1 ? same[0].costing_line_id : "";
  };

  /** Totals recomputed from the drafts, so the footer moves with the typing. */
  const live = React.useMemo(() => {
    const now = (l: api.ReconLine) => {
      const d = drafts[l.costing_line_id];
      return d !== undefined ? Number(d || 0) : l.actual_ttc;
    };
    const actual = lines.reduce((sum, l) => sum + now(l), 0);
    const cash = lines.reduce((sum, l) => sum + cashSpent(l, now(l)), 0);
    const budget = s?.totals.budget_ttc ?? 0;
    const disbursed = s?.totals.disbursed ?? 0;
    const returned = s?.totals.returned ?? 0;
    return {
      actual: Math.round(actual * 100) / 100,
      budget,
      disbursed,
      variance: Math.round((budget - actual) * 100) / 100,
      outstanding: owed(Math.round((disbursed - cash - returned) * 100) / 100),
    };
  }, [lines, drafts, s]);

  /** `null` from `fn`: they backed out of confirming it, and nothing was done. Answers the sheet, or null. */
  async function run(fn: () => Promise<api.ReconSheet | null>) {
    setBusy(true);
    setActionError(null);
    try {
      const sheet = await fn();
      if (sheet) apply(sheet);
      return sheet;
    } catch (e) {
      setActionError(errMsg(e));
      return null;
    } finally {
      setBusy(false);
    }
  }

  /** A window says why its own step was refused, and never an older refusal. */
  const openAfresh = (setOpen: (open: boolean) => void) => {
    setActionError(null);
    setOpen(true);
  };

  /** A figure on its way to the server says so beside itself, and one over the budget is explained at once. */
  async function saveActual(line: api.ReconLine, value: number) {
    const id = line.costing_line_id;
    const now = (state: Keeping) => setKeeping((k) => ({ ...k, [id]: state }));
    now("saving");
    const next = await run(() => api.patchReconLine(dossierId, id, { actual_ttc: value }));
    now(next ? "saved" : "failed");
    if (next?.lines.find((l) => l.costing_line_id === id)?.reason_missing) {
      setToExplain((q) => (q.some((x) => x.id === id) ? q : [...q, { id, asked: true }]));
    }
    return next;
  }

  async function commitLine(line: api.ReconLine) {
    const id = line.costing_line_id;
    const typed = drafts[id];
    if (typed === undefined) return;
    const value = Number(typed || 0);
    // Refused, the figure stays as it was typed: leaving the box tries it again.
    if ((value !== line.actual_ttc || line.actual_source === "DERIVED") && !(await saveActual(line, value))) return;
    setDrafts((d) => {
      if (d[id] !== typed) return d; // typed again while it was being saved
      const { [id]: _drop, ...rest } = d;
      return rest;
    });
  }

  /** It leaves their hands here, so the two figures Finance will look at are said first. */
  async function submit() {
    const send = () => run(() => api.submitReconciliation(dossierId));
    // Something is missing: the server says what, and there is nothing to agree to yet.
    if (s?.blockers?.length || unaccounted.length) return void (await send());
    const grade = s?.grades.accountability;
    const above = s?.totals.spent_above_cash ?? 0;
    const figures = { spent: money(live.actual, currency), left: money(live.outstanding, currency), cash: money(grade?.amount ?? 0, currency), above: money(above, currency) };
    const said =
        grade?.key === "UNCONFIRMED"
          ? tv("{{spent}} was spent. {{cash}} of it is cash paid out that nobody confirmed line by line: sending the sheet confirms it. The figures are locked until Finance settles the file or sends it back.", figures)
          : live.outstanding > 0
          ? tv("{{spent}} was spent, and {{left}} is still to be handed back. The figures are locked until Finance settles the file or sends it back.", figures)
          : above > 0
          ? tv("{{spent}} was spent, {{above}} of it above the cash given and paid by the officer. The figures are locked until Finance settles the file or sends it back.", figures)
          : tv("{{spent}} was spent, and all the cash is accounted for. The figures are locked until Finance settles the file or sends it back.", figures);
    const { unpaid } = notInBooks(s?.totals ?? {}, currency);
    const ok = await confirm({
      title: tr("Send this reconciliation to Finance?"),
      body: unpaid ? `${said} ${unpaid}` : said,
      confirmLabel: tr("Submit to Finance"),
    });
    if (ok) await send();
  }

  /** One day for every line that cost something, asked once. */
  async function sameDay() {
    const paid = lines.map((l) => l.spent_on || "").filter(Boolean).sort();
    const day = await ask({
      title: tr("Same Day for All Lines"),
      description: tr("Every line that cost something gets this day. A day already given to a line is replaced."),
      label: tr("Day the Money Left"),
      type: "date",
      defaultValue: paid[paid.length - 1] || todayISO(),
      validate: (v) => (v ? null : tr("Choose the day.")),
      confirmLabel: tr("Use This Day"),
    });
    if (day && (await run(() => api.setReconDay(dossierId, day)))) toast.success(tr("Saved"));
  }

  /** The company's own amount, in francs: above it, a line over its budget needs a reason. */
  async function setAllowance() {
    setActionError(null);
    try {
      const rules = (await api.getReconciliationRules())?.value || {};
      const typed = await ask({
        title: tr("Overspend Allowance"),
        description: tr("How far over its budget a line may go before somebody has to explain it. It counts for every file."),
        label: tr("Amount in Francs"),
        type: "number",
        defaultValue: String(rules.overspend_allowance_amount ?? 1000),
        validate: (v) => (v.trim() !== "" && Number(v) >= 0 ? null : tr("Type an amount, or 0 to ask for a reason every time.")),
        confirmLabel: tr("Save"),
      });
      if (typed === null) return;
      await api.putReconciliationRules({ ...rules, overspend_allowance_amount: Number(typed) });
      toast.success(tr("Saved"));
      sheet.reload();
    } catch (e) {
      setActionError(errMsg(e));
    }
  }

  /** Map one unaccounted entry to the picked budget line. The server returns
   *  the whole sheet, so the tray and the grid update together — and mapping
   *  the LAST entry is what re-enables submit (the 422 can no longer fire). */
  async function mapUnaccounted(costEntryId: string, costingLineId: string) {
    if (await run(() => api.mapReconUnaccounted(dossierId, costEntryId, costingLineId))) {
      setUnaccountedPick((p) => {
        const { [costEntryId]: _drop, ...rest } = p;
        return rest;
      });
    }
  }

  React.useEffect(() => {
    if (!wantedLine || !lines.length) return;
    if (lines.some((l) => l.costing_line_id === wantedLine)) setOpenLine(wantedLine);
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.delete("line");
        return next;
      },
      { replace: true },
    );
  }, [wantedLine, lines, setParams]);

  /** A pick replaces the deep link: the URL stops naming a file it no longer shows. */
  const forgetDeepLink = () => {
    if (!params.has("dossier") && !params.has("line")) return;
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.delete("dossier");
        next.delete("line");
        return next;
      },
      { replace: true },
    );
  };

  const current = lines.find((l) => l.costing_line_id === openLine) || null;
  // One explained with another line's reason, or put right since, is not asked again.
  const explain = toExplain.find((x) => !x.asked || lines.some((l) => l.costing_line_id === x.id && l.reason_missing)) || null;
  const reasonSeed = lines.find((l) => l.costing_line_id === explain?.id) || null;

  return (
    <>
      <Panel title={tr("Operations File")} className="mb-4">
        <div className="max-w-md">
          <OperationsFilePicker
            label={tr("Operations file")}
            value={dossierId || null}
            onSelect={(file) => {
              setDrafts({});
              setKeeping({});
              setToExplain([]);
              forgetDeepLink();
              setDossierId(file.dossier_id);
            }}
            onClear={() => {
              setDrafts({});
              setKeeping({});
              setToExplain([]);
              forgetDeepLink();
              setDossierId("");
            }}
          />
        </div>
      </Panel>

      {!dossierId ? (
        <EmptyState
          title={tr("Pick an operations file")}
          hint={tr("The sheet reads the file's approved costing and every payment request raised on it.")}
        />
      ) : sheet.error ? (
        <ErrorState message={sheet.error} />
      ) : sheet.loading || !s ? (
        <div className="py-10 text-center micro">{tr("Loading…")}</div>
      ) : !s.can_reconcile ? (
        /* Q11 — no spend on an operations file without an approved costing, so
           there is nothing to reconcile against. Say so, and point at the fix. */
        <EmptyState
          title={tr("No approved budget on this file")}
          hint={serverWords(s.blocked_reason ?? "")}
          action={
            canOpen("/costing/costing") && (
              <Button variant="outline" onClick={() => navigate("/costing/costing")}>
                {tr("Open the Costing")}
              </Button>
            )
          }
        />
      ) : (
        <div className="space-y-4">
          {s.nothing_paid && (
            <Callout
              tone="bad"
              title={tr("Cash has not yet been disbursed for this file, so you cannot reconcile.")}
              action={
                canOpen("/payments/requests") && (
                  <Button size="sm" variant="outline" onClick={() => navigate("/payments/requests")}>
                    {tr("Payment Requests")}
                  </Button>
                )
              }
            >
              {tr("This page opens once cash is given on a payment request, or a supplier's invoice or another cost is recorded on the file.")}
            </Callout>
          )}
          <Panel
            className={s.nothing_paid ? "opacity-60" : undefined}
            title={
              <span className="flex flex-wrap items-center gap-2">
                {tr("Budget and Actual")}
                <Pill tone={statusTone(s.status)}>{statusName(s.status)}</Pill>
                {(s.revision ?? 1) > 1 && <Pill tone="mute">{tv("Revision {{n}}", { n: s.revision ?? 1 })}</Pill>}
              </span>
            }
            about={tr("Budget is the approved costing. Actual is what was really spent. To Account For is cash paid out that was neither spent nor handed back.")}
            subtitle={
              s.status === "SETTLED"
                ? tv("Settled on {{date}}. {{amount}} handed back.", { date: dateFmt(s.settled_at), amount: money(s.returned_total, currency) })
                : tr("Prepared by Operations, settled by Finance.")
            }
            action={
              <WorksheetActions
                menuLabel={tr("Reconciliation actions")}
                onChanged={sheet.reload}
                busy={busy}
                next={
                  editable
                    ? { label: tr("Submit to Finance"), onSelect: () => void submit(), loading: busy }
                    : s.status === "SUBMITTED" && can("validate")
                      ? { label: tr("Settle"), onSelect: () => openAfresh(setSettleOpen), loading: busy }
                      : null
                }
                onView={can("export") ? () => setExportOpen(true) : null}
                more={[
                  s.status === "SUBMITTED" && can("validate") && { label: tr("Send Back"), onSelect: () => openAfresh(setRejectOpen) },
                  { label: tr("Full View"), onSelect: () => setFullViewOpen(true) },
                  can("export") && { label: tr("Send…"), onSelect: () => setSendOpen(true) },
                  canSet("edit") && { label: tr("Overspend Allowance…"), onSelect: () => void setAllowance() },
                ]}
              />
            }
          >
            <div className="mb-4">
              <StepBar
                current={s.status}
                steps={[
                  { key: "OPEN", label: tr("Prepare") },
                  { key: "SUBMITTED", label: statusName("SUBMITTED") },
                  { key: "SETTLED", label: statusName("SETTLED") },
                ]}
              />
            </div>
            {/* Why the sheet is on this desk again, before its figures. */}
            {s.status === "OPEN" && (s.reject_reason || s.reopened_reason) && (
              <Callout
                tone={s.reject_reason ? "warn" : "info"}
                title={s.reject_reason ? tr("Sent Back by Finance") : trc("Reopened", "reconciliation")}
                className="mb-4"
              >
                {s.reject_reason ? cell(s.reject_reason) : serverWords(String(s.reopened_reason))}
              </Callout>
            )}
            <KpiRow stack>
              <KpiTile label={tr("Budget")} value={money(live.budget, currency)} />
              <KpiTile label={tr("Disbursed")} value={money(live.disbursed, currency)} />
              <KpiTile label={tr("Actual")} value={money(live.actual, currency)} />
              <KpiTile
                label={tr("Variance")}
                value={signed(live.variance, currency)}
                hint={budgetWord(live.variance)}
                tone={live.variance < 0 ? "warn" : "accent"}
              />
              <KpiTile
                label={tr("To Account For")}
                value={money(live.outstanding, currency)}
                tone={live.outstanding > 0 ? "warn" : "accent"}
              />
            </KpiRow>

            {/*
              Budget · Disbursed · Actual on ONE shared track with the budget
              as the denominator (§6.2): an over-run draws past the far edge
              rather than wrapping the bar — that having the same shape as
              an under-run is exactly the kind of lie a chart's there to
              stop. Redrawn on every keystroke from `live`. MeterGroup stays
              in the kit: it is what a screen wants when it means three
              separate gauges on one scale; this one wants ONE track.
            */}
            <div className="mt-4">
              <ConsumptionTrack
                budget={live.budget}
                disbursed={live.disbursed}
                actual={live.actual}
                labels={{ budget: tr("Budget"), disbursed: tr("Disbursed"), actual: tr("Actual") }}
                values={{ budget: money(live.budget, currency), disbursed: money(live.disbursed, currency), actual: money(live.actual, currency) }}
              />
            </div>

            {/* The three grades, THREE verdicts with their questions (Q17) —
                this is the one place on the sheet where the numbers stop
                speaking for themselves. */}
            <div className="mt-4">
              <GradesStrip
                grades={s.grades}
                totals={s.totals}
                currency={currency}
              />
            </div>
          </Panel>

          {actionError && <ErrorState message={actionError} />}

          {editable &&
            (s.totals.reasons_missing > 0 || s.totals.proofs_missing > 0 || (s.totals.days_missing ?? 0) > 0 || s.receipt_missing || unaccounted.length > 0 || lowered.length > 0) && (
              <Callout tone="warn" title={tr("Before It Can Go to Finance")}>
                <ul className="list-disc pl-5">
                  {lowered.map((u) => <li key={u.cash_request_id}>{underBooks(u, currency)}</li>)}
                  {unaccounted.length > 0 && (
                    <li>
                      {tn(
                        unaccounted.length,
                        "1 cost must be put on a budget line, or added to the costing and approved again.",
                        "{{n}} costs must be put on a budget line, or added to the costing and approved again.",
                      )}
                    </li>
                  )}
                  {s.totals.reasons_missing > 0 && (
                    <li>
                      {tn(
                        s.totals.reasons_missing,
                        "1 line is over budget and needs a reason.",
                        "{{n}} lines are over budget and need a reason.",
                      )}
                    </li>
                  )}
                  {s.totals.proofs_missing > 0 && (
                    <li>
                      {tn(
                        s.totals.proofs_missing,
                        "1 line needs a supporting document.",
                        "{{n}} lines need a supporting document.",
                      )}
                    </li>
                  )}
                  {(s.totals.days_missing ?? 0) > 0 && (
                    <li>
                      {tn(s.totals.days_missing ?? 0, "1 line needs the day its money left.", "{{n}} lines need the day their money left.")}{" "}
                      {tr("Open the line to give it.")}
                    </li>
                  )}
                  {s.receipt_missing && s.totals.proofs_missing === 0 && <li>{tr("Attach at least one receipt for the cash that was spent.")}</li>}
                </ul>
              </Callout>
            )}

          {/* §8.1 (owner decision B): spend the approved costing does not
              carry. Above the grid, because it is not one of the grid's lines:
              it has no budget at all, which is why it cannot sit in a row. */}
          {unaccounted.length > 0 && (
            <Panel
              title={tr("Unaccounted Spend")}
              about={tr(
                "Costs on this file that its approved costing does not carry. Put each one on a budget line, or add it to the costing and have it approved again. The sheet can then go to Finance.",
              )}
            >
              <ul className="space-y-2">
                {unaccounted.map((u) => (
                  <li
                    key={u.cost_entry_id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm text-foreground">{costName(u)}</div>
                      <span className="micro text-muted-foreground">
                        {[
                          dateFmt(u.spent_on || u.created_at),
                          costPaper(u) || (recordedBy(u) !== costName(u) ? recordedBy(u) : ""),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </div>
                    <span className="num text-sm tabular-nums text-foreground">
                      {money(u.amount)}
                    </span>
                    {editable ? (
                      <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
                        <Select
                          className="h-9 w-full sm:w-[15rem]"
                          value={budgetLineFor(u)}
                          onChange={(e) =>
                            setUnaccountedPick((p) => ({ ...p, [u.cost_entry_id]: e.target.value }))
                          }
                          aria-label={tv("Budget line for {{cost}}", { cost: costName(u) })}
                        >
                          <option value="">{tr("Pick a budget line…")}</option>
                          {lines.map((l) => (
                            <option key={l.costing_line_id} value={l.costing_line_id}>
                              {budgetLineName(l)}
                            </option>
                          ))}
                        </Select>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy || !budgetLineFor(u)}
                          onClick={() => void mapUnaccounted(u.cost_entry_id, budgetLineFor(u))}
                        >
                          {tr("Put on This Line")}
                        </Button>
                      </div>
                    ) : s.status === "OPEN" ? null : (
                      <span className="micro text-muted-foreground">
                        {s.status === "SETTLED"
                          ? tr("Settled. It reopens when the facts change.")
                          : tr("With Finance. Send it back to put this cost on a line.")}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <Panel
            className={s.nothing_paid ? "opacity-60" : undefined}
            title={tr("Lines")}
            about={tr("Every line of the approved costing, disbursements included. Type what was really spent: the totals follow.")}
            action={
              editable && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void sameDay()}>
                  {tr("Same Day for All Lines")}
                </Button>
              )
            }
          >
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-micro uppercase text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">{tr("Line")}</th>
                    <th className="hidden py-2 pr-3 text-right font-medium sm:table-cell">{tr("Budget")}</th>
                    <th className="hidden py-2 pr-3 text-right font-medium sm:table-cell">{tr("Disbursed")}</th>
                    <th className="py-2 pr-3 text-right font-medium">{tr("Actual")}</th>
                    <th className="py-2 pr-3 text-right font-medium">{tr("Variance")}</th>
                    <th className="py-2 pr-3 text-center font-medium">{tr("Proof")}</th>
                    <th className="py-2 font-medium">{tr("Reason")}</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <React.Fragment key={l.costing_line_id}>
                      <LineRow
                        line={l}
                        editable={editable}
                        currency={currency}
                        decimals={decimals}
                        draft={drafts[l.costing_line_id]}
                        kept={keeping[l.costing_line_id]}
                        noted={loweredOn(l).length > 0}
                        onDraft={(v) => {
                          setDrafts((d) => ({ ...d, [l.costing_line_id]: v }));
                          setKeeping((k) => ({ ...k, [l.costing_line_id]: undefined }));
                        }}
                        onCommit={() => commitLine(l)}
                        onConfirm={() => void saveActual(l, l.actual_ttc)}
                        onOpen={() => setOpenLine(l.costing_line_id)}
                        onReason={() => setToExplain([{ id: l.costing_line_id, asked: false }])}
                      />
                      <UnderBooksRow under={loweredOn(l)} currency={currency} withFinance={s.status === "SUBMITTED"} />
                    </React.Fragment>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-border font-medium">
                    <td className="py-2 pr-3">{tr("Total")}</td>
                    <td className="num hidden whitespace-nowrap py-2 pr-3 text-right tabular-nums sm:table-cell">{money(live.budget, currency)}</td>
                    <td className="num hidden whitespace-nowrap py-2 pr-3 text-right tabular-nums sm:table-cell">{money(live.disbursed, currency)}</td>
                    <td className="num whitespace-nowrap py-2 pr-3 text-right tabular-nums">{money(live.actual, currency)}</td>
                    <td className="num whitespace-nowrap py-2 pr-3 text-right tabular-nums">{signed(live.variance, currency)}</td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>

            {/*
              Q11: a line cannot be invented here. The costing IS the budget, so
              the fix is upstream and this says where, in one sentence.
            */}
            <p className="micro mt-3">
              {tr("Missing a line? The costing is the budget. Request an unlock, add the line there and have it approved again: it then appears here.")}{" "}
              <AccessLink to="/costing/costing" className="text-primary-ink underline">
                {tr("Open the Costing")}
              </AccessLink>
            </p>
          </Panel>

          <RecordDetails kind="dossier_reconciliation" id={s.reconciliation_id} readWith={s} />
        </div>
      )}

      {current && (
        <LineModal
          dossierId={dossierId}
          line={current}
          currency={currency}
          editable={editable}
          given={given?.costing_line_id === current.costing_line_id ? given : undefined}
          onGiven={() => setGiven(undefined)}
          onClose={() => {
            setOpenLine(null);
            setGiven(undefined);
          }}
          onChanged={apply}
        />
      )}
      {reasonSeed && (
        <ReasonModal
          dossierId={dossierId}
          lines={lines}
          currency={currency}
          decimals={decimals}
          allowance={s?.allowance.amount ?? 0}
          key={reasonSeed.costing_line_id}
          seed={reasonSeed}
          asked={explain?.asked === true}
          onClose={() => setToExplain((q) => q.filter((x) => x.id !== reasonSeed.costing_line_id))}
          onChanged={apply}
        />
      )}
      {askUi}
      {confirmUi}
      {rejectOpen && (
        <SendBackModal
          busy={busy}
          refused={actionError}
          onClose={() => setRejectOpen(false)}
          onSend={async (reason) => {
            if (await run(() => api.rejectReconciliation(dossierId, reason))) setRejectOpen(false);
          }}
        />
      )}
      {settleOpen && s && (
        <SettleModal
          dossierId={dossierId}
          lines={lines}
          currency={currency}
          decimals={decimals}
          busy={busy}
          refused={actionError}
          onClose={() => setSettleOpen(false)}
          onSettle={async (returned) => {
            const send = () => sendSigning((proof) => api.settleReconciliation(dossierId, returned, proof), confirmSign);
            if (await run(async () => (await send())?.done ?? null)) {
              setSettleOpen(false);
              toast.success(tr("File reconciled"));
            }
          }}
        />
      )}
      {signUi}
      {s && (
        <FullViewDrawer
          open={fullViewOpen}
          onClose={() => setFullViewOpen(false)}
          sheet={s}
          dossierLabel={dossierLabel}
        />
      )}
      {exportOpen && s && (
        <StatementWindow
          dossierId={dossierId}
          dossierLabel={dossierLabel}
          revision={s.revision ?? 1}
          onClose={() => setExportOpen(false)}
        />
      )}
      {sendOpen && s && (
        <SendStatementModal
          dossierId={dossierId}
          dossierLabel={dossierLabel}
          onClose={() => setSendOpen(false)}
        />
      )}
    </>
  );
}

/** Everybody who can read a direct message, but the reader. */
const COLLEAGUES: Register<Colleague> = {
  path: "/smartcomm/colleagues",
  id: (c) => c.user_id,
  name: (c) => c.full_name || c.email,
  label: () => tr("To"),
  placeholder: () => tr("Pick a person…"),
};

/**
 * Post the statement into the file's Smart Comms conversation (Q19-C). The
 * in-house channel, never an email to the client: the vault attachment is a
 * POINTER, and a pointer is secure exactly because it resolves through the
 * permission gate on every read.
 */
function SendStatementModal({
  dossierId,
  dossierLabel,
  onClose,
}: {
  dossierId: string;
  dossierLabel: string | null;
  onClose: () => void;
}) {
  const toast = useToast();
  const [target, setTarget] = React.useState<"channel" | "direct">("channel");
  const [person, setPerson] = React.useState<Picked>(null);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // POST /reconciliation/:id/statement/send is `export` on MOD-76.
  const can = useCan("MOD-76");

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const out = await api.sendReconStatement(dossierId, {
        target,
        user_id: target === "direct" ? person?.id : undefined,
        note: note.trim() || undefined,
      });
      toast.success(target === "direct" ? tr("Statement sent") : tr("Statement posted in the file's conversation"));
      void out;
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Send the Statement")}
      description={tr("It is posted in Smart Comms, inside the company. Only people who may open the file's documents can open it.")}
    >
      <div className="space-y-4">
        {error && <Callout tone="bad">{error}</Callout>}
        <Field label={tr("Send To")}>
          <div className="space-y-2">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name="recon-send-target"
                className="mt-1"
                checked={target === "channel"}
                onChange={() => setTarget("channel")}
              />
              <span>
                <span className="block text-foreground">{tr("The file's conversation")}</span>
                <span className="micro">{dossierLabel || tr("It is started if there is none yet.")}</span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name="recon-send-target"
                className="mt-1"
                checked={target === "direct"}
                onChange={() => setTarget("direct")}
              />
              <span>
                <span className="block text-foreground">{tr("Direct message")}</span>
                <span className="micro">{tr("To one person only.")}</span>
              </span>
            </label>
          </div>
        </Field>

        {target === "direct" && (
          <Field label={tr("To")} required>
            <RecordSelect of={COLLEAGUES} value={person} onChange={setPerson} />
          </Field>
        )}

        <Field label={tr("Note")} hint={tr("Optional. It is shown above the statement.")}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
        </Field>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          {can("export") && (
            <Button onClick={send} loading={busy} disabled={busy || (target === "direct" && !person)}>
              {tr("Send")}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

function SendBackModal({
  busy,
  refused,
  onClose,
  onSend,
}: {
  busy: boolean;
  refused: string | null;
  onClose: () => void;
  onSend: (reason: string) => void;
}) {
  const [reason, setReason] = React.useState("");
  // POST /reconciliation/:id/reject is Finance's `validate` on MOD-76.
  const can = useCan("MOD-76");
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Send Back to Operations")}
      description={tr("They read your reason as you write it: say which figures are wrong.")}
    >
      <div className="space-y-4">
        <Field label={tr("Reason")} required>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
        </Field>
        {refused && <ErrorState message={refused} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          {can("validate") && (
            <Button onClick={() => onSend(reason)} loading={busy} disabled={reason.trim().length < 3}>
              {tr("Send Back")}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/**
 * Finance's settlement: record what came back to the vault, per line.
 *
 * Seeded with each line's outstanding amount, because that is the answer when
 * the holder hands back everything they did not spend — which is the normal
 * case and should not need retyping. When less comes back the file can still be
 * settled, and the window says who then has how much left to account for.
 */
function SettleModal({
  dossierId,
  lines,
  currency,
  decimals,
  busy,
  refused,
  onClose,
  onSettle,
}: {
  dossierId: string;
  lines: api.ReconLine[];
  currency: string;
  decimals: number;
  busy: boolean;
  refused: string | null;
  onClose: () => void;
  onSettle: (returned: Record<string, number>) => void;
}) {
  // Asked up to what the file still has to account for: cash left on one line may
  // have paid for another, and then nobody has it to hand back.
  const fileLeft = owed(Math.round(lines.reduce((s, l) => s + l.outstanding, 0) * 100) / 100);
  const owing = fileLeft > 0 ? lines.filter((l) => l.outstanding > 0) : [];
  let notPlaced = fileLeft;
  const due = new Map(
    owing.map((l) => {
      const back = Math.min(l.outstanding, notPlaced);
      notPlaced = Math.round((notPlaced - back) * 100) / 100;
      return [l.costing_line_id, back];
    }),
  );
  const [returned, setReturned] = React.useState<Record<string, string>>(() =>
    Object.fromEntries([...due].map(([id, back]) => [id, String(back)])),
  );
  const total = Object.values(returned).reduce((s, v) => s + Number(v || 0), 0);
  // The server counts all that came back on a line, an earlier settlement's cash included.
  const figures = Object.fromEntries(
    owing.map((l) => [l.costing_line_id, Math.round((l.returned_amount + Number(returned[l.costing_line_id] || 0)) * 100) / 100]),
  );
  const asked = useDebounced(JSON.stringify(figures), 300);
  const preview = useResource(() => api.previewSettlement(dossierId, JSON.parse(asked)), [dossierId, asked]);
  // The last answer stays until the next one is in: the window would jump at every figure typed.
  const owedRef = React.useRef(preview.data);
  owedRef.current = preview.data ?? owedRef.current;
  // POST /reconciliation/:id/settle is Finance's `validate` on MOD-76.
  const can = useCan("MOD-76");

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={tr("Settle This File")}
      description={tr("Record the cash handed back. The MD is told, and no other approval is needed.")}
    >
      <div className="space-y-4">
        {owing.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-micro uppercase text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">{tr("Line")}</th>
                  <th className="py-2 pr-3 text-right font-medium">{tr("To Account For")}</th>
                  <th className="py-2 text-right font-medium">{tr("Handed Back")}</th>
                </tr>
              </thead>
              <tbody>
                {owing.map((l) => {
                  const toAccount = due.get(l.costing_line_id) ?? 0;
                  const elsewhere = Math.round((l.outstanding - toAccount) * 100) / 100;
                  return (
                    <tr key={l.costing_line_id} className="border-b border-border/60 last:border-0">
                      <td className="py-2 pr-3 text-foreground">
                        {budgetLineName(l)}
                        {elsewhere > 0 && <div className="micro">{tv("{{amount}} of its cash paid for other lines.", { amount: money(elsewhere, currency) })}</div>}
                        {l.returned_amount > 0 && <div className="micro">{tv("{{amount}} handed back before.", { amount: money(l.returned_amount, currency) })}</div>}
                      </td>
                      <td className="num py-2 pr-3 text-right tabular-nums text-muted-foreground">
                        {money(toAccount, currency)}
                      </td>
                      <td className="py-2 text-right">
                        <AmountInput
                          className="num ml-auto w-[8.5rem] text-right"
                          value={returned[l.costing_line_id] ?? "0"}
                          onChange={(v) => setReturned((r) => ({ ...r, [l.costing_line_id]: v }))}
                          decimals={decimals}
                          aria-label={tv("Handed back on {{line}}", { line: budgetLineName(l) })}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="font-medium">
                  <td className="py-2 pr-3">{tr("Total")}</td>
                  <td className="num py-2 pr-3 text-right tabular-nums">{money(fileLeft, currency)}</td>
                  <td className="num py-2 text-right tabular-nums">{money(total, currency)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <Callout tone="ok">
            {tr("All the cash paid out on this file is accounted for. Nothing to hand back.")}
          </Callout>
        )}
        {preview.error && <ErrorState message={preview.error} />}
        {!preview.error && owedRef.current && <StillOwed left={owedRef.current} />}
        {!preview.error && owedRef.current && <NotInBooks left={owedRef.current} />}
        {refused && <ErrorState message={refused} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          {can("validate") && (
            <Button
              onClick={() => onSettle(figures)}
              loading={busy}
            >
              {tr("Settle")}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** What was spent and this settlement does not write, so "accounted for" is not read as "all of it is in the books". */
function NotInBooks({ left }: { left: api.SettlementPreview }) {
  const said = Object.values(notInBooks(left, left.currency)).filter(Boolean);
  if (!said.length) return null;
  return (
    <Callout tone="warn" title={tr("Not in the Books")}>
      {said.map((words) => <p key={words}>{words}</p>)}
    </Callout>
  );
}

/** Who still answers for what, said before the file is settled: it does not wait for them. */
function StillOwed({ left }: { left: api.SettlementPreview }) {
  if (!left.held.length && !(left.unheld > 0)) return null;
  return (
    <Callout tone="warn" title={tr("Still to Account For")}>
      <ul className="list-disc pl-5">
        {left.held.map((h) => {
          const said = { name: h.holder_name || "", amount: money(h.amount, left.currency), record: h.cash_request_ref || "" };
          return (
            <li key={`${h.cash_request_id}:${h.holder_user_id}`}>
              {h.holder_name
                ? tv("{{name}} still has {{amount}} to account for, on payment request {{record}}.", said)
                : tv("{{amount}} is still to account for on payment request {{record}}.", said)}
            </li>
          );
        })}
        {left.unheld > 0 && (
          <li>
            {tv("{{amount}} was paid without a cash advance, so nobody is held to it. Check what was spent before you settle.", {
              amount: money(left.unheld, left.currency),
            })}
          </li>
        )}
      </ul>
      {left.held.length > 0 && (
        <p className="mt-2">{tr("You can settle the file now. This cash stays open on the advance until it is justified or handed back.")}</p>
      )}
    </Callout>
  );
}
