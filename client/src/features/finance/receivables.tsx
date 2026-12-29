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
import { OtherAmount } from "@/components/other-amount";
import { useExchange } from "@/lib/use-exchange";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Callout } from "@/components/ui/callout";
import { ErrorState } from "@/components/ui/states";
import { BooksDayNotice } from "@/components/books-day";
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
import { money, dateDmy, dateFmt, todayISO, labelOf } from "@/lib/format";
import { ApiError } from "@/lib/api-client";
import { booksDayOf, type BooksDay } from "@/lib/books-day";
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
    /** In francs, when the account is kept in another currency and the day's rate is not the one agreed. */
    settles: "",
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
  const decimalsOf = useDecimalsOf();
  const accounts = (treasury || []).filter(
    (t) => t.kind === KIND_FOR_METHOD[f.method] && t.is_active !== false,
  );
  // Cash goes into a till where there is one: its balance would not move otherwise.
  const wantsAccount = f.method !== "CASH" || accounts.length > 0;
  const accountId = f.treasury_account_id || (accounts.length === 1 ? accounts[0].treasury_account_id : "");
  // The amount typed is what the account shows; the client owes francs (E2E-95).
  const exchange = useExchange({
    account: accounts.find((t) => t.treasury_account_id === accountId),
    accountAmount: Number(f.amount),
    on: f.received_on,
  });
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await api.createReceipt({
        client_id: f.client_id,
        method: f.method,
        treasury_account_id: accountId || undefined,
        ...(exchange.crosses
          ? { account_amount: Number(f.amount), amount: f.settles ? Number(f.settles) : undefined }
          : { amount: Number(f.amount) }),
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
              onChange={(e) => setF((s) => ({ ...s, method: e.target.value, treasury_account_id: "", settles: "" }))}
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
              about={tr("The bank account, till or mobile money account the money landed in.")}
            >
              <Select
                value={accountId}
                // What was agreed for money on one account is not agreed for another's currency.
                onChange={(e) => setF((s) => ({ ...s, treasury_account_id: e.target.value, settles: "" }))}
              >
                <option value="">{tr("Select account…")}</option>
                {accounts.map((t) => (
                  <option
                    key={t.treasury_account_id}
                    value={t.treasury_account_id}
                  >
                    {[t.label, t.coa_code, t.currency === "XAF" ? null : t.currency].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field
            label={exchange.crosses ? tv("Amount ({{currency}})", { currency: exchange.accountCurrency }) : tr("Amount")}
            required
          >
            <AmountInput
              className="num text-right"
              decimals={decimalsOf(exchange.accountCurrency)}
              value={f.amount}
              onChange={(v) => setF((s) => ({ ...s, amount: v, settles: "" }))}
            />
          </Field>
          {exchange.crosses && (
            <OtherAmount
              side="document"
              exchange={exchange}
              label={tv("Counted for the Client ({{currency}})", { currency: exchange.currency })}
              about={tr("What this money pays on the client's account. Worked out at the day's rate: type another amount if you agreed one with them.")}
              value={f.settles}
              onChange={(v) => set("settles", v)}
            />
          )}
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
            (wantsAccount && !accountId) ||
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
    // The books take the money on the day it arrived.
    entry_date: receipt.received_on || todayISO(),
    source_doc_ref: "",
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const several = (entities?.length ?? 0) > 1;
  // The account the money landed in belongs to one company. Only cash that names no till leaves the question open.
  const asksCompany = !receipt.treasury_account_id && several;
  const [books, setBooks] = React.useState<BooksDay | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  function pickDay(day: string) {
    set("entry_date", day);
    setBooks(null);
    setError(null);
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.postReceipt(receipt.receipt_id, {
        entity_id: f.entity_id || undefined,
        entry_date: f.entry_date,
        source_doc_ref: f.source_doc_ref || undefined,
      });
      onSaved();
      onClose();
    } catch (err) {
      const refused = err instanceof ApiError ? booksDayOf(err.fields) : null;
      setBooks(refused);
      if (!refused) setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  const landedIn = [receipt.account_label, several ? receipt.entity_name : null].filter(Boolean).join(" · ");
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Post Receipt")}
      description={tv("{{amount}} settles the client's oldest invoices first. What is left stays in the client's favour.", { amount: money(receipt.amount) })}
    >
      <form className="space-y-4" onSubmit={submit}>
        {landedIn && (
          <dl className="text-sm">
            <dt className="micro">{tr("Receiving Account")}</dt>
            <dd className="break-words font-medium text-foreground">{landedIn}</dd>
          </dl>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {asksCompany && (
            <Field label={tr("Entity")} required>
              <Select
                value={f.entity_id}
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
          )}
          <Field
            label={tr("Entry Date")}
            about={tr("The day the money was received, or the first day of an open month when its own month is closed.")}
            required
          >
            <DateField value={f.entry_date} onChange={pickDay} />
          </Field>
          <Field label={tr("Source Document Ref")} className="sm:col-span-2">
            <Input
              value={f.source_doc_ref}
              onChange={(e) => set("source_doc_ref", e.target.value)}
              placeholder={tr("Bank slip or transfer reference")}
            />
          </Field>
        </div>
        {books && <BooksDayNotice books={books} onUse={pickDay} />}
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || !f.entry_date || !!books || (asksCompany && !f.entity_id)}
          onCancel={onClose}
          saveLabel={tr("Post Receipt")}
        />
      </form>
    </Modal>
  );
}

/**
 * Money received before its invoice was made: what is left of a posted receipt
 * is put on one of the client's unpaid invoices (E2E-98).
 */
function UseOnInvoiceForm({
  receipt,
  clientLabel,
  onClose,
  onSaved,
}: {
  receipt: api.Receipt;
  clientLabel: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const d = useResource(() => api.getReceipt(receipt.receipt_id), [receipt.receipt_id]);
  const open = d.data?.open_invoices ?? [];
  const left = Number(d.data?.left_to_use) || 0;
  const [picked, setPicked] = React.useState("");
  const [typed, setTyped] = React.useState<string | null>(null);
  const invoice = open.find((i) => i.invoice_id === picked) ?? (open.length === 1 ? open[0] : undefined);
  const most = invoice ? Math.min(left, Number(invoice.outstanding)) : 0;
  const amount = typed ?? (most > 0 ? String(most) : "");
  const decimals = useDecimalsOf()("XAF");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!invoice) return;
    setBusy(true);
    setError(null);
    try {
      await api.allocateReceipt(receipt.receipt_id, { invoice_id: invoice.invoice_id, amount: Number(amount) });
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
      title={tr("Use on an Invoice")}
      description={[receipt.doc_number, clientLabel, tv("{{amount}} left on this receipt", { amount: money(d.data ? left : receipt.left_to_use) })].filter(Boolean).join(" · ")}
    >
      {d.loading ? (
        <div className="py-8 text-center micro">{tr("Loading…")}</div>
      ) : d.error ? (
        <ErrorState message={d.error} />
      ) : !open.length ? (
        <Callout tone="info" title={tr("No Unpaid Invoice")}>
          {tr("The money stays in the client's favour. Once their next invoice is posted, you can use it here.")}
        </Callout>
      ) : (
        <form className="space-y-4" onSubmit={submit}>
          <Field label={tr("Invoice")} required>
            <Select
              value={invoice?.invoice_id ?? ""}
              onChange={(e) => {
                setPicked(e.target.value);
                setTyped(null);
              }}
            >
              <option value="">{tr("Choose an invoice…")}</option>
              {open.map((i) => (
                <option key={i.invoice_id} value={i.invoice_id}>
                  {/* The amount before the day: a phone cuts the end of a long choice. */}
                  {[i.doc_number, tv("{{amount}} to pay", { amount: money(i.outstanding) }), dateDmy(i.invoice_date)].filter(Boolean).join(" · ")}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Amount to Use")} required className="sm:max-w-xs">
            <AmountInput className="num text-right" decimals={decimals} value={amount} onChange={setTyped} />
          </Field>
          {error && <ErrorState message={error} />}
          <FormButtons
            busy={busy}
            disabled={busy || !invoice || !(Number(amount) > 0)}
            onCancel={onClose}
            saveLabel={tr("Use This Amount")}
          />
        </form>
      )}
    </Modal>
  );
}

/* ── receipt detail drawer ── */
function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-card/40 px-3.5 py-2.5">
      <div className="micro mb-1">{label}</div>
      {children}
    </div>
  );
}

function ReceiptDrawer({
  receipt,
  clientLabel,
  onClose,
  onUse,
}: {
  receipt: api.Receipt;
  clientLabel: string;
  onClose: () => void;
  onUse: () => void;
}) {
  const can = useCan("MOD-52");
  const d = useResource(
    () => api.getReceipt(receipt.receipt_id),
    [receipt.receipt_id],
  );
  const rec = d.data;
  const left = Number(rec?.left_to_use) || 0;
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={`${tr("Receipt")} · ${money(receipt.amount)}`}
      description={[receipt.doc_number, clientLabel, methodName(receipt.method)].filter(Boolean).join(" · ")}
    >
      {d.loading ? (
        <div className="py-8 text-center micro">{tr("Loading…")}</div>
      ) : d.error ? (
        <ErrorState message={d.error} />
      ) : rec ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Fact label={tr("Amount")}>
              <div className="num text-lg font-medium text-primary-ink">{money(rec.amount)}</div>
            </Fact>
            <Fact label={tr("Received On")}>
              <div className="num text-lg font-medium">{dateFmt(rec.received_on)}</div>
            </Fact>
            <Fact label={tr("Status")}>
              <div className="mt-1">
                <Pill tone={tone(rec.status)}>{invoiceStatus(rec.status)}</Pill>
              </div>
            </Fact>
            {rec.account_label && (
              <Fact label={tr("Receiving Account")}>
                <div className="truncate text-sm font-medium" title={rec.account_label}>{rec.account_label}</div>
                {rec.account_amount && <div className="num micro">{money(rec.account_amount, rec.account_currency)}</div>}
              </Fact>
            )}
            {left > 0 && (
              <Fact label={tr("Left to Use")}>
                <div className="num text-lg font-medium">{money(left)}</div>
              </Fact>
            )}
          </div>
          {rec.status === "REVERSED" ? (
            <Callout tone="warn" title={tr("This Receipt Was Reversed")}>
              {tr("Its money never arrived, so the invoices it paid ask for it again. When it does arrive, record the receipt again.")}
            </Callout>
          ) : (
            <div>
              <div className="micro mb-2">{tr("Invoices Paid")}</div>
              {(rec.allocations || []).length ? (
                <ol className="space-y-1.5">
                  {(rec.allocations || []).map((a, i) => (
                    <li
                      key={a.allocation_id || i}
                      className="flex items-center justify-between rounded-md border border-border px-3 py-1.5"
                    >
                      <span className="num text-sm">{a.doc_number || tr("Invoice")}</span>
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
          )}
          <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
            {left > 0 && can("approve") && (
              <Button size="sm" variant="outline" onClick={onUse}>
                {tr("Use on an Invoice")}
              </Button>
            )}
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
  const [using, setUsing] = React.useState<api.Receipt | null>(null);
  const [view, setView] = React.useState<api.Receipt | null>(null);
  const clientName = nameMap(clients);
  const payer = (r: api.Receipt) => r.client_name || (r.client_id && clientName[r.client_id]) || "";
  const changed = () => {
    reload();
    ageing.reload();
    dunning.reload();
  };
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
      key: "doc_number",
      label: tr("Number"),
      render: (r) => <span className="num font-medium text-foreground">{r.doc_number || tr("Draft")}</span>,
    },
    {
      key: "received_on",
      label: tr("Received On"),
      render: (r) => <span className="num">{dateFmt(r.received_on)}</span>,
    },
    {
      key: "client_id",
      label: tr("Client"),
      render: payer,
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
      key: "left_to_use",
      label: tr("Left to Use"),
      className: "num text-right",
      // Nothing to use before it is posted, then what no invoice took.
      render: (r) => (r.status === "POSTED_LOCKED" ? money(r.left_to_use) : "—"),
    },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => <Pill tone={tone(r.status)}>{invoiceStatus(r.status)}</Pill>,
    },
    {
      key: "_a",
      label: "",
      // POST /receivables/:id/post and /allocations are MOD-52 `approve`.
      render: (r) =>
        Number(r.left_to_use) > 0 && can("approve") ? (
          <RowActions>
            <Button size="sm" variant="outline" onClick={() => setUsing(r)}>
              {tr("Use on an Invoice")}
            </Button>
          </RowActions>
        ) : r.status === "DRAFT" && can("approve") ? (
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
        <ReceiptForm onClose={() => setCreating(false)} onSaved={changed} />
      )}
      {posting && (
        <PostForm receipt={posting} onClose={() => setPosting(null)} onSaved={changed} />
      )}
      {using && (
        <UseOnInvoiceForm receipt={using} clientLabel={payer(using)} onClose={() => setUsing(null)} onSaved={changed} />
      )}
      {view && (
        <ReceiptDrawer
          receipt={view}
          clientLabel={payer(view)}
          onClose={() => setView(null)}
          onUse={() => {
            setUsing(view);
            setView(null);
          }}
        />
      )}
    </section>
  );
}
