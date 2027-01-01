/**
 * My Requests: the money and the purchases the person signed in has asked
 * for, as a tab of My Workspace (Transact restructure §8, TRX-70 to TRX-73).
 *
 * ── WHY IT IS UNGATED ──────────────────────────────────────────────────────
 *
 * Asking for money used to need the Finance module (MOD-49) and asking for a
 * purchase the Procurement one (MOD-62), so most people asked someone who had
 * them. The guide moves the control to where it belongs: anyone may ASK, and
 * approval decides. Every call here is a `/mine` endpoint
 * (`/payment-requests/mine`, `/regie/mine`, `/purchase-requests/mine`) whose
 * owner is read from the session, never from a parameter, so there is nothing
 * to grant and nobody else's request can be reached from this page.
 *
 * ── NOTHING HERE IS A COPY ─────────────────────────────────────────────────
 *
 * The request form, its worksheet and lines, the justification and the cash
 * advance detail are Finance's own components, handed the `MY_REQUESTS` and
 * `MY_ADVANCES` ports from `costing-api.ts`; the purchase form is
 * Procurement's, handed `createMyPurchaseRequest` and `updateMyPurchaseRequest`. What differs is the routes
 * they call and the steps they offer (a requester submits and reopens; Finance
 * validates, approves and pays), not the screens.
 */
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { tabStep } from "@/lib/pressed-tab";
import { useUrlTab } from "@/lib/use-url-tab";
import { pageShell } from "@/lib/layout";
import { tr, trc } from "@/lib/i18n";
import { useList, useResource, errMsg } from "@/lib/use-resource";
import { pageUrl, useMorePages } from "@/lib/use-more-pages";
import { money, num, dateFmt } from "@/lib/format";
import { heldTotal } from "@/lib/held-total";
import { Button } from "@/components/ui/button";
import { RefusalCallout } from "@/components/refusal-callout";
import { Pill } from "@/components/ui/pill";
import { Modal } from "@/components/ui/modal";
import { SectionTabs } from "@/components/ui/section-tabs";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { LoadMore } from "@/components/ui/load-more";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import * as api from "@/lib/costing-api";
import * as procurement from "@/lib/procurement-api";
import { CashRequestForm } from "@/features/costing/cash-request-form";
import { CashRequest360Modal } from "@/features/costing/cash-request-360";
import { requestName, statusLabel, statusTone } from "@/features/costing/cash-request-model";
import { RegieDetail, WindowPill } from "@/features/costing/regie-detail";
import { PrForm } from "@/features/procurement/purchase-request-form";
import { prStanding, requestTitle, requestTone } from "@/features/procurement/purchase-request-model";

/* ── the tabs ─────────────────────────────────────────────────────────────── */

export const MY_REQUESTS_TABS = ["payment", "purchase"] as const;
type Tab = (typeof MY_REQUESTS_TABS)[number];
const TAB_LABEL: Record<Tab, string> = { payment: "Payment", purchase: "Purchase" };

/** Payment's second row: the requests, then the cash the person holds. */
export const PAYMENT_TABS = ["requests", "advances"] as const;
type PaymentView = (typeof PAYMENT_TABS)[number];
/** The address parameter that carries the sub-tab, as in My HR. */
const VIEW_PARAM = "view";
const VIEW_LABEL: Record<PaymentView, string> = { requests: "Requests", advances: "Cash Advances" };

const n = (v: unknown) => (v == null ? 0 : Number(v));

/* ── Payment › Requests ───────────────────────────────────────────────────── */

function PaymentRequests() {
  const url = pageUrl("/payment-requests/mine");
  const list = useList<api.CashRequest>(url);
  const mine = useMorePages(url, list.rows, { keyOf: (r) => r.cash_request_id });
  const kpis = useResource(() => api.myRequestKpis(), []);
  const [creating, setCreating] = React.useState(false);
  const [open, setOpen] = React.useState<api.CashRequest | null>(null);
  const reload = () => {
    list.reload();
    kpis.reload();
  };
  const k = kpis.data;

  const columns: Column<api.CashRequest>[] = [
    {
      key: "ref",
      label: tr("Reference"),
      render: (r) => <span className="num">{requestName(r)}</span>,
    },
    {
      key: "for",
      label: tr("For"),
      render: (r) => r.beneficiary || r.overhead_justification || (r.category === "OVH" ? tr("Overhead") : tr("Operations")),
    },
    {
      key: "amount",
      label: tr("Amount"),
      className: "text-right",
      render: (r) => <span className="num tabular-nums">{money(r.amount ?? r.total_budget, r.currency || "XAF")}</span>,
    },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => <Pill tone={statusTone(r.status)}>{statusLabel(r.status)}</Pill>,
    },
    { key: "created", label: tr("Raised"), render: (r) => dateFmt(r.created_at) },
  ];

  return (
    <>
      {k && (
        <KpiRow>
          <KpiTile label={tr("Drafts")} value={num(k.draft)} />
          <KpiTile label={tr("Waiting for Finance")} value={num(n(k.to_validate) + n(k.to_approve))} />
          <KpiTile label={tr("Approved, Not Paid")} value={num(n(k.to_disburse) + n(k.partially_disbursed))} />
          <KpiTile label={trc("Paid", "requests")} value={num(n(k.disbursed) + n(k.justified))} />
        </KpiRow>
      )}
      <div className="mb-3 flex justify-end">
        <Button onClick={() => setCreating(true)}>{tr("New Payment Request")}</Button>
      </div>
      <DataList
        columns={columns}
        rows={list.rows && mine.rows}
        error={list.error}
        loading={list.loading}
        rowKey={(r) => r.cash_request_id}
        onRowClick={setOpen}
        empty={{
          title: tr("No payment requests yet"),
          hint: tr("Ask for money for an operations file you work on, or for the office."),
        }}
      />
      <LoadMore pages={mine} />
      {creating && (
        <CashRequestForm
          port={api.MY_REQUESTS}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            reload();
            setOpen({ cash_request_id: id, status: "DRAFT" });
          }}
        />
      )}
      {open && (
        <CashRequest360Modal
          id={open.cash_request_id}
          reference={requestName(open)}
          port={api.MY_REQUESTS}
          onClose={() => setOpen(null)}
          onChanged={reload}
        />
      )}
    </>
  );
}

/* ── Payment › Cash Advances ──────────────────────────────────────────────── */

function CashAdvances() {
  const list = useResource(() => api.myRegie(), []);
  const [open, setOpen] = React.useState<string | null>(null);
  const rows = list.data || [];
  const owed = heldTotal(rows);

  const columns: Column<api.RegieWatch>[] = [
    {
      key: "ref",
      label: tr("Reference"),
      render: (r) => <span className="num">{r.doc_number || r.ref || r.regie_advance_id.slice(0, 8)}</span>,
    },
    { key: "issued", label: trc("Issued", "advancedate"), render: (r) => dateFmt(r.issued_on) },
    {
      key: "open",
      label: tr("To Justify"),
      className: "text-right",
      render: (r) => <span className="num tabular-nums">{money(r.open_balance, r.currency)}</span>,
    },
    { key: "window", label: trc("Window", "advance"), render: (r) => <WindowPill days={r.days_to_window} aged={r.is_aged} /> },
  ];

  return (
    <>
      {rows.length > 0 && (
        <KpiRow>
          <KpiTile label={tr("Open Advances")} value={num(rows.length)} />
          <KpiTile label={tr("To Justify")} value={money(owed.amount, owed.currency)} tone={owed.amount > 0 ? "warn" : undefined} />
        </KpiRow>
      )}
      <DataList
        columns={columns}
        rows={list.data || null}
        error={list.error}
        loading={list.loading}
        rowKey={(r) => r.regie_advance_id}
        onRowClick={(r) => setOpen(r.regie_advance_id)}
        empty={{
          title: tr("No cash to account for"),
          hint: tr("An advance appears here when Finance pays you a request marked as one."),
        }}
      />
      {open && (
        <Modal open size="wide" onClose={() => setOpen(null)} title={tr("Cash Advance")}>
          <RegieDetail advanceId={open} port={api.MY_ADVANCES} onChanged={list.reload} />
        </Modal>
      )}
    </>
  );
}

/* ── Purchase ─────────────────────────────────────────────────────────────── */

function PurchaseDetail({
  id,
  onClose,
  onChanged,
}: {
  id: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const res = useResource(() => procurement.getMyPurchaseRequest(id), [id]);
  const pr = res.data;
  const toast = useToast();
  const [confirm, confirmUi] = useConfirm();
  const [busy, setBusy] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const lines = pr?.lines || [];
  const total = lines.reduce((s, l) => s + n(l.qty) * n(l.unit_price), 0);

  async function submit() {
    const ok = await confirm({
      title: tr("Send this request for approval?"),
      body: tr("You cannot change it once it is sent."),
      confirmLabel: tr("Submit"),
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await procurement.submitMyPurchaseRequest(id);
      toast.success(tr("Sent for approval"));
      res.reload();
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      size="wide"
      onClose={onClose}
      title={pr ? requestTitle(pr) : tr("Purchase Request")}
    >
      {res.error ? (
        <ErrorState message={res.error} />
      ) : !pr ? (
        <div className="text-muted-foreground">{tr("Loading…")}</div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={requestTone(pr)}>{prStanding(pr)}</Pill>
            {pr.department && <span className="text-sm text-muted-foreground">{pr.department}</span>}
          </div>
          <RefusalCallout refusal={pr.refusal} />
          {pr.justification && <p className="text-sm text-foreground">{pr.justification}</p>}
          {lines.length === 0 ? (
            <EmptyState title={tr("No items")} />
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>{tr("Item")}</TH>
                  <TH className="text-right">{tr("Qty")}</TH>
                  <TH className="text-right">{tr("Unit Price")}</TH>
                  <TH className="text-right">{tr("Amount")}</TH>
                </TR>
              </THead>
              <TBody>
                {lines.map((l, i) => (
                  <TR key={l.pr_line_id || i}>
                    <TD>{l.label || "—"}</TD>
                    <TD className="num text-right tabular-nums">{num(n(l.qty))}</TD>
                    <TD className="num text-right tabular-nums">{money(n(l.unit_price))}</TD>
                    <TD className="num text-right tabular-nums">{money(n(l.qty) * n(l.unit_price))}</TD>
                  </TR>
                ))}
                <TR>
                  <TD className="font-medium">{tr("Total")}</TD>
                  <TD />
                  <TD />
                  <TD className="num text-right font-medium tabular-nums">{money(total)}</TD>
                </TR>
              </TBody>
            </Table>
          )}
          {error && <ErrorState message={error} />}
          {pr.status === "DRAFT" && (
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setEditing(true)}>
                {tr("Edit")}
              </Button>
              <Button loading={busy} onClick={submit}>
                {tr("Submit")}
              </Button>
            </div>
          )}
        </div>
      )}
      {editing && pr && (
        <PrForm
          request={pr}
          save={(body) => procurement.updateMyPurchaseRequest(id, body)}
          onClose={() => setEditing(false)}
          onSaved={() => {
            res.reload();
            onChanged();
          }}
        />
      )}
      {confirmUi}
    </Modal>
  );
}

function PurchaseRequests() {
  const url = pageUrl("/purchase-requests/mine");
  const list = useList<procurement.MyPurchaseRequest>(url);
  const mine = useMorePages(url, list.rows, { keyOf: (r) => r.pr_id });
  const [creating, setCreating] = React.useState(false);
  const [open, setOpen] = React.useState<string | null>(null);

  const columns: Column<procurement.MyPurchaseRequest>[] = [
    {
      key: "ref",
      label: tr("Reference"),
      render: (r) => <span className="num">{r.ref || tr("Not yet numbered")}</span>,
    },
    { key: "why", label: tr("Justification"), render: (r) => r.justification || "—" },
    { key: "items", label: trc("Items", "purchase"), className: "text-right", render: (r) => num(n(r.line_count)) },
    {
      key: "total",
      label: tr("Amount"),
      className: "text-right",
      render: (r) => <span className="num tabular-nums">{money(n(r.total))}</span>,
    },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => <Pill tone={requestTone(r)}>{prStanding(r)}</Pill>,
    },
    { key: "created", label: tr("Raised"), render: (r) => dateFmt(r.created_at) },
  ];

  return (
    <>
      <div className="mb-3 flex justify-end">
        <Button onClick={() => setCreating(true)}>{tr("New Purchase Request")}</Button>
      </div>
      <DataList
        columns={columns}
        rows={list.rows && mine.rows}
        error={list.error}
        loading={list.loading}
        rowKey={(r) => r.pr_id}
        onRowClick={(r) => setOpen(r.pr_id)}
        empty={{
          title: tr("No purchase requests yet"),
          hint: tr("Ask for something to be bought. Procurement approves it and raises the order."),
        }}
      />
      <LoadMore pages={mine} />
      {creating && (
        <PrForm
          save={procurement.createMyPurchaseRequest}
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            list.reload();
            if (id) setOpen(id);
          }}
        />
      )}
      {open && <PurchaseDetail id={open} onClose={() => setOpen(null)} onChanged={list.reload} />}
    </>
  );
}

/* ── the page ─────────────────────────────────────────────────────────────── */

export function MyRequestsPage() {
  const [tab] = useUrlTab(MY_REQUESTS_TABS, "payment");
  const [view] = useUrlTab(PAYMENT_TABS, "requests", VIEW_PARAM);
  const [params, setParams] = useSearchParams();

  // ⌘K opens `?tab=advances`: a link that names only the sub-tab lands on it.
  const named = params.get("tab") || "";
  React.useEffect(() => {
    if (!(PAYMENT_TABS as readonly string[]).includes(named)) return;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("tab");
        next.set("view", named);
        return next;
      },
      { replace: true },
    );
  }, [named, setParams]);

  // One write per change, so the tab and the sub-tab never disagree.
  const go = React.useCallback(
    (nextTab: Tab, nextView?: PaymentView) => {
      // The tab already open is not a step.
      if (nextTab === tab && (!nextView || nextView === view)) return;
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          if (nextTab === "payment") p.delete("tab");
          else p.set("tab", nextTab);
          if (nextTab === "payment" && nextView && nextView !== "requests") p.set("view", nextView);
          else p.delete("view");
          p.delete("field");
          return p;
        },
        tabStep(),
      );
    },
    [setParams, tab, view],
  );

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="My Workspace" to="/workspace" />}
        title={tr("My Requests")}
        description={tr(
          "The payments and purchases you have asked for, where each one stands, and the cash you hold to account for. Only you and the people who decide on them see these.",
        )}
      />
      <HubTabs />
      <div className="mb-4">
        <SectionTabs
          label={tr("My Requests sections")}
          value={tab}
          onChange={(t) => go(t)}
          tabs={MY_REQUESTS_TABS.map((t) => ({ value: t, label: tr(TAB_LABEL[t]) }))}
        />
      </div>
      {tab === "payment" && (
        <>
          <div className="mb-4">
            <SectionTabs
              label={tr("Payment views")}
              value={view}
              onChange={(v) => go("payment", v)}
              tabs={PAYMENT_TABS.map((v) => ({ value: v, label: tr(VIEW_LABEL[v]) }))}
            />
          </div>
          {view === "requests" ? <PaymentRequests /> : <CashAdvances />}
        </>
      )}
      {tab === "purchase" && <PurchaseRequests />}
    </section>
  );
}
