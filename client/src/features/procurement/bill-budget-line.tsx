/**
 * Which line of the file's approved costing a supplier's invoice line is for
 * (INV-61).
 *
 * On an operations file the cash is asked first, and the supplier's invoice is
 * then the proof of what was paid: it is attached to that payment, on the file's
 * reconciliation. Payables is for a supplier who gives credit, on a line no
 * payment request covers. So each line says its budget line, the form says when a
 * request covers it, and the server refuses to owe it a second time.
 */
import { useNavigate } from "react-router-dom";
import { localName, tr, tv } from "@/lib/i18n";
import { lineName } from "@/lib/dict-label";
import { money } from "@/lib/format";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { leaveQuestion } from "@/lib/use-leave-guard";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Field } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { useConfirm } from "@/components/ui/use-confirm";
import type * as api from "@/lib/procurement-api";
import type { InvoiceToAttach } from "@/lib/costing-api";
import { NOT_BUDGETED } from "./bill-budget-answer";

const nameOf = (b: api.BillBudgetLine) =>
  [lineName(b), localName(b.container_type_en, b.container_type_fr) || b.container_type_code].filter(Boolean).join(" · ");

/** What is left to invoice on a line a payment request covers. */
function coveredHint(b: api.BillBudgetLine | undefined) {
  if (!b || !(b.asked > 0)) return undefined;
  if (!(b.left > 0)) {
    return b.cash_request_ref
      ? tv("Covered by payment request {{ref}}: nothing is left to invoice here.", { ref: b.cash_request_ref })
      : tr("Covered by a payment request that is not approved yet: nothing is left to invoice here.");
  }
  return b.cash_request_ref
    ? tv("Covered in part by payment request {{ref}}: {{amount}} is left to invoice here.", { ref: b.cash_request_ref, amount: money(b.left, b.currency) })
    : tv("Covered in part by a payment request that is not approved yet: {{amount}} is left to invoice here.", { amount: money(b.left, b.currency) });
}

export function BudgetLineField({ budget, value, onChange }: {
  budget: api.BillBudgetLine[];
  value: string;
  onChange: (answer: string) => void;
}) {
  return (
    <Field
      label={tr("Budget Line")}
      about={tr("The line of the file's approved costing this is for. Its cost goes on that line, where the file is reconciled.")}
      hint={coveredHint(budget.find((b) => b.costing_line_id === value))}
      required
    >
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{tr("Choose…")}</option>
        {budget.map((b) => (
          <option key={b.costing_line_id} value={b.costing_line_id}>
            {nameOf(b)}
          </option>
        ))}
        <option value={NOT_BUDGETED}>{tr("Not in the Budget")}</option>
      </Select>
    </Field>
  );
}

/**
 * The refusal, with the way on: the invoice as it was typed goes to the line of the
 * reconciliation where the payment waits for its proof. Until that request is paid
 * there is nothing to prove, so its own page is offered: the invoice has nowhere to
 * go there, so whoever typed it is asked before it is left behind (INV-69).
 */
export function CoveredCallout({ covered, dossierId, invoice }: {
  covered: api.CoveredLine;
  dossierId: string;
  invoice: InvoiceToAttach | null;
}) {
  const navigate = useNavigate();
  const canOpen = useCanOpenRoute();
  const canReconcile = useCan("MOD-76")("edit");
  const [confirm, leaving] = useConfirm();
  const request = covered.cash_request_id ? `/payments/requests/${covered.cash_request_id}` : "";
  return (
    <Callout tone="warn" title={tr("A Payment Request Already Covers This")}>
      <p>
        {covered.cash_request_ref
          ? tv("\"{{line}}\" is covered by payment request {{ref}}.", { line: covered.label, ref: covered.cash_request_ref })
          : tv("\"{{line}}\" is covered by a payment request that is not approved yet.", { line: covered.label })}{" "}
        {covered.left > 0 && tv("Only {{amount}} of its budget is left to invoice here.", { amount: money(covered.left, covered.currency) })}{" "}
        {covered.cash_given
          ? tr("This invoice is the proof of what was paid: attach it to that request instead of entering it here.")
          : tr("Once it is paid, attach this invoice to it as the proof of what was paid.")}
      </p>
      {covered.cash_given && canReconcile && canOpen("/costing/reconciliation") && (
        <Button
          type="button"
          size="sm"
          className="mt-2"
          onClick={() => navigate(`/costing/reconciliation?dossier=${dossierId}&line=${covered.costing_line_id}`, { state: invoice ? { invoice } : undefined })}
        >
          {tr("Attach It to That Request")}
        </Button>
      )}
      {!covered.cash_given && request && canOpen(request) && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="mt-2"
          onClick={async () => {
            const lost = tr("This invoice is not saved: what you typed is lost. Once the request is paid, attach the invoice to it on the file's reconciliation.");
            if (await confirm({ ...leaveQuestion(lost), destructive: true })) navigate(request);
          }}
        >
          {tr("Open the Payment Request")}
        </Button>
      )}
      {leaving}
    </Callout>
  );
}
