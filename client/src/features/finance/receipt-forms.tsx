/**
 * What is typed about a receipt: a new one, its posting, and the invoice its
 * money is put on (MOD-52). The page of a receipt opens the last two
 * (`receipt-actions.tsx`), its list the first.
 */
import * as React from "react";
import { AmountInput } from "@/components/amount-input";
import { BooksDayNotice } from "@/components/books-day";
import { OtherAmount } from "@/components/other-amount";
import { ClientSelect } from "@/components/record-select";
import { Callout } from "@/components/ui/callout";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { Input } from "@/components/ui/input";
import { Field, Modal, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api-client";
import { booksDayOf, type BooksDay } from "@/lib/books-day";
import * as api from "@/lib/finance-api";
import { dateDmy, money, todayISO } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { fileToDataUrl } from "@/lib/image-compress";
import type { Entity } from "@/lib/masterdata-api";
import type { Picked } from "@/lib/picked";
import { ALL_ACCOUNTS } from "@/lib/treasury-api";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { useExchange } from "@/lib/use-exchange";
import { errMsg, useList } from "@/lib/use-resource";
import { useUpload } from "@/lib/use-upload";
import { methodName, RECEIPT_METHODS } from "./receipt-words";

const KIND_FOR_METHOD: Record<string, string> = {
  BANK: "BANK",
  CHEQUE: "BANK",
  MOBILE_MONEY: "MOMO",
  CASH: "CASH",
};
/** What a client paid. It opens on its own page once it is saved, where it is posted. */
export function ReceiptForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: (receipt: api.Receipt) => void;
}) {
  const { rows: treasury } = useList<api.TreasuryAccount>(ALL_ACCOUNTS);
  const [client, setClient] = React.useState<Picked>(null);
  /** What they still owe, typed in for whoever records the money (CST-24). */
  const [owed, setOwed] = React.useState(0);
  const [f, setF] = React.useState({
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
  const toast = useToast();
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
  const clientId = client?.id;
  React.useEffect(() => {
    let live = true;
    setOwed(0);
    if (!clientId) return undefined;
    api.getClientOwes(clientId).then(
      (left) => live && setOwed(left),
      // @silent:optional the amount is typed by hand, as before
      () => {},
    );
    return () => {
      live = false;
    };
  }, [clientId]);
  // Francs only: what reaches an account in another currency is what the bank says.
  const proposed = owed > 0 && !exchange.crosses ? String(owed) : "";
  const typed = React.useRef(false);
  React.useEffect(() => {
    if (!typed.current) setF((s) => (s.amount === proposed ? s : { ...s, amount: proposed, settles: "" }));
  }, [proposed]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!client) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.createReceipt({
        client_id: client.id,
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
          toast.error(tr("The receipt was saved, but its slip did not upload. Attach it again from the receipt."));
        }
      }
      onClose();
      onSaved(created);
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
            <ClientSelect value={client} onChange={setClient} />
          </Field>
          <Field label={trc("Method", "payment")} required>
            <Select
              value={f.method}
              onChange={(e) => setF((s) => ({ ...s, method: e.target.value, treasury_account_id: "", settles: "" }))}
            >
              {RECEIPT_METHODS.map((m) => (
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
            about={owed > 0 ? tv("They still owe {{amount}} on their invoices. Type what was really received.", { amount: money(owed) }) : undefined}
          >
            <AmountInput
              className="num text-right"
              decimals={decimalsOf(exchange.accountCurrency)}
              value={f.amount}
              onChange={(v) => {
                typed.current = true;
                setF((s) => ({ ...s, amount: v, settles: "" }));
              }}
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
            !client ||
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

/** The bank slip of a receipt recorded without it, or whose slip did not upload. */
export function AttachSlipDialog({ receiptId, onClose }: { receiptId: string; onClose: () => void }) {
  const toast = useToast();
  const slip = useUpload({
    profile: "document",
    send: async (file, ctx) => api.uploadReceiptSlip(receiptId, await fileToDataUrl(file), ctx.onProgress),
    onAllComplete: () => {
      toast.success(tr("Slip attached."));
      onClose();
    },
  });
  return (
    <Modal open onClose={onClose} title={tr("Attach the Bank Slip")} description={tr("The bank slip, the transfer confirmation or a picture of the cheque.")}>
      <FilePicker accept="image/*,application/pdf" hint={tr("Image or PDF")} onPick={(files) => void slip.pick(files)} />
      <UploadList className="mt-2" items={slip.items} onRemove={slip.remove} onRetry={slip.retry} />
    </Modal>
  );
}

/** Into the books: it settles the client's oldest invoices first, and says so before it is pressed. */
export function PostReceiptForm({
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
export function UseOnInvoiceForm({
  receipt,
  onClose,
  onSaved,
}: {
  receipt: api.ReceiptDetail;
  onClose: () => void;
  onSaved: () => void;
}) {
  const open = receipt.open_invoices ?? [];
  const left = Number(receipt.left_to_use) || 0;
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
      description={[receipt.doc_number, receipt.client_name, tv("{{amount}} left on this receipt", { amount: money(left) })].filter(Boolean).join(" · ")}
    >
      {!open.length ? (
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
