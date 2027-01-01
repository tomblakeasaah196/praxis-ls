/**
 * Cash request — the money half of the workflow.
 *
 * WHAT THIS EXISTS TO FIX. `cash_request` had six routes and the UI reached
 * exactly one of them: `submitCr`. There was no client function for `disburse`
 * or `justify` at all — and `cash_request.ai.js` exposed BOTH, so the assistant
 * could disburse cash and justify a request while a person at a screen could
 * not. An AI-only capability on the two actions that move money is a worse
 * failure than a missing feature.
 *
 * It also mattered more after Landing A: `justify` is now what RETIRES the
 * linked régie advance. Unreachable from the UI, advances get issued through the
 * product and can only be closed through the API — which is exactly the ageing
 * trap (581 never clearing, then a false 4211 receivable) that Landing A was
 * written to remove.
 *
 * DISBURSEMENT IN INSTALMENTS (10719). `cash_request_payment` had existed since
 * the module shipped and nothing had ever written to it; `disburse` took no
 * amount and issued one advance for the whole request. A request the treasury
 * can only fund in two tranches now records each one, and each instalment
 * issues its OWN régie advance — two payments a fortnight apart are two
 * advances with two policy windows, and topping up the first would restate an
 * amount its own ledger entry contradicts.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { Callout } from "@/components/ui/callout";
import { AmountInput } from "@/components/amount-input";
import { OtherAmount } from "@/components/other-amount";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { useExchange } from "@/lib/use-exchange";
import { useList, errMsg } from "@/lib/use-resource";
import { dateDmy, money, todayISO } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { DecideAction } from "@/features/governance/use-decide-approval";
import { lineField } from "./cash-request-model";
import { useToast } from "@/components/ui/toast";
import type { Entity } from "@/lib/masterdata-api";
import * as api from "@/lib/costing-api";
import { useCan, useCanMove, useCanOpenRoute } from "@/lib/route-access";
import { transitionActions } from "@praxis/shared";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { useUpload } from "@/lib/use-upload";

/** The vault's COST_PROOF rule (document_vault.controller.js): the same files
 *  an advance's receipt takes. */
const RECEIPT_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx";
const RECEIPT_MAX_BYTES = 15 * 1024 * 1024;

/**
 * One line's receipt, uploaded as soon as it is picked (15570). The vault
 * files it against this request, which is what the server checks before it
 * accepts it on a justification: a document filed elsewhere is refused.
 */
function LineReceipt({
  requestId,
  label,
  port,
  onDoc,
}: {
  requestId: string;
  label: string;
  port: api.CashRequestPort;
  onDoc: (docId: string | null) => void;
}) {
  const upload = useUpload<{ doc_id: string }>({
    profile: "document",
    maxBytes: RECEIPT_MAX_BYTES,
    send: (file, ctx) => port.uploadReceipt!(requestId, file, ctx),
  });
  const done = upload.items.find((it) => it.state === "success" && it.result)?.result?.doc_id ?? null;
  const report = React.useRef(onDoc);
  report.current = onDoc;
  React.useEffect(() => {
    report.current(done);
  }, [done]);
  return (
    <div className="space-y-1.5">
      {upload.items.length === 0 && (
        <FilePicker
          variant="inline"
          accept={RECEIPT_ACCEPT}
          onPaste={false}
          onPick={(files) => void upload.pick(files)}
          label={`${tr("Receipt")}: ${label}`}
          trigger={tr("Attach Receipt")}
        />
      )}
      <UploadList items={upload.items} onRemove={upload.remove} onRetry={upload.retry} />
    </div>
  );
}

/**
 * Disburse an APPROVED request from a chosen paying account (TRX-01, TRX-32).
 *
 * The paying account is required and alone decides the account credited: the
 * picker shows each bank, cash box and Mobile Money account with its ledger
 * balance, refuses an amount above it, and warns when a cash box would go over
 * its float. A cash advance posts Dr 581; any other request posts straight to
 * the account it settles (Transact restructure §2.2).
 *
 * A request in euros paid from an account in francs shows both amounts: the
 * balance and the float are compared with what leaves the account (E2E-95).
 */
export function DisburseForm({
  request,
  onClose,
  onSaved,
}: {
  request: api.CashRequest;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { rows: entities } = useList<Entity>("/entities");
  const { rows: accounts } = useList<api.PayingAccount>("/cash-requests/paying-accounts");
  /*
   * `amount`, not `total_budget` (12771): `amount` is the TOTAL PAYABLE the
   * request was approved for, net plus each line's VAT.
   */
  const requested = Number(request.amount ?? request.total_budget ?? 0);
  const paid = Number(request.disbursed_amount ?? 0);
  const outstanding = Math.round((requested - paid) * 100) / 100;
  const [f, setF] = React.useState({
    entity_id: "",
    entry_date: todayISO(),
    treasury_account_id: "",
    // What is left to pay, ready to be sent; less is typed over it.
    amount: outstanding > 0 ? String(outstanding) : "",
    account_amount: "",
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const toast = useToast();
  const decimalsOf = useDecimalsOf();

  // One entity: nothing to choose. The server falls back to it as well.
  React.useEffect(() => {
    if (!f.entity_id && entities && entities.length === 1) set("entity_id", entities[0].entity_id);
  }, [entities, f.entity_id]);
  // The primary account first, as the default choice.
  React.useEffect(() => {
    if (f.treasury_account_id || !accounts || !accounts.length) return;
    const primary = accounts.find((a) => a.is_primary) || (accounts.length === 1 ? accounts[0] : null);
    if (primary) set("treasury_account_id", primary.treasury_account_id);
  }, [accounts, f.treasury_account_id]);

  const account = (accounts || []).find((a) => a.treasury_account_id === f.treasury_account_id) || null;
  const amount = Number(f.amount);
  const currency = request.currency || "XAF";
  const exchange = useExchange({ account, currency, amount, on: f.entry_date });
  // What leaves the account, in its own currency: null until the day's rate is known.
  const leaving = exchange.crosses
    ? exchange.data && Number(f.account_amount || exchange.data.account_amount)
    : amount;
  const balance = account ? Number(account.balance || 0) : null;
  const short = balance != null && leaving != null && leaving > balance + Number(account?.overdraft_limit || 0);
  const after = balance != null && leaving != null ? Math.round((balance - leaving) * 100) / 100 : null;
  const overFloat = !!account && account.float_limit != null && Number(account.float_limit) > 0 && (leaving ?? 0) > Number(account.float_limit);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const out = await api.disburseCashRequest(request.cash_request_id, {
        entity_id: f.entity_id || undefined,
        entry_date: f.entry_date,
        treasury_account_id: f.treasury_account_id,
        amount,
        account_amount: exchange.crosses && f.account_amount ? Number(f.account_amount) : undefined,
      });
      // Pay dated before the books start has no month to be posted in. Said
      // here, or the accountant looks for an entry that was never made.
      if (out?.not_posted) {
        toast.info(
          tv("The payment is recorded without a ledger entry: your books start on {{date}}.", {
            date: dateDmy(out.not_posted.books_start),
          }),
        );
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  const advance = request.is_cash_advance !== false;
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Disburse payment request")}
      description={
        advance
          ? tr("A cash advance: the holder justifies it with receipts or returns what was not spent.")
          : tr("Paid straight to the account this request settles.")
      }
    >
      <form className="space-y-4" onSubmit={submit}>
        {paid > 0 && (
          <Callout tone="info">
            {tv("{{paid}} of {{requested}} has already been paid. {{outstanding}} is outstanding.", {
              paid: money(paid, currency),
              requested: money(requested, currency),
              outstanding: money(outstanding, currency),
            })}
          </Callout>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          <Field
            label={tr("Pay From")}
            required
            about={tr("The bank, cash box or Mobile Money account the money leaves. Its ledger account is the one credited.")}
          >
            <Select
              value={f.treasury_account_id}
              onChange={(e) => setF((s) => ({ ...s, treasury_account_id: e.target.value, account_amount: "" }))}
            >
              <option value="">{tr("Choose an account")}</option>
              {(accounts || []).map((a) => (
                <option key={a.treasury_account_id} value={a.treasury_account_id}>
                  {`${a.label} · ${money(Number(a.balance || 0), a.currency)}`}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Date")} required>
            <DateField
              value={f.entry_date}
              onChange={(iso) => set("entry_date", iso)}
            />
          </Field>
          <Field
            label={currency === "XAF" ? tr("Amount") : tv("Amount ({{currency}})", { currency })}
            required
            about={tr("What is left to pay. Type less to pay a part of it now.")}
          >
            <AmountInput
              className="num text-right"
              decimals={decimalsOf(currency)}
              value={f.amount}
              onChange={(v) => setF((s) => ({ ...s, amount: v, account_amount: "" }))}
            />
          </Field>
          {exchange.crosses && (
            <OtherAmount
              side="account"
              exchange={exchange}
              label={tv("Amount Leaving the Account ({{currency}})", { currency: exchange.accountCurrency })}
              about={tr("Worked out at the day's rate. Type what the bank really took if it used its own.")}
              value={f.account_amount}
              onChange={(v) => set("account_amount", v)}
            />
          )}
          {(entities || []).length > 1 && (
            <Field label={tr("Entity")}>
              <Select
                value={f.entity_id}
                onChange={(e) => set("entity_id", e.target.value)}
              >
                <option value="">{tr("Choose an entity")}</option>
                {(entities || []).map((en) => (
                  <option key={en.entity_id} value={en.entity_id}>
                    {en.legal_name || en.code}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>
        {account && !short && after != null && (
          <p className="text-sm text-muted-foreground" data-testid="balance-after">
            {after < 0
              ? tv("Balance after payment: {{amount}}, inside the overdraft of {{limit}} the bank agreed", { amount: money(after, account.currency), limit: money(Number(account.overdraft_limit || 0), account.currency) })
              : tv("Balance after payment: {{amount}}", { amount: money(after, account.currency) })}
          </p>
        )}
        {short && (
          <Callout tone="bad">
            {tv("{{account}} holds {{amount}}. Choose another account or pay a smaller instalment.", {
              account: account?.label || "",
              amount: money(balance || 0, account?.currency),
            })}
          </Callout>
        )}
        {overFloat && !short && (
          <Callout tone="warn">
            {tv("This is more than the cash box float of {{amount}}.", { amount: money(Number(account?.float_limit || 0), account?.currency) })}
          </Callout>
        )}
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || !f.treasury_account_id || !f.entry_date || short || !(amount > 0) || leaving === null}
          onCancel={onClose}
          saveLabel={tr("Disburse")}
        />
      </form>
    </Modal>
  );
}

/**
 * Justify a DISBURSED request: actual spend per line, which retires the linked
 * advance in the same transaction.
 *
 * TWO HANDS (15570). From My Requests the requester only SUBMITS: what each
 * line spent and, on an overhead advance, the receipt for it. Nothing posts;
 * the request waits in Finance's To Check queue until someone other than the
 * requester confirms it, which is when the advance is retired. Finance's own
 * entry here still posts at once, with its date.
 *
 * The lines are loaded from the request so the user fills in `spent_amount`
 * against the budget they asked for, rather than retyping the breakdown. The
 * budget column is shown read-only beside it because "what did you actually
 * spend against what you asked for" is the whole question this form answers.
 */
export function JustifyForm({
  request,
  onClose,
  onSaved,
  port = api.FINANCE_REQUESTS,
}: {
  request: api.CashRequest;
  onClose: () => void;
  onSaved: () => void;
  /** Finance's routes, or the holder's own from My Requests (TRX-73). */
  port?: api.CashRequestPort;
}) {
  const [detail, setDetail] = React.useState<api.CashRequestDetail | null>(null);
  const [lines, setLines] = React.useState<api.CashLine[]>([]);
  const [entryDate, setEntryDate] = React.useState(todayISO());
  const self = port.self === true;
  // Receipts per line are the holder's evidence for Finance. An overhead
  // advance has no operations file to carry them, so each spent line needs
  // its own (the server refuses RECEIPT_REQUIRED otherwise).
  const overhead = !!request.regie_advance_id && !request.dossier_id;
  const receipts = self && !!port.uploadReceipt;
  const [busy, setBusy] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let live = true;
    port
      .get(request.cash_request_id)
      .then((d) => {
        if (!live) return;
        setDetail(d);
        setLines(
          (d.lines || []).map((l) => ({
            ...l,
            spent_amount: l.spent_amount ?? l.budget_amount ?? 0,
          })),
        );
      })
      .catch((e) => live && setError(errMsg(e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [request.cash_request_id, port]);

  const setLine = (i: number, spent: number) =>
    setLines((ls) =>
      ls.map((l, j) => (j === i ? { ...l, spent_amount: spent } : l)),
    );
  const setProof = (i: number, docId: string | null) =>
    setLines((ls) =>
      ls.map((l, j) => (j === i ? { ...l, proof_vault_id: docId } : l)),
    );
  const missingReceipt =
    self && overhead && lines.some((l) => Number(l.spent_amount || 0) > 0 && !l.proof_vault_id);

  const currency = request.currency || "XAF";
  const budget = lines.reduce((s, l) => s + Number(l.budget_amount || 0), 0);
  const spent = lines.reduce((s, l) => s + Number(l.spent_amount || 0), 0);
  const advanced = Number(detail?.amount ?? request.total_budget ?? 0);
  const unspent = Math.round((advanced - spent) * 100) / 100;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await port.justify(request.cash_request_id, {
        lines: lines.map((l) => ({
          cash_request_line_id: l.cash_request_line_id,
          proof_vault_id: l.proof_vault_id ?? null,
          dictionary_item_id: l.dictionary_item_id ?? null,
          label: l.label,
          budget_amount: Number(l.budget_amount || 0),
          spent_amount: Number(l.spent_amount || 0),
          is_disbursement: l.is_disbursement === true,
        })),
        entry_date: self ? undefined : entryDate,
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
      size="wide"
      onClose={onClose}
      title={self ? tr("Submit Justification") : tr("Justify payment request")}
      description={
        self
          ? tr("Say what each line actually spent. Finance checks it against your receipts before the advance is cleared; nothing is recorded until then.")
          : tr("Records what was actually spent and retires the régie advance this request drew on.")
      }
    >
      <form className="space-y-4" onSubmit={submit}>
        {unspent > 0 && (
          <Callout tone="warn">
            {tr(
              "This leaves unspent cash on the advance. Record the rest on the advance as returned cash first: an advance is cleared only when all of it is accounted for.",
            )}
          </Callout>
        )}
        {loading ? (
          <div className="text-muted-foreground">{tr("Loading…")}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-micro uppercase text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">{tr("Line")}</th>
                  <th className="py-2 pr-3 text-right font-medium">
                    {tr("Budget")}
                  </th>
                  <th className="py-2 text-right font-medium">{tr("Spent")}</th>
                  {receipts && <th className="py-2 pl-3 font-medium">{tr("Receipt")}</th>}
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i} className="border-b border-border/60 last:border-0">
                    <td className="py-2 pr-3">{l.label || "—"}</td>
                    <td className="num py-2 pr-3 text-right tabular-nums text-muted-foreground">
                      {money(l.budget_amount, currency)}
                    </td>
                    <td className="py-2 text-right">
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        className="num ml-auto max-w-[10rem] text-right"
                        value={String(l.spent_amount ?? 0)}
                        onChange={(e) => setLine(i, Number(e.target.value))}
                        aria-label={lineField("Spent", l.label, i)}
                      />
                    </td>
                    {receipts && (
                      <td className="py-2 pl-3">
                        <LineReceipt
                          requestId={request.cash_request_id}
                          label={l.label || String(i + 1)}
                          port={port}
                          onDoc={(docId) => setProof(i, docId)}
                        />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-medium">
                  <td className="py-2 pr-3">{tr("Total")}</td>
                  <td className="num py-2 pr-3 text-right tabular-nums">
                    {money(budget, currency)}
                  </td>
                  <td className="num py-2 text-right tabular-nums">
                    {money(spent, currency)}
                  </td>
                  {receipts && <td />}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {!self && (
          <div className="grid gap-4 lg:grid-cols-2">
            <Field label={tr("Date")} required>
              <DateField
                value={entryDate}
                onChange={setEntryDate}
              />
            </Field>
          </div>
        )}
        {missingReceipt && (
          <Callout tone="info">
            {tr("Attach a receipt for every line that spent money. Finance checks each one.")}
          </Callout>
        )}
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || loading || lines.length === 0 || missingReceipt}
          onCancel={onClose}
          saveLabel={self ? tr("Submit for Checking") : tr("Justify")}
        />
      </form>
    </Modal>
  );
}

/**
 * A request in an approval chain is decided by the chain, here as in Approvals
 * (INV-42): whoever's turn it is answers, everybody else reads who it waits for.
 */
export function WaitingStepActions({
  step,
  busy,
  size,
  onDecide,
}: {
  step: api.WaitingStep;
  busy: boolean;
  size?: "sm";
  onDecide: (action: DecideAction) => void;
}) {
  if (!step.may_decide)
    return (
      <span className="text-sm text-muted-foreground">
        {step.waits_for ? tv("Waiting for approval: {{who}}.", { who: step.waits_for }) : tr("Waiting for approval.")}
      </span>
    );
  return (
    <>
      <Button size={size} variant={size ? "outline" : undefined} loading={busy} onClick={() => onDecide(step.decision)}>
        {step.decision === "validate" ? tr("Validate") : tr("Approve")}
      </Button>
      <Button size={size} variant="outline" loading={busy} onClick={() => onDecide("reject")}>
        {tr("Reject")}
      </Button>
    </>
  );
}

/**
 * The row actions a cash request offers, chosen by its status.
 *
 * Mirrors `cash_request.rules.js` NEXT: DRAFT→SUBMITTED, SUBMITTED→APPROVED
 * /REJECTED, APPROVED→DISBURSED, DISBURSED→JUSTIFIED. The server re-checks every
 * one via `assertTransition`, so this decides what to OFFER, never what is
 * allowed — a 422 from the API is still the authority.
 *
 * AND BY GRANT. This is the one lifecycle in the product with four different
 * people in it: the requester submits and justifies (`edit`), finance gives
 * its visa (`validate`), a manager approves or rejects (`approve`) and the
 * cashier pays (`disburse`). Each used to be shown all of it. The map is the
 * one the route mounts, and Disburse and Justify are their own routes.
 */
/**
 * The cash of an operations file is accounted for on the file's Budget
 * Reconciliation, line by line. Justify opened a window here, and the server
 * then refused it (click test, 01/01/2027).
 */
export function ReconcileFile({ dossierId, size }: { dossierId: string; size?: "sm" }) {
  const navigate = useNavigate();
  const canOpen = useCanOpenRoute();
  const can = useCan("MOD-76");
  if (!canOpen("/costing/reconciliation") || !can("edit")) return null;
  return (
    <Button size={size} variant="outline" onClick={() => navigate(`/costing/reconciliation?dossier=${dossierId}`)}>
      {tr("Reconcile the File")}
    </Button>
  );
}

export function CashRequestActions({
  request,
  busy,
  onTransition,
  onDecide,
  onDisburse,
  onJustify,
}: {
  request: api.CashRequest;
  busy: boolean;
  /** Answers the step of its approval chain that waits. */
  onDecide: (action: DecideAction) => void;
  onTransition: (to: "SUBMITTED" | "VALIDATED" | "APPROVED" | "REJECTED") => void;
  onDisburse: () => void;
  onJustify: () => void;
}) {
  const st = String(request.status || "DRAFT").toUpperCase();
  const can = useCan("MOD-49");
  const mayMove = useCanMove("MOD-49", transitionActions.cashRequestTransition);
  const step = ["SUBMITTED", "VALIDATED"].includes(st) ? request.approval : null;
  const toPay = ["APPROVED", "PARTIALLY_DISBURSED"].includes(st);
  return (
    <>
      {st === "DRAFT" && mayMove("SUBMITTED") && (
        <Button
          size="sm"
          variant="outline"
          loading={busy}
          onClick={() => onTransition("SUBMITTED")}
        >
          {tr("Submit")}
        </Button>
      )}
      {step && <WaitingStepActions step={step} busy={busy} size="sm" onDecide={onDecide} />}
      {st === "SUBMITTED" && !step && (
        <>
          {/* 10721: the legacy two-step — finance validates first. */}
          {mayMove("VALIDATED") && (
            <Button
              size="sm"
              variant="outline"
              loading={busy}
              onClick={() => onTransition("VALIDATED")}
            >
              {tr("Validate")}
            </Button>
          )}
          {mayMove("REJECTED") && (
            <Button
              size="sm"
              variant="outline"
              loading={busy}
              onClick={() => onTransition("REJECTED")}
            >
              {tr("Reject")}
            </Button>
          )}
        </>
      )}
      {st === "VALIDATED" && !step && (
        <>
          {mayMove("APPROVED") && request.barred !== "APPROVE" && (
            <Button
              size="sm"
              variant="outline"
              loading={busy}
              onClick={() => onTransition("APPROVED")}
            >
              {tr("Approve")}
            </Button>
          )}
          {mayMove("REJECTED") && (
            <Button
              size="sm"
              variant="outline"
              loading={busy}
              onClick={() => onTransition("REJECTED")}
            >
              {tr("Reject")}
            </Button>
          )}
        </>
      )}
      {/* Paying is its own route and its own grant: POST /:id/disburse. */}
      {toPay && can("disburse") && request.barred !== "PAY" && (
        <Button size="sm" variant="outline" onClick={onDisburse}>
          {st === "APPROVED" ? tr("Disburse") : tr("Pay instalment")}
        </Button>
      )}
      {toPay && can("disburse") && request.barred === "PAY" && (
        <span className="text-sm text-muted-foreground">{tr("You approved it, so someone else pays it.")}</span>
      )}
      {/* Justifying is the requester's own act: POST /:id/justify asks `edit`.
          An operations file's cash is accounted for on the file instead. */}
      {st === "DISBURSED" && request.dossier_id && <ReconcileFile dossierId={request.dossier_id} size="sm" />}
      {st === "DISBURSED" && !request.dossier_id && can("edit") && (
        <Button size="sm" variant="outline" onClick={onJustify}>
          {tr("Justify")}
        </Button>
      )}
    </>
  );
}
