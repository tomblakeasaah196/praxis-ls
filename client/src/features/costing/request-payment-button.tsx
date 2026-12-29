/**
 * "Request Payment": the one button a source screen offers where it used to
 * pay (TRX-33).
 *
 * Money leaves a tenant only through an approved payment request
 * (BUILD_CONVENTIONS §1.1). A supplier invoice, a purchase order, a payroll run, a salary
 * advance, a loan, a tax return, a client refund or an asset no longer posts
 * its own payment: one click raises (or reuses) the request for what the
 * source still owes and submits it to Finance, who choose the paying account
 * and disburse it. When the request is paid, the source is marked paid.
 *
 * A supplier invoice asks by itself once it is approved (BIL-09), so on the list
 * of bills the button is there only while something is left to ask: otherwise
 * the row says the payment is requested, and opens the request.
 *
 * The button asks the SOURCE's own grant, the same one the server checks on
 * POST /cash-requests/from-source, so whoever could press Pay before can press
 * this.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { AccessLink } from "@/components/ui/access-link";
import { errCode, errMsg, useList } from "@/lib/use-resource";
import { tr } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import type { GrantAction } from "@/lib/nav-access";
import * as api from "@/lib/costing-api";
import { CASH_REQUEST_BASE } from "./cash-request-model";

/** The grant each source asks, mirroring cash_request.sources.js. */
const SOURCE_GRANT: Record<api.PaymentSourceKind, [string, GrantAction]> = {
  SUPPLIER_INVOICE: ["MOD-61", "edit"],
  PURCHASE_ORDER: ["MOD-60", "edit"],
  PAYROLL: ["MOD-17", "approve"],
  SALARY_ADVANCE: ["MOD-17", "approve"],
  LOAN_REPAYMENT: ["MOD-53", "edit"],
  TAX: ["MOD-07", "edit"],
  CLIENT_REFUND: ["MOD-51", "edit"],
  DEPOSIT_REFUND: ["MOD-50", "edit"],
  ASSET_PURCHASE: ["MOD-54", "edit"],
};

export function RequestPaymentButton({
  sourceKind,
  sourceId,
  amount,
  principalPart,
  interestPart,
  onRequested,
  size = "sm",
  variant = "outline",
  label,
  disabled,
}: {
  sourceKind: api.PaymentSourceKind;
  sourceId: string;
  amount?: number;
  principalPart?: number;
  interestPart?: number;
  onRequested?: (request: api.CashRequest) => void;
  size?: "sm" | "default";
  variant?: "default" | "outline" | "ghost";
  label?: string;
  disabled?: boolean;
}) {
  const [moduleKey, action] = SOURCE_GRANT[sourceKind];
  const can = useCan(moduleKey);
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  // One answer for the whole list of bills. The other sources say on their own page what they asked.
  const { rows: askedBills, reload } = useList<api.AskedBill>(sourceKind === "SUPPLIER_INVOICE" ? api.ASKED_BILLS_PATH : null);
  const asked = askedBills?.find((b) => b.source_id === sourceId);
  if (asked && !(asked.left > 0)) {
    return (
      <AccessLink
        to={`${CASH_REQUEST_BASE}/${asked.cash_request_id}`}
        whenDenied="text"
        className="px-2 text-sm text-primary-ink underline-offset-2 hover:underline"
        onClick={(e) => e.stopPropagation()}
      >
        {tr("Payment Requested")}
      </AccessLink>
    );
  }
  if (!can(action)) return null;

  async function go(e: React.MouseEvent) {
    e.stopPropagation();
    setBusy(true);
    try {
      const cr = await api.requestPayment({
        source_kind: sourceKind,
        source_id: sourceId,
        amount,
        principal_part: principalPart,
        interest_part: interestPart,
      });
      toast.success(
        `${tr("Payment request")} ${cr.doc_number || cr.ref || ""} ${tr("sent to Finance")}`.replace(/\s+/g, " ").trim(),
      );
      reload();
      onRequested?.(cr);
    } catch (err) {
      toast.error(errMsg(err));
      // Asked by somebody else, or by the bill itself, since the list was read.
      if (errCode(err) === "NOTHING_LEFT_TO_REQUEST") reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button size={size} variant={variant} loading={busy} disabled={disabled} onClick={go}>
      {label || tr("Request Payment")}
    </Button>
  );
}
