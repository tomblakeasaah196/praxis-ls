/**
 * Final invoices — the list, its KPI band and the lifecycle actions.
 *
 * Split out of `features/finance/pages.tsx` in Phase 3 (audit F7).
 */
import { pageShell } from "@/lib/layout";
import { tr, trc } from "@/lib/i18n";
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { tenant, ApiError } from "@/lib/api-client";
import { useFocusRow } from "@/lib/use-focus-row";
import { dateFmt, money as moneyFmt, smartCell } from "@/lib/format";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { InvoiceViews } from "./invoice-view-switch";
import { invoiceStatus } from "./shared";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { Button } from "@/components/ui/button";
import * as fin from "@/lib/finance-api";
import {
  InvoiceDraftForm,
  InvoiceSubmitForm,
  InvoiceEditForm,
} from "./invoice-forms";
import { InvoiceBundleModal } from "@/features/portal/invoice-bundle-modal";
import { useCan } from "@/lib/route-access";

function invField(r: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) if (r[k] !== undefined && r[k] !== null) return r[k];
  return null;
}

export function InvoicesPage() {
  const can = useCan("MOD-51");
  const [rows, setRows] = React.useState<Record<string, unknown>[] | null>(
    null,
  );
  const [error, setError] = React.useState<string | null>(null);
  const [nonce, setNonce] = React.useState(0);
  const [draftOpen, setDraftOpen] = React.useState(false);
  const [submitTarget, setSubmitTarget] = React.useState<Record<
    string,
    unknown
  > | null>(null);
  const [editId, setEditId] = React.useState<string | null>(null);
  const [shareId, setShareId] = React.useState<string | null>(null);
  const [clientName, setClientName] = React.useState<Record<string, string>>(
    {},
  );
  const navigate = useNavigate();
  const reload = () => setNonce((n) => n + 1);
  // `?focus=<invoice_id>` from the client 360's KPI drill-in — surface the row
  // (ring + scroll) so the user can act on it from the list.
  const { focusId } = useFocusRow(rows);

  React.useEffect(() => {
    fin
      .loadClients()
      .then((opts) =>
        setClientName(Object.fromEntries(opts.map((o) => [o.id, o.label]))),
      )
      .catch(() => {}); // name resolution is best-effort — the table still renders
  }, []);

  React.useEffect(() => {
    let live = true;
    setRows(null);
    setError(null);
    tenant<Record<string, unknown>[]>("/final-invoices")
      .then((d) => live && setRows(Array.isArray(d) ? d : []))
      .catch((e) => {
        if (!live) return;
        if (e instanceof ApiError && e.status === 403)
          setError(tr("You don't have permission to view this."));
        else setError(e instanceof ApiError ? e.message : tr("Failed to load."));
      });
    return () => {
      live = false;
    };
  }, [nonce]);

  const isDraft = (r: Record<string, unknown>) => {
    const s = String(invField(r, ["status", "state"]) ?? "").toUpperCase();
    return s === "" || s === "DRAFT";
  };

  const list = rows ?? [];
  const money0 = (v: unknown) => moneyFmt(v as number | string | null);
  const totalTtc = list.reduce(
    (s, r) =>
      s + (Number(invField(r, ["total_ttc", "total", "amount_ttc"]) ?? 0) || 0),
    0,
  );
  const columns: Column<Record<string, unknown>>[] = [
    {
      key: "ref",
      label: tr("Number"),
      render: (r) => (
        <span className="num font-medium text-foreground">
          {smartCell(invField(r, ["doc_number", "ref"]) ?? tr("Draft"))}
        </span>
      ),
    },
    {
      key: "client",
      label: tr("Client"),
      render: (r) =>
        clientName[String(invField(r, ["client_id"]) ?? "")] || "",
    },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => {
        const s = String(invField(r, ["status", "state"]) ?? "");
        return s ? (
          <Pill
            tone={
              /PAID|LOCKED|ISSUED/i.test(s)
                ? "ok"
                : /DRAFT/i.test(s)
                  ? "mute"
                  : "blue"
            }
          >
            {invoiceStatus(s)}
          </Pill>
        ) : (
          <Pill tone="mute">{tr("Draft")}</Pill>
        );
      },
    },
    {
      key: "total",
      label: tr("Total TTC"),
      className: "num text-right",
      // A draft has no VAT yet, so it has no total: its lines' amount is shown, and says so.
      render: (r) =>
        r.lines_ht !== null && r.lines_ht !== undefined ? (
          <>
            {money0(r.lines_ht)}
            <span className="block text-xs font-normal text-muted-foreground">{tr("before VAT")}</span>
          </>
        ) : (
          money0(invField(r, ["total_ttc", "total", "amount_ttc"]))
        ),
    },
    {
      key: "date",
      label: tr("Date"),
      // A draft is dated when it is submitted: until then, the day it was saved.
      render: (r) => (
        <>
          {dateFmt(invField(r, ["invoice_date", "created_at"]) as string | null)}
          {isDraft(r) && !r.issued_on && (
            <span className="block text-xs font-normal text-muted-foreground">{tr("draft saved")}</span>
          )}
        </>
      ),
    },
    {
      key: "due",
      label: tr("Due"),
      render: (r) => dateFmt(invField(r, ["payment_due_on"]) as string | null),
    },
    {
      key: "owed",
      label: tr("Still to Pay"),
      className: "num text-right",
      render: (r) => (r.owed === null || r.owed === undefined ? "" : money0(r.owed)),
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <div className="flex flex-wrap justify-end gap-2">
          {/* Editing a draft and submitting it are both `edit` on the route. */}
          {isDraft(r) && can("edit") && (
            <>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setEditId(String(invField(r, ["invoice_id", "id"]) ?? ""))
                }
              >
                {tr("Edit")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setSubmitTarget(r)}
              >
                {trc("Submit", "invoice")}
              </Button>
            </>
          )}
          {/* Only a posted invoice can be shared, and only a posted one has a sum still to pay. */}
          {r.owed !== null && r.owed !== undefined && String(invField(r, ["type"]) ?? "FINAL").toUpperCase() === "FINAL" && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setShareId(String(invField(r, ["invoice_id", "id"]) ?? ""))}
              title={tr("Send the invoice and its supporting documents to the client's portal")}
            >
              {tr("Share with Client")}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              navigate(
                `/documents/FINAL_INVOICE/${String(invField(r, ["invoice_id", "id"]) ?? "")}?title=${encodeURIComponent(String(invField(r, ["doc_number", "ref"]) ?? tr("Invoice")))}`,
              )
            }
          >
            {tr("View")}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Billing" to="/billing" />}
        title={tr("Invoices")}
        description={tr("Final invoices. Once approved, each one is numbered and posted, and the advances paid on its file are deducted.")}
        action={can("create") && <Button onClick={() => setDraftOpen(true)}>{tr("New Draft")}</Button>}
      />
      <HubTabs />
      <InvoiceViews />
      <KpiRow>
        <KpiTile label={tr("Invoices")} value={String(list.length)} />
        <KpiTile label={tr("Drafts")} value={String(list.filter(isDraft).length)} />
        <KpiTile label={tr("Billed (TTC)")} value={money0(totalTtc)} />
      </KpiRow>
      <DataList
        columns={columns}
        rows={list}
        loading={rows === null}
        error={error}
        rowKey={(r, i) => String(invField(r, ["invoice_id", "id"]) ?? i)}
        highlightRowKey={focusId}
        empty={{
          title: tr("No invoices yet"),
          hint: tr("Create a draft to get started."),
        }}
      />

      <InvoiceDraftForm
        open={draftOpen}
        onClose={() => setDraftOpen(false)}
        onCreated={reload}
      />
      <InvoiceSubmitForm
        invoice={submitTarget}
        onClose={() => setSubmitTarget(null)}
        onSubmitted={reload}
        onEdit={(id) => {
          setSubmitTarget(null);
          setEditId(id);
        }}
      />
      <InvoiceEditForm
        invoiceId={editId}
        onClose={() => setEditId(null)}
        onSaved={reload}
      />
      <InvoiceBundleModal invoiceId={shareId} onClose={() => setShareId(null)} />
    </section>
  );
}
