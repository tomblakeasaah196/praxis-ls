/**
 * The Pay List of a validated payroll (Empower QA PAY-11): who to pay, how, and
 * how much, to read here or to take to the bank as an Excel sheet or a PDF.
 *
 * It is the one place account numbers are shown in full, so the button asks for
 * what the server asks: the right to approve payroll, or to approve payments, or
 * to work on payments, which is Finance: they make the transfers (PAY-57). The
 * server writes down every time it is opened.
 *
 * Somebody with no account on their employee page is named at the top: the list
 * cannot be paid in full until that is filled in, and finding out from the bank
 * is finding out late.
 */
import * as React from "react";
import { currentLocale, tr, tv } from "@/lib/i18n";
import { num } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Modal } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { DataList, type Column } from "@/components/data-list";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";
import * as api from "@/lib/hr-api";
import { PAYMENT_METHODS } from "./employee-form-model";
import { francs, nameList, payrollErrMsg, periodLabel } from "./payroll-shared";

type Row = api.PayList["rows"][number];

const method = (v?: string | null) => {
  const known = PAYMENT_METHODS.find((m) => m.value === v);
  return known ? tr(known.label) : v || "";
};

function PayListModal({ runId, period, onClose }: { runId: string; period: string; onClose: () => void }) {
  const toast = useToast();
  const list = useResource(() => api.getPayList(runId), [runId]);
  const [busy, setBusy] = React.useState<"xlsx" | "pdf" | null>(null);
  const d = list.data;
  const missing = (d?.rows || []).filter((r) => r.missing);

  async function save(format: "xlsx" | "pdf") {
    setBusy(format);
    try {
      await api.downloadPayList(
        runId,
        format,
        currentLocale().startsWith("fr") ? "fr" : "en",
        `${tr("Pay List")} ${periodLabel(period)}.${format}`,
      );
    } catch (e) {
      toast.error(payrollErrMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const cols: Column<Row>[] = [
    {
      key: "name",
      label: tr("Employee"),
      render: (r) => (
        <div className="min-w-0">
          <div className="font-medium text-foreground">{r.employee_name || tr("Unknown")}</div>
          {r.staff_no && <div className="text-xs text-muted-foreground">{r.staff_no}</div>}
        </div>
      ),
    },
    { key: "method", label: tr("Paid By"), render: (r) => method(r.payment_method) },
    {
      key: "account",
      label: tr("Account or Number"),
      render: (r) =>
        r.missing ? (
          <span className="text-warn">{tr("Not on the employee page")}</span>
        ) : (
          <div className="min-w-0">
            <div className="num break-all">{r.account || ""}</div>
            <div className="text-xs text-muted-foreground">{[r.bank, r.holder].filter(Boolean).join(" · ")}</div>
          </div>
        ),
    },
    {
      key: "net",
      label: tr("Net Pay"),
      className: "num text-right",
      render: (r) => <span className="font-semibold text-foreground">{num(Math.round(r.net_pay))}</span>,
    },
  ];

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={tv("Pay List, {{month}}", { month: periodLabel(period) })}
      footer={
        <>
          <Button variant="outline" loading={busy === "xlsx"} disabled={!d || !!busy} onClick={() => void save("xlsx")}>
            {tr("Download Excel")}
          </Button>
          <Button loading={busy === "pdf"} disabled={!d || !!busy} onClick={() => void save("pdf")}>
            {tr("Download PDF")}
          </Button>
        </>
      }
    >
      {list.error && <ErrorState message={tr(list.error)} />}
      {!d && !list.error && <Skeleton className="h-64 w-full" />}
      {d && (
        <div className="space-y-4">
          {missing.length > 0 && (
            <Callout
              tone="warn"
              title={missing.length === 1 ? tr("1 person has no account on file") : tv("{{n}} people have no account on file", { n: missing.length })}
            >
              <span className="mt-0.5 block">
                {tv("Add it on the employee page: {{names}}.", { names: nameList(missing.map((r) => r.employee_name)) })}
              </span>
            </Callout>
          )}
          <DataList columns={cols} rows={d.rows} loading={false} error={null} rowKey={(r) => r.employee_id} />
          <div className="flex items-baseline justify-between text-sm font-semibold">
            <span>{tr("Total")}</span>
            <span className="num">{francs(d.total)}</span>
          </div>
          {d.others.length > 0 && (
            <section className="space-y-1">
              <h3 className="text-micro uppercase text-muted-foreground">{tr("Withheld for Others")}</h3>
              {d.others.map((o) => (
                <div key={o.label} className="flex items-baseline justify-between gap-3 text-sm">
                  <span>{o.label}</span>
                  <span className="num">{num(Math.round(o.amount))}</span>
                </div>
              ))}
            </section>
          )}
        </div>
      )}
    </Modal>
  );
}

export function PayListButton({ runId, period }: { runId: string; period: string }) {
  const payroll = useCan("MOD-17");
  const finance = useCan("MOD-49");
  const [open, setOpen] = React.useState(false);
  // The page it is drawn on already asks for Payroll itself.
  const canRead = payroll("approve") || finance("approve") || finance("edit");
  return (
    <>
      {canRead && (
        <Button variant="outline" onClick={() => setOpen(true)}>
          {tr("Pay List")}
        </Button>
      )}
      {open && <PayListModal runId={runId} period={period} onClose={() => setOpen(false)} />}
    </>
  );
}
