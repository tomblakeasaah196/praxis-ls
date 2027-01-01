/**
 * The facts beside a printed paper: its client, its file, its amount and its days,
 * as `GET /document-templates/:docType/:id/view` sends them (stable keys and raw
 * values; the words and the formats are here). On the document's own page
 * (`document-view.tsx`) and in the window an approval is decided in
 * (`features/governance/approval-review.tsx`), so the two never name a fact twice.
 */
import * as React from "react";
import type { DocFact } from "@/lib/document-api";
import { cn } from "@/lib/cn";
import { dateFmt, enumLabel, labelOf, money, num, percentFmt } from "@/lib/format";
import { localName, tr } from "@/lib/i18n";

/** The label of each fact key the server sends. */
const FACT_LABEL: Record<string, string> = {
  client: "Client",
  file: "File",
  issued: "Date",
  due: "Due",
  total: "Total",
  owed: "Still Owed",
  valid_until: "Valid Until",
  deposit: "To Pay Now",
  advance: "Advance",
  original: "Original Invoice",
  off_quotation: "Difference from the Quotation",
  reason: "Reason",
  received: "Received",
  amount: "Amount",
  method: "Method",
  invoice: "Invoice",
  supplier: "Supplier",
  delivery: "Delivery",
  net_payable: "Net Payable",
  order: "Order",
  requested_by: "Requested By",
  department: "Department",
  delivered: "Containers Delivered",
  last_delivery: "Last Delivery",
  consignee: "Consignee",
  received_by: "Received By",
  direction: "Direction",
  conveyance: "Conveyance",
  transport_ref: "Transport Document",
  arrival: "Arrival",
  leaves_port: "Leaves the Port",
  bank: "Bank",
  account: "Account",
  signatories: "Signatories",
  paid: "Paid",
  balance: "Balance",
  beneficiary: "Beneficiary",
  paid_to: "Paid To",
  request: "Request",
  paid_on: "Paid On",
  carrier: "Carrier",
  holder: "Holder",
  purpose: "Purpose",
  scope: "Scope",
  version: "Version",
  effective: "Effective",
  review: "Review",
  quality: "Quality",
  vehicle: "Vehicle",
  driver: "Driver",
  distance: "Distance",
  cost: "Cost",
  location: "Location",
  employee: "Employee",
  staff_no: "Staff No.",
  period: "Period",
  gross: "Gross",
  net_pay: "Net Pay",
  role: "Role",
  starts: "Starts",
  ends: "Ends",
  salary: "Salary",
  party: "Party",
};

/** One fact's value, in the reader's formats: day-first dates, the record's currency. */
function factValue(f: DocFact): string {
  const v = f.value;
  switch (f.kind) {
    case "date":
      return dateFmt(v);
    case "money":
      return money(v, f.currency || "XAF");
    case "percent":
      return percentFmt(v as number);
    case "enum":
      return enumLabel(String(v));
    case "km":
      return `${num(v as number)} km`;
    case "range": {
      const r = (v || {}) as { from?: string; to?: string };
      return tr("{from} to {to}").replace("{from}", dateFmt(r.from)).replace("{to}", dateFmt(r.to));
    }
    default:
      return String(v ?? "");
  }
}

/** One line of facts, for a panel that adds its own above or below them. */
export function FactRow({ label, children, figure = false }: { label: React.ReactNode; children: React.ReactNode; figure?: boolean }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 break-words text-right text-foreground", figure && "num")}>{children}</dd>
    </>
  );
}

export function FactList({ children }: { children: React.ReactNode }) {
  return <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">{children}</dl>;
}

export function DocumentFacts({ facts }: { facts: DocFact[] }) {
  return (
    <FactList>
      {facts.map((f) => (
        <FactRow key={f.key} label={localName(f.label?.en, f.label?.fr) || labelOf(FACT_LABEL, f.key)} figure={f.kind === "money" || f.kind === "date"}>
          {factValue(f)}
        </FactRow>
      ))}
    </FactList>
  );
}
