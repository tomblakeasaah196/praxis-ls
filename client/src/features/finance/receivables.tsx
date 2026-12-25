/**
 * Smart Receivables (MOD-52) — ageing buckets, receipts ledger with post-to-GL,
 * dunning reminders, and a receipt detail drawer (FIFO allocations). Composes the
 * locked shared kit; every accent resolves to --primary (settings-driven).
 */
import { pageShell } from "@/lib/layout";
import { tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { RowActions } from "@/components/ui/row-actions";
import { FormButtons } from "@/components/ui/form-buttons";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { useUpload } from "@/lib/use-upload";
import { fileToDataUrl } from "@/lib/image-compress";
import { Input } from "@/components/ui/input";
import { AmountInput } from "@/components/amount-input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { InvoiceViews } from "./invoice-view-switch";
import { invoiceStatus } from "./shared";
import { DocButton } from "@/components/doc-button";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill, type Tone } from "@/components/ui/pill";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { useList, useResource, errMsg } from "@/lib/use-resource";
import { useFocusRow } from "@/lib/use-focus-row";
import { money, dateFmt, todayISO, labelOf } from "@/lib/format";
import type { Client, Entity } from "@/lib/masterdata-api";
import * as api from "@/lib/finance-api";
import { PaymentProofQueue } from "@/features/portal/client-portal-staff";
import { useCan } from "@/lib/route-access";

const shell = pageShell.wide;
const TONES: Record<string, Tone> = {
  DRAFT: "mute",
  POSTED_LOCKED: "ok",
  REVERSED: "bad",
};
const tone = (s?: string | null): Tone =>
  TONES[String(s || "").toUpperCase()] || "mute";
const METHODS = ["BANK", "CASH", "MOBILE_MONEY", "CHEQUE"];
/** How a payment reached us, as a person says it. */
const METHOD_NAME: Record<string, string> = {
  BANK: "Bank Transfer",
  CASH: "Cash",
  MOBILE_MONEY: "Mobile Money",
  CHEQUE: "Cheque",
};
const methodName = (m?: string | null) => labelOf(METHOD_NAME, String(m || "").toUpperCase());
const nameMap = (rows: Client[] | null) => {
  const m: Record<string, string> = {};
  (rows || []).forEach((c) => {
    m[String(c.client_id)] = c.name;
  });
  return m;
};

/* ── create receipt ── */
const KIND_FOR_METHOD: Record<string, string> = {
  BANK: "BANK",
  CHEQUE: "BANK",
  MOBILE_MONEY: "MOMO",
  CASH: "CASH",
};
function ReceiptForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const { rows: clients } = useList<Client>("/clients");
  const { rows: treasury } = useList<api.TreasuryAccount>("/treasury-accounts");
  const [f, setF] = React.useState({
    client_id: "",
    method: "BANK",
    treasury_account_id: "",
    amount: "",
    received_on: todayISO(),
  });
  /**
   * Deferred: the slip can only be attached once the receipt exists, so the
   * bytes wait for Save and `send` reads the id from a ref set at that moment.
   * The preview and the compression still happen the instant it is picked.
   *
   * `profile="document"` — a bank slip or cheque image is evidence of a
   * payment, so it is never tonally corrected.
   */
  const receiptIdRef = React.useRef<string | null>(null);
  const slip = useUpload({
    profile: "document",
    autoStart: false,
    send: async (file, ctx) =>
      api.uploadReceiptSlip(
        receiptIdRef.current as string,
        await fileToDataUrl(file),
        ctx.onProgress,
      ),
  });
  const slipItem = slip.items[0] ?? null;
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const decimals = useDecimalsOf()("XAF");
  const wantsAccount = f.method !== "CASH";
  const accounts = (treasury || []).filter(
    (t) => t.kind === KIND_FOR_METHOD[f.method],
  );
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await api.createReceipt({
        client_id: f.client_id,
        method: f.method,
        treasury_account_id: f.treasury_account_id || undefined,
        amount: Number(f.amount),
        received_on: f.received_on || undefined,
      });
      if (slipItem && created?.receipt_id) {
        receiptIdRef.current = created.receipt_id;
        const { ok } = await slip.start();
        if (!ok) {
          // The receipt IS created — saying otherwise would have them log it
          // twice. Name what actually failed instead.
          setError(
            tr("The receipt was saved, but its slip did not upload. Attach it again from the receipt."),
          );
          return;
        }
      }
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
      title={tr("New Receipt")}
      description={tr("Record what a client paid. Posting it settles their oldest invoices first.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Client")} required>
            <Select
              value={f.client_id}
              onChange={(e) => set("client_id", e.target.value)}
            >
              <option value="">{tr("Select client…")}</option>
              {(clients || []).map((c) => (
                <option key={c.client_id} value={c.client_id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={trc("Method", "payment")} required>
            <Select
              value={f.method}
              onChange={(e) => {
                set("method", e.target.value);
                set("treasury_account_id", "");
              }}
            >
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {methodName(m)}
                </option>
              ))}
            </Select>
          </Field>
          {wantsAccount && (
            <Field
              label={tr("Receiving Account")}
              required
              className="sm:col-span-2"
              about={tr("The bank or mobile money account the money landed in.")}
            >
              <Select
                value={f.treasury_account_id}
                onChange={(e) => set("treasury_account_id", e.target.value)}
              >
                <option value="">{tr("Select account…")}</option>
                {accounts.map((t) => (
                  <option
                    key={t.treasury_account_id}
                    value={t.treasury_account_id}
                  >
                    {t.label} · {t.coa_code}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label={tr("Amount")} required>
            <AmountInput className="num text-right" decimals={decimals} value={f.amount} onChange={(v) => set("amount", v)} />
          </Field>
          <Field label={tr("Received On")}>
            <DateField
              value={f.received_on}
              onChange={(iso) => set("received_on", iso)}
            />
          </Field>
          <Field
            label={tr("Bank Slip")}
            className="sm:col-span-2"
            about={tr("The bank slip, the transfer confirmation or a picture of the cheque.")}
          >
            <FilePicker
              accept="image/*,application/pdf"
              hint={tr("Image or PDF, optional")}
              onPick={(files) => void slip.pick(files)}
            />
            <UploadList
              className="mt-2"
              items={slip.items}
              onRemove={slip.remove}
              onRetry={slip.retry}
            />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={
            !f.client_id ||
            !(Number(f.amount) > 0) ||
            (wantsAccount && !f.treasury_account_id) ||
            busy
          }
          onCancel={onClose}
          saveLabel={tr("Create Receipt")}
        />
      </form>
    </Modal>
  );
}

/* ── post receipt to GL ── */
function PostForm({
  receipt,
  onClose,
  onSaved,
}: {
  receipt: api.Receipt;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { rows: entities } = useList<Entity>("/entities");
  const [f, setF] = React.useState({
    entity_id: "",
    entry_date: todayISO(),
    source_doc_ref: "",
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  // One company: it is the one that was paid, and nobody is asked.
  const only = entities?.length === 1 ? entities[0].entity_id : "";
  const entityId = f.entity_id || only;
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.postReceipt(receipt.receipt_id, {
        entity_id: entityId || undefined,
        entry_date: f.entry_date,
        source_doc_ref: f.source_doc_ref || undefined,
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
      title={tr("Post Receipt")}
      description={tv("{{amount}} settles the client's oldest invoices first. What is left stays in the client's favour.", { amount: money(receipt.amount) })}
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Entity")} required>
            <Select
              value={entityId}
              onChange={(e) => set("entity_id", e.target.value)}
            >
              <option value="">{tr("Select entity…")}</option>
              {(entities || []).map((en) => (
                <option key={en.entity_id} value={en.entity_id}>
                  {en.legal_name || en.code}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Entry Date")} required>
            <DateField
              value={f.entry_date}
              onChange={(iso) => set("entry_date", iso)}
            />
          </Field>
          <Field label={tr("Source Document Ref")} className="sm:col-span-2">
            <Input
              value={f.source_doc_ref}
              onChange={(e) => set("source_doc_ref", e.target.value)}
              placeholder={tr("Bank slip or transfer reference")}
            />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || !entityId || !f.entry_date}
          onCancel={onClose}
          saveLabel={tr("Post Receipt")}
        />
      </form>
    </Modal>
  );
}

/* ── receipt detail drawer ── */
function ReceiptDrawer({
  receipt,
  clientLabel,
  onClose,
}: {
  receipt: api.Receipt;
  clientLabel: string;
  onClose: () => void;
}) {
  const d = useResource(
    () => api.getReceipt(receipt.receipt_id),
    [receipt.receipt_id],
  );
  const rec = d.data;
  // allocation rows carry invoice_id only — resolve to doc numbers (§5)
  const { rows: invoices } = useList<api.InvoiceRow>("/final-invoices");
  const invoiceNo = React.useMemo(() => {
    const m: Record<string, string> = {};
    (invoices || []).forEach((iv) => {
      if (iv.doc_number) m[iv.invoice_id] = iv.doc_number;
    });
    return m;
  }, [invoices]);
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={`${tr("Receipt")} · ${money(receipt.amount)}`}
      description={[clientLabel, methodName(receipt.method)].filter(Boolean).join(" · ")}
    >
      {d.loading ? (
        <div className="py-8 text-center micro">{tr("Loading…")}</div>
      ) : d.error ? (
        <ErrorState message={d.error} />
      ) : rec ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-border bg-card/40 px-3.5 py-2.5">
              <div className="micro mb-1">{tr("Amount")}</div>
              <div className="num text-lg font-medium text-primary-ink">
                {money(rec.amount)}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-card/40 px-3.5 py-2.5">
              <div className="micro mb-1">{tr("Received On")}</div>
              <div className="num text-lg font-medium">
                {dateFmt(rec.received_on)}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-card/40 px-3.5 py-2.5">
              <div className="micro mb-1">{tr("Status")}</div>
              <div className="mt-1">
                <Pill tone={tone(rec.status)}>{invoiceStatus(rec.status)}</Pill>
              </div>
            </div>
          </div>
          <div>
            <div className="micro mb-2">{tr("Invoices Paid")}</div>
            {(rec.allocations || []).length ? (
              <ol className="space-y-1.5">
                {(rec.allocations || []).map((a, i) => (
                  <li
                    key={a.allocation_id || i}
                    className="flex items-center justify-between rounded-md border border-border px-3 py-1.5"
                  >
                    <span className="num text-sm">
                      {a.invoice_id
                        ? invoiceNo[a.invoice_id] || tr("Invoice")
                        : ""}
                    </span>
                    <span className="num text-sm text-primary-ink">
                      {money(a.amount)}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <span className="micro">
                {rec.status === "DRAFT"
                  ? tr("None yet. Posting the receipt settles the client's oldest invoices first.")
                  : tr("None. The money stays in the client's favour.")}
              </span>
            )}
          </div>
          <div className="flex justify-end border-t pt-3">
            <DocButton
              docType="PAYMENT_RECEIPT"
              id={receipt.receipt_id}
              title={`${tr("Receipt")} ${money(receipt.amount)}`}
            />
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

export function ReceivablesPage() {
  const can = useCan("MOD-52");
  const { rows, error, loading, reload } = useList<api.Receipt>("/receivables");
  const { rows: clients } = useList<Client>("/clients");
  const ageing = useResource(() => api.getAgeing(), []);
  const dunning = useResource(() => api.getReminders(), []);
  const [creating, setCreating] = React.useState(false);
  const [posting, setPosting] = React.useState<api.Receipt | null>(null);
  const [view, setView] = React.useState<api.Receipt | null>(null);
  const clientName = nameMap(clients);
  const a = ageing.data;
  // Deep-link from the client 360's KPI drill-in — `?focus=<receipt_id>`
  // highlights the matching row, scrolls it into view and pops the detail
  // drawer, so landing here reads as "opened that receipt", not "moved to a
  // list where the record you were looking at is somewhere below the fold".
  const { focusId } = useFocusRow(rows);
  React.useEffect(() => {
    if (!focusId || !rows) return;
    const hit = rows.find((r) => r.receipt_id === focusId);
    if (hit) setView(hit);
  }, [focusId, rows]);

  const columns: Column<api.Receipt>[] = [
    {
      key: "received_on",
      label: tr("Received On"),
      render: (r) => <span className="num">{dateFmt(r.received_on)}</span>,
    },
    {
      key: "client_id",
      label: tr("Client"),
      render: (r) => (r.client_id ? clientName[r.client_id] || "" : ""),
    },
    {
      key: "method",
      label: trc("Method", "payment"),
      render: (r) => <Pill tone="mute">{methodName(r.method)}</Pill>,
    },
    {
      key: "amount",
      label: tr("Amount"),
      className: "num text-right",
      render: (r) => money(r.amount),
    },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => <Pill tone={tone(r.status)}>{invoiceStatus(r.status)}</Pill>,
    },
    {
      key: "_a",
      label: "",
      // POST /receivables/:id/post is MOD-52 `approve`.
      render: (r) =>
        r.status === "DRAFT" && can("approve") ? (
          // <RowActions> rather than the hand-rolled click shield these five
          // screens carried: it is the same six lines, and it is also where the
          // row-action button height is bounded so the row honours the density
          // preference (Phase 5).
          <RowActions>
            <Button size="sm" variant="outline" onClick={() => setPosting(r)}>
              {trc("Post", "ledger")}
            </Button>
          </RowActions>
        ) : null,
    },
  ];

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Billing" to="/billing" />}
        title={tr("Ageing")}
        description={tr("What clients still owe, how late it is, and the payments received.")}
        action={can("create") && <Button onClick={() => setCreating(true)}>{tr("New Receipt")}</Button>}
      />
      <HubTabs />
      <InvoiceViews />
      <KpiRow>
        <KpiTile label={tr("Not Due Yet")} value={money(a?.current)} />
        <KpiTile label={tr("1 to 30 Days Late")} value={money(a?.d1_30)} />
        <KpiTile label={tr("31 to 60 Days Late")} value={money(a?.d31_60)} />
        <KpiTile label={tr("61 to 90 Days Late")} value={money(a?.d61_90)} />
        <KpiTile label={tr("Over 90 Days Late")} value={money(a?.d90_plus)} />
      </KpiRow>

      {/* Client-portal "I've paid" claims waiting for finance — absent when none. */}
      <PaymentProofQueue
        compact
        onChanged={() => {
          reload();
          ageing.reload();
        }}
      />

      {(dunning.data?.reminders || []).length > 0 && (
        <div className="mb-5 rounded-lg border border-[rgb(var(--warn))]/40 bg-[rgb(var(--warn))]/10 px-4 py-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-medium">{tr("Payment Reminders to Send")}</span>
            <Pill tone="warn">{dunning.data?.count}</Pill>
          </div>
          <ol className="space-y-1">
            {(dunning.data?.reminders || []).slice(0, 6).map((rm) => (
              <li
                key={rm.invoice_id}
                className="flex items-center justify-between text-sm"
              >
                <span>
                  {rm.doc_number || tr("Invoice")}
                  {rm.client_id ? ` · ${clientName[rm.client_id] || ""}` : ""}
                </span>
                <span className="flex items-center gap-3">
                  <span className="micro">{rm.days_overdue === 1 ? tr("1 day late") : tv("{{n}} days late", { n: rm.days_overdue })}</span>
                  <span className="num">{money(rm.outstanding)}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}

      <DataList
        columns={columns}
        rows={rows}
        error={error}
        loading={loading}
        rowKey={(r) => r.receipt_id}
        onRowClick={(r) => setView(r)}
        highlightRowKey={focusId}
        empty={{
          title: tr("No receipts yet"),
          hint: tr("Record what a client paid to settle their invoices."),
        }}
      />

      {creating && (
        <ReceiptForm
          onClose={() => setCreating(false)}
          onSaved={() => {
            reload();
            ageing.reload();
            dunning.reload();
          }}
        />
      )}
      {posting && (
        <PostForm
          receipt={posting}
          onClose={() => setPosting(null)}
          onSaved={() => {
            reload();
            ageing.reload();
            dunning.reload();
          }}
        />
      )}
      {view && (
        <ReceiptDrawer
          receipt={view}
          clientLabel={view.client_id ? clientName[view.client_id] || "" : ""}
          onClose={() => setView(null)}
        />
      )}
    </section>
  );
}
