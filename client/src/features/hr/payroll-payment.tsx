/**
 * Where the money of a validated payroll stands (Empower QA PAY-09).
 *
 * The run said Validated until the day it said Paid, and nothing in between:
 * whether Finance had been asked, how much of it had gone out, and under which
 * number. The server answers all three, so the page says them, and offers the
 * request only while there is something left to ask for.
 */
import { tr } from "@/lib/i18n";
import { num, dateDmy } from "@/lib/format";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { AccessLink } from "@/components/ui/access-link";
import { CASH_REQUEST_BASE, statusLabel, statusTone } from "@/features/costing/cash-request-model";
import type { RunPayment } from "@/lib/hr-api";

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt className="text-micro uppercase text-muted-foreground">{label}</dt>
      <dd className="num font-semibold">{num(Math.round(value))}</dd>
    </div>
  );
}

export function PayrollPayment({ payment }: { payment?: RunPayment | null }) {
  if (!payment) return null;
  return (
    <Panel title={tr("Payment")} subtitle={tr("XAF")}>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Figure label={tr("To Pay")} value={payment.total} />
        <Figure label={tr("Asked of Finance")} value={payment.asked} />
        <Figure label={tr("Paid")} value={payment.paid} />
        <Figure label={tr("Not Asked Yet")} value={payment.left} />
      </dl>
      {payment.requests.length > 0 && (
        <ul className="mt-4 divide-y divide-border/60 border-t">
          {payment.requests.map((r) => (
            <li key={r.cash_request_id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span className="flex flex-wrap items-center gap-2">
                <AccessLink
                  to={`${CASH_REQUEST_BASE}/${r.cash_request_id}`}
                  whenDenied="text"
                  className="font-medium text-primary-ink underline-offset-2 hover:underline"
                >
                  {r.doc_number || tr("Payment request")}
                </AccessLink>
                <Pill tone={statusTone(r.status)}>{statusLabel(r.status)}</Pill>
                {r.created_at && <span className="text-muted-foreground">{dateDmy(r.created_at)}</span>}
              </span>
              <span className="num">{num(Math.round(Number(r.amount)))}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
