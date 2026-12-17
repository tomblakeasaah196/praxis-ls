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
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { Callout } from "@/components/ui/callout";
import { useList, errMsg } from "@/lib/use-resource";
import { money, todayISO } from "@/lib/format";
import { tr } from "@/lib/i18n";
import type { Entity } from "@/lib/masterdata-api";
import * as api from "@/lib/costing-api";
import { useCan, useCanMove } from "@/lib/route-access";
import { transitionActions } from "@praxis/shared";

/**
 * Disburse an APPROVED request from a chosen paying account (TRX-01, TRX-32).
 *
 * The paying account is required and alone decides the account credited: the
 * picker shows each bank, cash box and Mobile Money account with its ledger
 * balance, refuses an amount above it, and warns when a cash box would go over
 * its float. A cash advance posts Dr 581; any other request posts straight to
 * the account it settles (Transact restructure §2.2).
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
    amount: "",
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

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
  const amount = f.amount.trim() === "" ? outstanding : Number(f.amount);
  const balance = account ? Number(account.balance || 0) : null;
  const short = balance != null && amount > balance;
  const after = balance != null ? Math.round((balance - amount) * 100) / 100 : null;
  const overFloat = !!account && account.float_limit != null && Number(account.float_limit) > 0 && amount > Number(account.float_limit);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.disburseCashRequest(request.cash_request_id, {
        entity_id: f.entity_id || undefined,
        entry_date: f.entry_date,
        treasury_account_id: f.treasury_account_id,
        amount: f.amount.trim() === "" ? undefined : Number(f.amount),
      });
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
            {`${money(paid)} of ${money(requested)} has already been paid. ${money(outstanding)} is outstanding.`}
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
              onChange={(e) => set("treasury_account_id", e.target.value)}
            >
              <option value="">{tr("Choose an account")}</option>
              {(accounts || []).map((a) => (
                <option key={a.treasury_account_id} value={a.treasury_account_id}>
                  {`${a.label} · ${money(Number(a.balance || 0))}`}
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
            label={tr("Amount")}
            about={tr("Leave blank to pay the full outstanding balance.")}
          >
            <Input
              type="number"
              min="0"
              step="0.01"
              className="num text-right"
              placeholder={outstanding > 0 ? String(outstanding) : ""}
              value={f.amount}
              onChange={(e) => set("amount", e.target.value)}
            />
          </Field>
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
            {`${tr("Balance after payment")}: ${money(after)}`}
          </p>
        )}
        {short && (
          <Callout tone="bad">
            {`${account?.label} ${tr("holds")} ${money(balance || 0)}. ${tr("Choose another account or pay a smaller instalment.")}`}
          </Callout>
        )}
        {overFloat && !short && (
          <Callout tone="warn">
            {`${tr("This is more than the cash box float of")} ${money(Number(account?.float_limit || 0))}.`}
          </Callout>
        )}
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || !f.treasury_account_id || !f.entry_date || short || !(amount > 0)}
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
          dictionary_item_id: l.dictionary_item_id ?? null,
          label: l.label,
          budget_amount: Number(l.budget_amount || 0),
          spent_amount: Number(l.spent_amount || 0),
          is_disbursement: l.is_disbursement === true,
        })),
        entry_date: entryDate,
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
      title={tr("Justify cash request")}
      description="Records what was actually spent and retires the régie advance this request drew on."
    >
      <form className="space-y-4" onSubmit={submit}>
        {unspent > 0 && (
          <Callout tone="warn">
            {tr(
              "This leaves unspent cash on the advance. A fully justified advance must net to zero, so record the remainder as cash returned on the advance before justifying — otherwise the server will refuse.",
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
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i} className="border-b border-border/60 last:border-0">
                    <td className="py-2 pr-3">{l.label || "—"}</td>
                    <td className="num py-2 pr-3 text-right tabular-nums text-muted-foreground">
                      {money(l.budget_amount)}
                    </td>
                    <td className="py-2 text-right">
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        className="num ml-auto max-w-[10rem] text-right"
                        value={String(l.spent_amount ?? 0)}
                        onChange={(e) => setLine(i, Number(e.target.value))}
                        aria-label={`${tr("Spent")} — ${l.label || i + 1}`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-medium">
                  <td className="py-2 pr-3">{tr("Total")}</td>
                  <td className="num py-2 pr-3 text-right tabular-nums">
                    {money(budget)}
                  </td>
                  <td className="num py-2 text-right tabular-nums">
                    {money(spent)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          <Field label={tr("Date")} required>
            <DateField
              value={entryDate}
              onChange={setEntryDate}
            />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || loading || lines.length === 0}
          onCancel={onClose}
          saveLabel={tr("Justify")}
        />
      </form>
    </Modal>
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
export function CashRequestActions({
  request,
  busy,
  onTransition,
  onDisburse,
  onJustify,
}: {
  request: api.CashRequest;
  busy: boolean;
  onTransition: (to: "SUBMITTED" | "VALIDATED" | "APPROVED" | "REJECTED") => void;
  onDisburse: () => void;
  onJustify: () => void;
}) {
  const st = String(request.status || "DRAFT").toUpperCase();
  const can = useCan("MOD-49");
  const mayMove = useCanMove("MOD-49", transitionActions.cashRequestTransition);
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
      {st === "SUBMITTED" && (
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
      {st === "VALIDATED" && (
        <>
          {mayMove("APPROVED") && (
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
      {st === "APPROVED" && can("disburse") && (
        <Button size="sm" variant="outline" onClick={onDisburse}>
          {tr("Disburse")}
        </Button>
      )}
      {st === "PARTIALLY_DISBURSED" && can("disburse") && (
        <Button size="sm" variant="outline" onClick={onDisburse}>
          {tr("Pay instalment")}
        </Button>
      )}
      {/* Justifying is the requester's own act: POST /:id/justify asks `edit`. */}
      {st === "DISBURSED" && can("edit") && (
        <Button size="sm" variant="outline" onClick={onJustify}>
          {tr("Justify")}
        </Button>
      )}
    </>
  );
}
