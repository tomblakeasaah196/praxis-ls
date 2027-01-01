/**
 * Régie d'avance — the detail surface (Landing B).
 *
 * WHAT THIS EXISTS TO FIX. Landing A (10717) built the whole retirement half of
 * KB §6.8 — retire, query, write off, un-age — and shipped it over HTTP only.
 * `costing-api.ts` exported exactly `listRegie` and `issueRegie`, so the UI
 * could put money INTO 581 and had no way to take it out. An advance could be
 * opened and never closed from the product, which is the same shape of defect
 * as costing's `APPROVED_LOCKED` (a lock with no key).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ONE RULE THIS FILE FOLLOWS THROUGHOUT: derive nothing that the server
 * already derived.
 *
 * `GET /regie/:id` returns `open_balance`, `days_to_window`, `is_aged`,
 * `is_due_soon` and — the important one — `next`, which is `rules.NEXT[state]`.
 * Every action below is enabled from `next` and from the server's own
 * preconditions, never from a state comparison written here. A second copy of
 * the state machine in TSX is how the two drift, and the drift always shows up
 * as the UI offering an action the API then refuses.
 *
 * The same goes for the balance: `open = amount - justified - returned` is the
 * number aging keys off and the ledger posts against. Recomputing it here would
 * create a second implementation of the only figure that matters.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import * as React from "react";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { Textarea } from "@/components/ui/textarea";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Panel } from "@/components/ui/panel";
import { ErrorState, EmptyState } from "@/components/ui/states";
import { Pill, type Tone } from "@/components/ui/pill";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { useUpload } from "@/lib/use-upload";
import { usePrompt } from "@/components/ui/use-prompt";
import { useCan } from "@/lib/route-access";
import { useResource, errMsg } from "@/lib/use-resource";
import { useExchange } from "@/lib/use-exchange";
import { AmountInput } from "@/components/amount-input";
import { OtherAmount } from "@/components/other-amount";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { money, num, dateFmt, todayISO } from "@/lib/format";
import { heldTotal } from "@/lib/held-total";
import { tn, tr, trc, tv } from "@/lib/i18n";
import * as api from "@/lib/costing-api";
import { regieStateLabel, regieTone } from "./regie-model";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { RecordDetails } from "@/components/record-details";

/** What a cost proof may be (Q8) — whatever the supplier actually sent. The
 *  server sniffs the bytes; this is the courtesy that stops a slow upload of
 *  something that was never going to be accepted. 15 MB, because a multi-page
 *  colour scan of a customs file clears 5 MB routinely (13801). */
const PROOF_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx";
const PROOF_MAX_BYTES = 15 * 1024 * 1024;

const KIND_LABEL: Record<api.RegieRetirementKind, string> = {
  RECEIPT: "Receipt",
  CASH_RETURN: "Cash returned",
  WRITE_OFF: "Written off",
};

/**
 * Days-to-window as a sentence, from the ROW's own `policy_window_days`.
 *
 * The window is frozen onto each advance at issue precisely so that changing
 * the tenant default cannot retroactively age advances already in flight — so
 * this reads what the server sent and never a constant of its own.
 */
export function WindowPill({
  days,
  aged,
}: {
  days?: number | null;
  aged?: boolean;
}) {
  if (aged) return <Pill tone="bad">{tr("Aged")}</Pill>;
  if (days == null) return <span className="text-muted-foreground">—</span>;
  if (days < 0)
    return <Pill tone="bad">{tn(Math.abs(days), "{{n}} day overdue", "{{n}} days overdue")}</Pill>;
  if (days === 0) return <Pill tone="warn">{trc("Due today", "advance")}</Pill>;
  return (
    <Pill tone={days <= 2 ? "warn" : "mute"}>
      {tn(days, "{{n}} day left", "{{n}} days left")}
    </Pill>
  );
}

/** One figure in the balance header. */
function Figure({
  label,
  value,
  strong,
}: {
  label: string;
  value: React.ReactNode;
  strong?: boolean;
}) {
  return (
    <div>
      <div className="text-micro uppercase text-muted-foreground">{label}</div>
      <div
        className={
          strong
            ? "num text-title font-semibold tabular-nums text-foreground"
            : "num tabular-nums text-foreground"
        }
      >
        {value}
      </div>
    </div>
  );
}

/* ─────────────────────────── The holder's own view ─────────────────────── */

/**
 * "My advances" — the missing half of the flow.
 *
 * Every other régie surface is finance-facing, but the person who owes the
 * receipts is the holder, and nothing asked them for any. An advance nobody
 * chases ages by default, which makes the 4211 reclassification routine instead
 * of exceptional — so this panel exists to make the obligation visible to the
 * one person who can discharge it.
 *
 * Self-scoped server-side (`GET /regie/mine` reads the session, not a
 * parameter), so it renders for any authenticated user with no MOD-49 grant.
 * Renders nothing at all when the holder owes nothing — an empty card on every
 * dashboard in the company would be noise.
 */
export function MyAdvances({
  onManage,
}: {
  /** Open the detail view. Omit on surfaces where the holder only needs to see
   *  what is outstanding (a dashboard) rather than act on it. */
  onManage?: (id: string) => void;
}) {
  const { data, error } = useResource(() => api.myRegie(), []);
  const rows = data || [];
  if (error) return <ErrorState message={error} />;
  if (rows.length === 0) return null;

  const owed = heldTotal(rows);

  return (
    <Panel
      title={tr("My Advances")}
      // @prose:keep a count and an amount
      subtitle={tv("{{n}} open · {{amount}} to justify", { n: num(rows.length), amount: money(owed.amount, owed.currency) })}
      className="mb-4"
    >
      <ul className="divide-y divide-border">
        {rows.map((r) => (
          <li
            key={r.regie_advance_id}
            className="flex flex-wrap items-center justify-between gap-3 py-2"
          >
            <div className="min-w-0">
              <div className="num font-medium text-foreground">
                {r.doc_number || r.ref || r.regie_advance_id.slice(0, 8)}
              </div>
              <div className="text-micro text-muted-foreground">
                {trc("Issued", "advancedate")} {dateFmt(r.issued_on)}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="num tabular-nums text-foreground">
                {money(r.open_balance, r.currency)}
              </span>
              <WindowPill days={r.days_to_window} aged={r.is_aged} />
              {onManage && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onManage(r.regie_advance_id)}
                >
                  {tr("File receipt")}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/* ───────────────────────── Retire (receipt / cash return) ──────────────── */

/**
 * Recording a receipt or returned cash.
 *
 * `dossier_id` is required for a RECEIPT and meaningless otherwise: 4731 is
 * `requires_analytic`, so the ledger trigger refuses a NULL dossier on that
 * leg. The form mirrors the server's refinement rather than inventing a rule —
 * and deliberately does NOT enforce proof, because whether an undocumented
 * receipt is refused is `finance.regie.require_proof_for_receipt`, a tenant
 * setting. Hardcoding it here would take that decision away from the tenant.
 *
 * WRITE_OFF is not offered here even though the API accepts it as a `kind`; it
 * has its own `approve`-gated action, because it gives up on money rather than
 * accounting for it.
 */
/**
 * What the holder can still declare (15570): the open balance less what they
 * have already declared and Finance has not yet checked. The server refuses
 * the rest as OVER_CLAIMED; Finance's own forms post at once and see the
 * plain open balance.
 */
function declarable(advance: api.RegieDetail, self: boolean): number {
  const open = Number(advance.open_balance ?? 0);
  if (!self) return open;
  const waiting = (advance.claims || [])
    .filter((c) => c.status === "PENDING")
    .reduce((s, c) => s + Number(c.amount || 0), 0);
  return Math.max(0, Math.round((open - waiting) * 100) / 100);
}

/** A window about money opens with all of it typed in, ready to be sent (CST-24). */
const whole = (left: number) => (left > 0 ? String(left) : "");

function RetireForm({
  advance,
  onClose,
  onSaved,
  port,
}: {
  advance: api.RegieDetail;
  onClose: () => void;
  onSaved: () => void;
  port: api.RegiePort;
}) {
  // The holder (My Requests) cannot search every file: they pick from the
  // files they work on, the same list their payment requests offer.
  const myFiles = useResource(
    () => (port.self ? api.myRequestFiles() : Promise.resolve([] as api.MyFile[])),
    [port],
  );
  // "/operations", not "/dossiers" — operations_file.routes.js:66 is the only
  // module that serves dossiers, and every other call site in the client uses
  // this path. "/dossiers" 404s, which would have left this picker permanently
  // empty and made the RECEIPT path unusable.
  const open = declarable(advance, port.self);
  const decimals = useDecimalsOf()(advance.currency);
  const [f, setF] = React.useState({
    kind: "RECEIPT" as const,
    amount: whole(open),
    dossier_id: "",
    proof_vault_id: "",
    memo: "",
    entry_date: todayISO(),
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const amt = Number(f.amount);
  const overRetired = f.amount !== "" && amt > open;
  const needsDossier = f.kind === "RECEIPT" && !f.dossier_id;

  /**
   * The proof is a document, not a uuid to paste — the last paste-a-uuid box
   * in the finance domain, replaced by the engine (CLAUDE.md rule 3).
   *
   * `autoStart: false`: the upload goes out on Save, at which moment the
   * form's own required Operations-file field is guaranteed set (Save is
   * disabled without it), so `send` reads the CURRENT `f.dossier_id` — no
   * stale closure, and there is no dossier-less path from this box. That
   * dossier_id is what unlocks the server's COST_PROOF widening (15 MB,
   * pdf/image/word/excel, sniffed — document_vault.controller.js).
   *
   * `profile: "document"` is required, not cosmetic: auto-levelling a customs
   * scan makes it stop matching the paper, and document_signature takes its
   * artifact_hash from the vault row's content_hash.
   *
   * The vault id lands on the form state exactly where `proof_vault_id`
   * always flowed — the retire payload. The field stays OPTIONAL client-side
   * (no `required`): whether an undocumented receipt is refused is the tenant
   * setting `finance.regie.require_proof_for_receipt`, decided in regie.service
   * — not here.
   */
  const upload = useUpload<{ doc_id: string }>({
    profile: "document",
    autoStart: false,
    maxBytes: PROOF_MAX_BYTES,
    send: (file, ctx) =>
      port.uploadProof(
        advance.regie_advance_id,
        file,
        { dossier_id: f.dossier_id },
        { onProgress: ctx.onProgress, signal: ctx.signal },
      ),
  });
  // The holder's receipt is checked by Finance against its document, so the
  // holder must attach one (15570). Finance's own entry keeps the tenant's
  // require_proof_for_receipt setting, decided on the server.
  const needsProof = port.self && !f.proof_vault_id && upload.items.length === 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // A picked file goes out FIRST: the proof_vault_id the retirement
      // receives is the vault's answer, and a second Save after a failed
      // upload is a no-op re-send of nothing (the item is already success).
      let proofId = f.proof_vault_id;
      if (f.kind === "RECEIPT" && upload.items.length > 0) {
        const out = await upload.start();
        if (!out.ok) throw new Error(tr("The proof document did not upload. Remove it, or try again."));
        if (out.results.length > 0) {
          proofId = out.results[0].doc_id;
          set("proof_vault_id", proofId);
        }
      }
      await port.retire(advance.regie_advance_id, {
        kind: f.kind,
        amount: amt,
        dossier_id: f.kind === "RECEIPT" ? f.dossier_id : undefined,
        proof_vault_id: proofId || undefined,
        memo: f.memo || undefined,
        entry_date: f.entry_date,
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
      title={tr("Justify With a Receipt")}
      description={
        port.self
          ? `${tr("You can still declare")} ${money(open, advance.currency)}. ${tr("Finance checks the receipt before anything is recorded.")}`
          : tv("Open balance {{amount}}. A receipt posts Dr 4731 per operations file and credits 581. Unspent cash goes back through Return Unspent Cash.", {
              amount: money(open, advance.currency),
            })
      }
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 lg:grid-cols-2">
          <Field
            label={tr("Amount")}
            required
            error={
              overRetired
                ? tv("Cannot retire more than the open balance ({{amount}})", { amount: money(open, advance.currency) })
                : undefined
            }
          >
            <AmountInput
              className="num text-right"
              decimals={decimals}
              value={f.amount}
              onChange={(v) => set("amount", v)}
            />
          </Field>
          {f.kind === "RECEIPT" && !port.self && (
            // The picker writes its own label: inside a Field it was drawn twice.
            <OperationsFilePicker
              label={tr("Operations File")}
              about={tr("4731 is analytical: a receipt must say which operations file it belongs to.")}
              required
              value={f.dossier_id || null}
              onSelect={(picked) => set("dossier_id", picked.dossier_id)}
              onClear={() => set("dossier_id", "")}
            />
          )}
          {f.kind === "RECEIPT" && port.self && (
            <Field label={tr("Operations File")} required about={tr("The file this money was spent on.")}>
              <Select
                value={f.dossier_id}
                onChange={(e) => set("dossier_id", e.target.value)}
              >
                <option value="">{trc("Choose a file", "dossier")}</option>
                {(myFiles.data || []).map((d) => (
                  <option key={d.dossier_id} value={d.dossier_id}>
                    {d.client_name ? `${d.ref} · ${d.client_name}` : d.ref}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {!port.self && (
            <Field label={tr("Date")} required>
              <DateField
                value={f.entry_date}
                onChange={(iso) => set("entry_date", iso)}
              />
            </Field>
          )}
          {f.kind === "RECEIPT" && (
            <Field
              label={tr("Proof Document")}
              required={port.self}
              hint={
                port.self
                  ? tr("The receipt or invoice for this cash. Finance checks it before anything is recorded.")
                  : tr("The receipt or invoice for this cash. Your company's finance settings say whether it is required.")
              }
            >
              <div className="space-y-2">
                <FilePicker
                  accept={PROOF_ACCEPT}
                  onPick={(files) => void upload.pick(files)}
                  label={tr("Attach the receipt or invoice")}
                  hint={tr("PDF, image, Word or Excel, up to 15 MB. It uploads when you save.")}
                />
                <UploadList items={upload.items} onRemove={upload.remove} onRetry={upload.retry} />
              </div>
            </Field>
          )}
        </div>
        <Field label={tr("Memo")}>
          <Textarea
            rows={2}
            value={f.memo}
            onChange={(e) => set("memo", e.target.value)}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || f.amount === "" || amt <= 0 || overRetired || needsDossier || needsProof}
          onCancel={onClose}
          saveLabel={port.self ? tr("Submit for Checking") : tr("Record retirement")}
        />
      </form>
    </Modal>
  );
}

/* ───────────────────────── Return unspent cash ─────────────────────────── */

/**
 * Unspent cash back into a cash box the holder names (TRX-41): Dr that box's
 * own ledger account / Cr 581. The box decides the debit, so cash handed back
 * at a branch never lands in head office's till in the books.
 */
function ReturnCashForm({
  advance,
  onClose,
  onSaved,
  port,
}: {
  advance: api.RegieDetail;
  onClose: () => void;
  onSaved: () => void;
  port: api.RegiePort;
}) {
  const open = declarable(advance, port.self);
  const decimals = useDecimalsOf()(advance.currency);
  // Finance sees every treasury account with a ledger account, cash boxes
  // first; the holder sees the active cash boxes, by name only.
  const { data: boxes } = useResource(() => port.cashBoxes(), [port]);
  const choices = boxes || [];
  const [f, setF] = React.useState({
    amount: whole(open),
    treasury_account_id: "",
    memo: "",
    entry_date: todayISO(),
    account_amount: "",
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const amt = Number(f.amount);
  // The holder declares what they hand back; Finance, who posts it, sees what it is in the box.
  const box = port.self ? null : choices.find((b) => b.treasury_account_id === f.treasury_account_id);
  const exchange = useExchange({ account: box, currency: advance.currency, amount: amt, on: f.entry_date });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await port.returnCash(advance.regie_advance_id, {
        amount: amt,
        treasury_account_id: f.treasury_account_id,
        memo: f.memo || undefined,
        entry_date: f.entry_date,
        account_amount: exchange.crosses && f.account_amount ? Number(f.account_amount) : undefined,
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
      title={tr("Return Unspent Cash")}
      description={
        port.self
          ? `${tr("You can still declare")} ${money(open, advance.currency)}. ${tr("Finance confirms the cash reached the box before anything is recorded.")}`
          : tv("Open balance {{amount}}. The cash box you choose is debited and 581 is credited.", {
              amount: money(open, advance.currency),
            })
      }
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 lg:grid-cols-2">
          <Field label={tr("Cash Box")} required>
            <Select
              value={f.treasury_account_id}
              // What was typed for one box is not money of another's currency.
              onChange={(e) => setF((s) => ({ ...s, treasury_account_id: e.target.value, account_amount: "" }))}
            >
              <option value="">{tr("Choose a cash box")}</option>
              {choices.map((b) => (
                <option key={b.treasury_account_id} value={b.treasury_account_id}>
                  {b.label || b.coa_code}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={exchange.currency === "XAF" ? tr("Amount") : tv("Amount ({{currency}})", { currency: exchange.currency })}
            required
            about={tr("What is still open. Type less to return a part of it.")}
            error={
              amt > open
                ? tv("Cannot return more than the open balance ({{amount}})", { amount: money(open, advance.currency) })
                : undefined
            }
          >
            <AmountInput
              className="num text-right"
              decimals={decimals}
              value={f.amount}
              onChange={(v) => setF((s) => ({ ...s, amount: v, account_amount: "" }))}
            />
          </Field>
          {exchange.crosses && (
            <OtherAmount
              side="account"
              exchange={exchange}
              label={tv("Amount That Arrives ({{currency}})", { currency: exchange.accountCurrency })}
              about={tr("Worked out at the day's rate. Type what really reached the account if it was another amount.")}
              value={f.account_amount}
              onChange={(v) => set("account_amount", v)}
            />
          )}
          {!port.self && (
            <Field label={tr("Date")} required>
              <DateField
                value={f.entry_date}
                onChange={(iso) => set("entry_date", iso)}
              />
            </Field>
          )}
        </div>
        <Field label={tr("Memo")}>
          <Textarea
            rows={2}
            value={f.memo}
            onChange={(e) => set("memo", e.target.value)}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || !f.treasury_account_id || amt <= 0 || amt > open}
          onCancel={onClose}
          saveLabel={port.self ? tr("Submit for Checking") : tr("Return cash")}
        />
      </form>
    </Modal>
  );
}

/* ───────────────────────── Query / write-off / un-age ──────────────────── */

/** A hold placed on an advance pending justification. No posting. */
function QueryForm({
  advance,
  onClose,
  onSaved,
}: {
  advance: api.RegieDetail;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.queryRegie(advance.regie_advance_id, reason);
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
      title={tr("Query advance")}
      description={tr("A hold, not a verdict: a queried advance can still be justified, or written off if it proves unrecoverable. Nothing is posted.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Reason")} required>
          <Textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || !reason.trim()}
          onCancel={onClose}
          saveLabel={tr("Place query")}
        />
      </form>
    </Modal>
  );
}

/**
 * Write-off — Dr 658 / Cr 581, reachable only from QUERIED.
 *
 * `approve`-gated and may open the tenant's workflow chain, so the response can
 * legitimately come back pending rather than posted; the caller reloads either
 * way and the state pill tells the truth.
 */
function WriteOffForm({
  advance,
  onClose,
  onSaved,
}: {
  advance: api.RegieDetail;
  onClose: () => void;
  onSaved: () => void;
}) {
  const open = Number(advance.open_balance ?? 0);
  const decimals = useDecimalsOf()(advance.currency);
  const [f, setF] = React.useState({
    amount: whole(open),
    memo: "",
    entry_date: todayISO(),
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const amt = Number(f.amount);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.writeOffRegie(advance.regie_advance_id, {
        amount: amt,
        memo: f.memo || undefined,
        entry_date: f.entry_date,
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
      title={tr("Write off advance")}
      description={tr("Gives up on recovering the money: Dr 658 sundry charges / Cr 581. This is an approval, and may go through your company's approval chain.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 lg:grid-cols-2">
          <Field
            label={tr("Amount")}
            required
            about={tr("What is still open. Type less to write off a part of it.")}
            error={
              amt > open
                ? tv("Cannot write off more than the open balance ({{amount}})", { amount: money(open, advance.currency) })
                : undefined
            }
          >
            <AmountInput
              className="num text-right"
              decimals={decimals}
              value={f.amount}
              onChange={(v) => set("amount", v)}
            />
          </Field>
          <Field label={tr("Date")} required>
            <DateField
              value={f.entry_date}
              onChange={(iso) => set("entry_date", iso)}
            />
          </Field>
        </div>
        <Field label={tr("Memo")}>
          <Textarea
            rows={2}
            value={f.memo}
            onChange={(e) => set("memo", e.target.value)}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || amt <= 0 || amt > open}
          onCancel={onClose}
          saveLabel={tr("Write off")}
        />
      </form>
    </Modal>
  );
}

/**
 * Un-age — reverses the aging reclassification (Dr 581 / Cr 4211) when the
 * holder produces receipts late.
 *
 * Advances aged before 10717 carry no `aged_entry_id`; the server refuses those
 * explicitly rather than posting a second, unlinked entry, and that refusal is
 * surfaced here as the server's own message.
 */
function UnageForm({
  advance,
  onClose,
  onSaved,
}: {
  advance: api.RegieDetail;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = React.useState({ reason: "", entry_date: todayISO() });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.unageRegie(advance.regie_advance_id, {
        reason: f.reason || undefined,
        entry_date: f.entry_date,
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
      title={tr("Un-age advance")}
      description={tr("The holder justified late: move the balance back out of the 4211 receivable and into 581 so receipts can post against it again.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 lg:grid-cols-2">
          <Field label={tr("Date")} required>
            <DateField
              value={f.entry_date}
              onChange={(iso) => set("entry_date", iso)}
            />
          </Field>
        </div>
        <Field label={tr("Reason")}>
          <Textarea
            rows={2}
            value={f.reason}
            onChange={(e) => set("reason", e.target.value)}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          onCancel={onClose}
          saveLabel={tr("Un-age")}
        />
      </form>
    </Modal>
  );
}

/* ───────────────────────── Declarations to check (15570) ────────────────── */

const CLAIM_TONE: Record<api.RegieClaim["status"], Tone> = {
  PENDING: "warn",
  CONFIRMED: "ok",
  RETURNED: "bad",
};
const CLAIM_LABEL: Record<api.RegieClaim["status"], string> = {
  PENDING: "Waiting for Finance",
  CONFIRMED: "Confirmed",
  RETURNED: "Sent Back",
};

/**
 * What the holder declared: a receipt or cash handed back. A declaration posts
 * nothing; Finance confirms it, which records the retirement and posts it, or
 * sends it back with a reason. The holder can never confirm their own (the
 * server refuses NOT_YOURS_TO_CONFIRM), so the buttons are Finance's only.
 */
function ClaimsPanel({
  advance,
  port,
  onChanged,
  onOpenProof,
}: {
  advance: api.RegieDetail;
  port: api.RegiePort;
  onChanged: () => void;
  onOpenProof: (doc: VaultPreviewDocument) => void;
}) {
  const can = useCan("MOD-49");
  // Finance's check is MOD-49 `edit`, as POST /regie/claims/:id/* is guarded.
  const decide = !port.self && can("edit");
  const [prompt, promptUi] = usePrompt();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const claims = advance.claims || [];
  if (claims.length === 0) return null;

  async function run(claimId: string, call: () => Promise<unknown>) {
    setBusy(claimId);
    setError(null);
    try {
      await call();
      onChanged();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  async function confirmClaim(c: api.RegieClaim) {
    const date = await prompt({
      title: tr("Confirm This Declaration?"),
      description:
        c.kind === "RECEIPT"
          ? tr(
              "The receipt is recorded and posted: Dr 4731 for its operations file, Cr 581.",
            )
          : tr("The cash is recorded as back in the box: Dr the box, Cr 581."),
      label: tr("Posting Date"),
      type: "date",
      defaultValue: todayISO(),
      confirmLabel: tr("Confirm and Post"),
    });
    if (date === null) return;
    await run(c.regie_claim_id, () =>
      api.confirmRegieClaim(c.regie_claim_id, {
        entry_date: date || undefined,
      }),
    );
  }

  async function returnClaim(c: api.RegieClaim) {
    const reason = await prompt({
      title: tr("Send This Back?"),
      description: tr(
        "Nothing is posted. The holder sees your reason and can declare again.",
      ),
      label: tr("Reason"),
      multiline: true,
      validate: (v) =>
        v.trim() ? null : tr("Say why, so the holder can fix it."),
      confirmLabel: tr("Send Back"),
    });
    if (!reason) return;
    await run(c.regie_claim_id, () =>
      api.returnRegieClaim(c.regie_claim_id, reason),
    );
  }

  return (
    <Panel
      title={tr("Declarations")}
      subtitle={tr(
        "What the holder declared. Nothing posts until Finance confirms it.",
      )}
    >
      {error && <ErrorState message={error} />}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-micro uppercase text-muted-foreground">
              <th className="py-2 pr-3 font-medium">{tr("Declared")}</th>
              <th className="py-2 pr-3 font-medium">{tr("Kind")}</th>
              <th className="py-2 pr-3 text-right font-medium">
                {tr("Amount")}
              </th>
              <th className="py-2 pr-3 font-medium">{tr("Status")}</th>
              <th className="py-2 font-medium" />
            </tr>
          </thead>
          <tbody>
            {claims.map((c) => (
              <tr
                key={c.regie_claim_id}
                className="border-b border-border/60 align-top last:border-0"
              >
                <td className="py-2 pr-3">
                  <div>{dateFmt(c.submitted_at)}</div>
                  {c.submitted_by_name && (
                    <div className="text-xs text-muted-foreground">
                      {c.submitted_by_name}
                    </div>
                  )}
                </td>
                <td className="py-2 pr-3">
                  {c.kind === "RECEIPT" ? tr("Receipt") : tr("Cash Returned")}
                  {c.memo && (
                    <div className="text-xs text-muted-foreground">
                      {c.memo}
                    </div>
                  )}
                </td>
                <td className="num py-2 pr-3 text-right tabular-nums">
                  {money(c.amount, advance.currency)}
                </td>
                <td className="py-2 pr-3">
                  <Pill tone={CLAIM_TONE[c.status]}>
                    {tr(CLAIM_LABEL[c.status])}
                  </Pill>
                  {c.status === "RETURNED" && c.decision_reason && (
                    <div className="mt-1 text-xs text-muted-foreground">
                      {c.decision_reason}
                    </div>
                  )}
                </td>
                <td className="py-2">
                  <div className="flex flex-wrap justify-end gap-2">
                    {c.proof_vault_id && !port.self && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          onOpenProof({
                            doc_id: c.proof_vault_id!,
                            title: tr("Receipt"),
                          })
                        }
                      >
                        {tr("Open Receipt")}
                      </Button>
                    )}
                    {decide && c.status === "PENDING" && (
                      <Button
                        size="sm"
                        loading={busy === c.regie_claim_id}
                        onClick={() => void confirmClaim(c)}
                      >
                        {tr("Confirm")}
                      </Button>
                    )}
                    {!port.self && can("edit") && c.status === "PENDING" && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy === c.regie_claim_id}
                        onClick={() => void returnClaim(c)}
                      >
                        {tr("Send Back")}
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {promptUi}
    </Panel>
  );
}

/* ───────────────────────────── The detail view ─────────────────────────── */

type Dialog = "retire" | "return" | "query" | "writeoff" | "unage" | null;

/**
 * Balance header + retirement ledger + the actions the SERVER says are
 * available.
 *
 * Action gating reads `advance.next` (the server's `NEXT[state]`) plus the two
 * preconditions the rules module documents:
 *   - write-off is reachable only from QUERIED (KB §6.8 step 5 writes off only
 *     what was first held as a query);
 *   - un-age only makes sense while the balance is sitting in 4211.
 * Everything else — over-retirement, missing proof, a closed advance — is left
 * to the server, which refuses with a message this renders verbatim.
 */
export function RegieDetail({
  advanceId,
  onChanged,
  port = api.FINANCE_ADVANCES,
}: {
  advanceId: string;
  onChanged?: () => void;
  /** Finance's register (the default), or the holder's own (My Requests,
   *  TRX-72): a receipt or returned cash, never a query, write-off or un-age. */
  port?: api.RegiePort;
}) {
  const { data, error, loading, reload } = useResource(
    () => port.get(advanceId),
    [advanceId, port],
  );
  const [dialog, setDialog] = React.useState<Dialog>(null);
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);

  const done = () => {
    reload();
    onChanged?.();
  };

  if (loading) return <div className="text-muted-foreground">{tr("Loading…")}</div>;
  if (error) return <ErrorState message={error} />;
  if (!data) return <EmptyState title={tr("Advance not found")} />;

  const a = data;
  const next = a.next || [];
  const closed = a.state === "JUSTIFIED";
  const canRetire = !closed && next.length > 0;
  const canQuery = !port.self && next.includes("QUERIED");
  const canWriteOff = !port.self && a.state === "QUERIED";
  const canUnage = !port.self && a.state === "AGED_UNJUSTIFIED";
  const rows = a.retirements || [];

  return (
    <div className="space-y-5">
      <Panel
        title={a.doc_number || a.ref || a.regie_advance_id.slice(0, 8)}
        subtitle={`${tr("Régie d'avance")} · ${a.currency || "XAF"}`}
        action={<Pill tone={regieTone(a.state)}>{regieStateLabel(a.state)}</Pill>}
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Figure label={trc("Issued", "given")} value={money(a.amount, a.currency)} />
          <Figure
            label={trc("Justified", "amount")}
            value={money(a.justified_amount, a.currency)}
          />
          <Figure
            label={trc("Returned", "amount")}
            value={money(a.returned_amount, a.currency)}
          />
          <Figure
            label={trc("Open", "amount")}
            value={money(a.open_balance, a.currency)}
            strong
          />
          <div>
            <div className="text-micro uppercase text-muted-foreground">
              {trc("Window", "advance")}
            </div>
            <div className="mt-1">
              <WindowPill days={a.days_to_window} aged={a.is_aged} />
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4">
          {canRetire && (
            <Button onClick={() => setDialog("retire")}>
              {tr("Justify")}
            </Button>
          )}
          {canRetire && (
            <Button variant="outline" onClick={() => setDialog("return")}>
              {tr("Return Unspent Cash")}
            </Button>
          )}
          {canQuery && (
            <Button variant="outline" onClick={() => setDialog("query")}>
              {trc("Query", "button")}
            </Button>
          )}
          {canWriteOff && (
            <Button variant="outline" onClick={() => setDialog("writeoff")}>
              {tr("Write off")}
            </Button>
          )}
          {canUnage && (
            <Button variant="outline" onClick={() => setDialog("unage")}>
              {tr("Un-age")}
            </Button>
          )}
          {closed && (
            <span className="text-sm text-muted-foreground">
              {tr("Fully justified and closed: 581 is flat for this advance.")}
            </span>
          )}
        </div>
      </Panel>

      <ClaimsPanel advance={a} port={port} onChanged={done} onOpenProof={setPreview} />

      <Panel
        title={tr("Retirement Ledger")}
        subtitle={tn(rows.length, "{{n}} entry", "{{n}} entries")}
      >
        {rows.length === 0 ? (
          <EmptyState
            title={tr("Nothing retired yet")}
            hint={tr(
              "Receipts, returned cash and write-offs appear here as they are recorded.",
            )}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-micro uppercase text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">{tr("Date")}</th>
                  <th className="py-2 pr-3 font-medium">{tr("Kind")}</th>
                  <th className="py-2 pr-3 font-medium">{tr("File")}</th>
                  <th className="py-2 pr-3 text-right font-medium">
                    {tr("Amount")}
                  </th>
                  <th className="py-2 font-medium">{trc("Proof", "document")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.regie_retirement_id}
                    className="border-b border-border/60 last:border-0"
                  >
                    <td className="py-2 pr-3">
                      {dateFmt(r.retired_on || r.created_at)}
                    </td>
                    <td className="py-2 pr-3">
                      <Pill tone={r.kind === "WRITE_OFF" ? "bad" : "mute"}>
                        {trc(KIND_LABEL[r.kind] || r.kind, "advance")}
                      </Pill>
                    </td>
                    <td className="py-2 pr-3 text-muted-foreground">
                      {r.dossier_id ? r.dossier_id.slice(0, 8) : "—"}
                    </td>
                    <td className="num py-2 pr-3 text-right tabular-nums">
                      {money(r.amount, a.currency)}
                    </td>
                    <td className="py-2 text-muted-foreground">
                      {/* The vault reader is Finance's; the holder sees
                          that the proof is filed, not the file itself. */}
                      {r.proof_vault_id && port.self ? (
                        tr("Filed")
                      ) : r.proof_vault_id ? (
                        <button
                          type="button"
                          className="text-primary-ink underline"
                          onClick={() =>
                            setPreview({
                              doc_id: r.proof_vault_id!,
                              title: tr("Retirement proof"),
                            })
                          }
                        >
                          {tr("Open")}
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <RecordDetails kind="regie_advance" id={a.regie_advance_id} readWith={a} />

      {dialog === "retire" && (
        <RetireForm
          advance={a}
          port={port}
          onClose={() => setDialog(null)}
          onSaved={done}
        />
      )}
      {dialog === "return" && (
        <ReturnCashForm
          advance={a}
          port={port}
          onClose={() => setDialog(null)}
          onSaved={done}
        />
      )}
      {dialog === "query" && (
        <QueryForm advance={a} onClose={() => setDialog(null)} onSaved={done} />
      )}
      {dialog === "writeoff" && (
        <WriteOffForm
          advance={a}
          onClose={() => setDialog(null)}
          onSaved={done}
        />
      )}
      {dialog === "unage" && (
        <UnageForm advance={a} onClose={() => setDialog(null)} onSaved={done} />
      )}
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </div>
  );
}
