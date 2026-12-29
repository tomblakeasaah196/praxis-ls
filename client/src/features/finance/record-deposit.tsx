/**
 * Record a Deposit Received (BIL-01): a deposit a client paid, recorded on the
 * operations file it is for. An invoice deducts the deposits of its own file, so
 * one that names no file would never be deducted from anything (E2E-79).
 *
 * The money pays a deposit invoice: the one it is opened from, one of the file's
 * that still waits, or one made at that moment for what came. Opened from what a
 * client said they paid in the portal, it starts with what they said and
 * confirms it. Finance alone records money (MOD-50).
 *
 * More than the deposit invoice still asks for is asked about first, with how
 * much is over (INV-36). When the file's invoice is out already, the deposit is
 * taken off it at once, and the message says so (INV-31).
 */
import * as React from "react";
import { AmountInput } from "@/components/amount-input";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { OtherAmount } from "@/components/other-amount";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { SkeletonTable } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { ApiError, tenant } from "@/lib/api-client";
import { DEPOSITS_PATH, getDepositInvoice, isOpen, leftToReceive, type DepositRow, type DepositShare } from "@/lib/deposit-invoice-api";
import * as fin from "@/lib/finance-api";
import { dateFmt, money } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { useDebounced } from "@/lib/use-debounced";
import { useDossierRef } from "@/lib/use-dossier-refs";
import { useExchange } from "@/lib/use-exchange";
import { errMsg, useList, useResource } from "@/lib/use-resource";
import { DepositCovers } from "./deposit-covers";
import { useOptions, optionLabel, withChosen } from "./shared";

const NO_FILE = { id: "", clientId: "", entityId: "" };

/** What a client says they paid, on their portal. */
export type PaidClaim = {
  payment_proof_id: string;
  client_id: string;
  client_name: string | null;
  dossier_id: string | null;
  amount: number;
  currency: string;
  method: "BANK" | "MOBILE_MONEY" | "CASH" | "CHEQUE";
  paid_on: string;
  reference: string | null;
};
const KIND_OF_METHOD: Record<PaidClaim["method"], string> = { BANK: "BANK", CHEQUE: "BANK", MOBILE_MONEY: "MOMO", CASH: "CASH" };

/** What is known before anybody types. */
type Start = {
  file?: { id: string; clientId: string; entityId: string };
  client?: fin.Option | null;
  depositInvoiceId?: string;
  claim?: PaidClaim;
};

type Props = { onClose: () => void; onPaid: () => void };

/** The files that can be chosen: the client's and the company's, once they are. */
const filesOf = (clientId: string, entityId: string) => {
  const of = new URLSearchParams();
  if (clientId) of.set("client_id", clientId);
  if (entityId) of.set("entity_id", entityId);
  const query = of.toString();
  return `/operations${query ? `?${query}` : ""}`;
};

export function RecordDeposit({ open, depositInvoiceId, claim, ...rest }: Props & {
  open: boolean;
  /** The deposit invoice this money is for. */
  depositInvoiceId?: string | null;
  /** What a client says they paid; recording it confirms it. */
  claim?: PaidClaim | null;
}) {
  const can = useCan("MOD-50");
  if (!open || !can("create")) return null;
  if (depositInvoiceId) return <OnDepositInvoice id={depositInvoiceId} {...rest} />;
  if (claim) return <OnClaim claim={claim} {...rest} />;
  return <RecordWindow start={{}} {...rest} />;
}

/** While what it starts from is read. */
function Waiting({ error, onClose }: { error?: string | null; onClose: () => void }) {
  return (
    <Modal open onClose={onClose} title={tr("Record a Deposit Received")} size="lg">
      {error ? <ErrorState message={error} /> : <SkeletonTable rows={4} cols={2} />}
    </Modal>
  );
}

function OnDepositInvoice({ id, ...rest }: Props & { id: string }) {
  const { data: it, error } = useResource(() => getDepositInvoice(id), [id], { fresh: true });
  if (!it) return <Waiting error={error} onClose={rest.onClose} />;
  return (
    <RecordWindow
      start={{
        file: { id: it.dossier_id, clientId: it.client_id, entityId: it.entity_id },
        client: { id: it.client_id, label: it.client_name || "" },
        depositInvoiceId: it.deposit_invoice_id,
      }}
      {...rest}
    />
  );
}

/** A claim names its client, and its file when the client chose one. */
function OnClaim({ claim, ...rest }: Props & { claim: PaidClaim }) {
  const { file, loading } = useDossierRef(claim.dossier_id);
  if (loading) return <Waiting onClose={rest.onClose} />;
  return (
    <RecordWindow
      start={{
        claim,
        client: { id: claim.client_id, label: claim.client_name || "" },
        file: file ? { id: file.dossier_id, clientId: claim.client_id, entityId: String(file.entity_id || "") } : undefined,
      }}
      {...rest}
    />
  );
}

/**
 * What the deposit pays for, said before it is recorded: nothing for a company
 * that does not count VAT on its deposits. The server works it out, as it will
 * when it books it.
 */
function BookedAs({ entityId, clientId, dossierId, amount, on }: {
  entityId: string;
  clientId: string;
  dossierId: string;
  /** In francs. */
  amount: number;
  on: string;
}) {
  const ask = new URLSearchParams({ entity_id: entityId, client_id: clientId, dossier_id: dossierId, amount: String(amount), entry_date: on });
  const wanted = entityId && clientId && dossierId && amount > 0 && on ? `/proformas/deposit-cover?${ask}` : "";
  const path = useDebounced(wanted, 300);
  const { data, error } = useResource<DepositShare | { counted: false } | null>(() => (path ? tenant<DepositShare>(path) : Promise.resolve(null)), [path]);
  if (!wanted || path !== wanted) return null;
  if (error) return <Callout tone="warn">{error}</Callout>;
  if (!data?.counted) return null;
  return (
    <DepositCovers
      share={data}
      about={tr("The disbursements still to bill on the file first, without VAT, then our services with their VAT. That VAT is booked the day the money arrives and taken off the final invoice.")}
    />
  );
}

function RecordWindow({ start, onClose, onPaid }: Props & { start: Start }) {
  const { claim } = start;
  const { opts: entities } = useOptions(fin.loadEntities, true);
  const { opts: clients } = useOptions(fin.loadClients, true);
  const { rows: treasury } = useList<fin.TreasuryAccount>("/treasury-accounts");

  const [entityId, setEntityId] = React.useState(start.file?.entityId || "");
  const [clientId, setClientId] = React.useState(start.client?.id || "");
  /** The chosen file's client, named even when the list does not reach it. */
  const [fileClient, setFileClient] = React.useState<fin.Option | null>(start.client || null);
  /** The file, with whose it is: choosing another client or company lets go of it. */
  const [file, setFile] = React.useState(start.file || NO_FILE);
  /** What was typed; until then the amount is what the client says, or what is left on the deposit invoice. */
  const [typedAmount, setAmount] = React.useState<string | null>(null);
  /** In francs, when the account is kept in another currency and the day's rate is not the one agreed. */
  const [counted, setCounted] = React.useState("");
  const [treasuryId, setTreasuryId] = React.useState("");
  /** Null until somebody chooses: then the oldest one of the file that still waits. Empty: a new one is made. */
  const [pickedInvoice, setPickedInvoice] = React.useState<string | null>(start.depositInvoiceId || null);
  /** Another company has other accounts, and what was agreed for one is not agreed for another's currency. */
  const chooseEntity = (id: string) => {
    if (id !== entityId) setCounted("");
    setEntityId(id);
  };
  const letGoOfFile = () => {
    setFile(NO_FILE);
    setPickedInvoice(null);
  };
  const [entryDate, setEntryDate] = React.useState(claim ? claim.paid_on.slice(0, 10) : fin.today());
  const [sourceRef, setSourceRef] = React.useState(claim?.reference || "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const toast = useToast();
  const [confirm, overDialog] = useConfirm();

  const { rows: asked } = useList<DepositRow>(file.id ? `${DEPOSITS_PATH}?dossier_id=${file.id}` : null);
  // Listed newest first: the one asked for first is the one paid first.
  const waiting = (asked || []).filter((r) => r.kind === "DEPOSIT_INVOICE" && isOpen(r)).reverse();
  const invoiceId = pickedInvoice ?? waiting[0]?.id ?? "";
  const invoice = waiting.find((r) => r.id === invoiceId);

  // The company's own accounts: its main one until another is chosen, and
  // never one that belongs to another company. A claim starts on an account of
  // the kind and the currency the client says they paid in.
  const accounts = (treasury || []).filter((a) => a.is_active !== false && a.entity_id === entityId);
  const paidInto = claim
    ? accounts.filter((a) => a.kind === KIND_OF_METHOD[claim.method] && (a.currency || "XAF") === claim.currency).sort((a, b) => Number(!!b.is_primary) - Number(!!a.is_primary))[0]
    : undefined;
  const decimalsOf = useDecimalsOf();
  const treasuryAccount = accounts.find((a) => a.treasury_account_id === treasuryId) ?? paidInto ?? accounts.find((a) => a.is_primary);
  const accountCurrency = treasuryAccount?.currency || "XAF";

  // Said for them until they type, and only in the currency it is said in.
  const known = claim ? (claim.currency === accountCurrency ? claim.amount : null) : invoice && accountCurrency === "XAF" ? leftToReceive(invoice) : null;
  const amount = typedAmount ?? (known ? String(known) : "");
  const amt = amount.trim() === "" ? 0 : Number(amount);
  // The amount typed is what the account shows; a deposit is deducted in francs (E2E-95).
  const exchange = useExchange({ account: treasuryAccount, accountAmount: amt, on: entryDate });
  const canSubmit = !!entityId && !!clientId && !!file.id && amt > 0 && !!treasuryAccount && !!entryDate && !!sourceRef && !busy;

  async function submit(acceptOver = false) {
    setBusy(true);
    setError(null);
    try {
      const { used } = await fin.payAdvance({
        entity_id: entityId,
        client_id: clientId,
        dossier_id: file.id,
        ...(invoiceId ? { deposit_invoice_id: invoiceId } : {}),
        ...(claim ? { payment_proof_id: claim.payment_proof_id } : {}),
        ...(exchange.crosses ? { account_amount: amt, amount: counted ? Number(counted) : undefined } : { amount: amt }),
        treasury_coa: treasuryAccount?.coa_code,
        entry_date: entryDate,
        source_doc_ref: sourceRef,
        ...(acceptOver ? { accept_over: true } : {}),
      });
      for (const u of used || []) toast.success(tv("{{amount}} of it was taken off invoice {{number}}.", { amount: money(u.amount), number: u.doc_number }));
      onPaid();
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === "DEPOSIT_ABOVE_ASKED" && !acceptOver) {
        const { doc_number: number, left, amount: came, over } = e.details as fin.DepositOver;
        const sure = await confirm({
          title: tv("Record {{amount}} more than it asks for?", { amount: money(over) }),
          body: tv("Deposit invoice {{number}} still asks for {{left}}, and you are recording {{came}}. Check the bank slip first. If the client did pay that much, the file's invoices take off all of it.", { number, left: money(left), came: money(came) }),
          confirmLabel: tr("Record It All"),
          cancelLabel: tr("Change the Amount"),
        });
        if (sure) return submit(true);
        setBusy(false);
        return;
      }
      setError(errMsg(e));
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Record a Deposit Received")}
      description={tr("The money stays on the client's own account until an invoice deducts it. It is not income yet.")}
      size="lg"
    >
      <div className="space-y-4">
        {claim && (
          <Callout tone="info" title={tr("What the client says they paid")}>
            {[money(claim.amount, claim.currency), dateFmt(claim.paid_on), claim.reference].filter(Boolean).join(" · ")}
          </Callout>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Entity")} required>
            <Select
              value={entityId}
              onChange={(e) => {
                chooseEntity(e.target.value);
                if (file.entityId && file.entityId !== e.target.value) letGoOfFile();
              }}
            >
              <option value="">{tr("Select entity…")}</option>
              {entities.map((o) => (
                <option key={o.id} value={o.id}>
                  {optionLabel(o)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Client")} required>
            <Select
              value={clientId}
              onChange={(e) => {
                setClientId(e.target.value);
                if (file.clientId !== e.target.value) letGoOfFile();
              }}
            >
              <option value="">{tr("Select client…")}</option>
              {withChosen(clients, fileClient).map((o) => (
                <option key={o.id} value={o.id}>
                  {optionLabel(o)}
                </option>
              ))}
            </Select>
          </Field>
          <OperationsFilePicker
            required
            about={tr("An invoice deducts the deposits recorded on its own file.")}
            hint={clientId && !file.id ? tr("Choose the client's file. If there is none yet, open it first.") : undefined}
            path={filesOf(clientId, entityId)}
            value={file.id || null}
            onSelect={(picked, row) => {
              const its = { id: picked.dossier_id, clientId: String(row.client_id || ""), entityId: String(row.entity_id || "") };
              setFile(its);
              setPickedInvoice(null);
              if (its.entityId) chooseEntity(its.entityId);
              if (its.clientId) {
                setFileClient({ id: its.clientId, label: String(picked.client_name || "") });
                setClientId(its.clientId);
              }
            }}
            onClear={letGoOfFile}
          />
          <Field
            label={tr("Deposit Invoice")}
            about={tr("The deposit invoice this money pays. When there is none, one is made for what came, and the final invoice quotes its number.")}
            hint={invoice && invoice.received > 0 ? tv("{{amount}} is left to receive on it.", { amount: money(leftToReceive(invoice)) }) : undefined}
          >
            <Select value={invoiceId} onChange={(e) => setPickedInvoice(e.target.value)} disabled={!file.id}>
              <option value="">{tr("A new one, made now")}</option>
              {waiting.map((r) => (
                <option key={r.id} value={r.id}>
                  {[r.doc_number, money(r.amount)].filter(Boolean).join(" · ")}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={exchange.crosses ? tv("Amount ({{currency}})", { currency: exchange.accountCurrency }) : tr("Amount")}
            required
          >
            <AmountInput
              className="num text-right"
              decimals={decimalsOf(exchange.accountCurrency)}
              value={amount}
              onChange={(v) => {
                setAmount(v);
                setCounted("");
              }}
              placeholder="0"
            />
          </Field>
          {exchange.crosses && (
            <OtherAmount
              side="document"
              exchange={exchange}
              label={tv("Counted for the Client ({{currency}})", { currency: exchange.currency })}
              about={tr("What an invoice will deduct. Worked out at the day's rate: type another amount if you agreed one with the client.")}
              value={counted}
              onChange={setCounted}
            />
          )}
          <Field
            label={tr("Treasury Account")}
            about={tr("The bank, cash or mobile money account that received the money.")}
            required
          >
            <Select
              value={treasuryAccount?.treasury_account_id ?? ""}
              onChange={(e) => {
                setTreasuryId(e.target.value);
                setCounted("");
              }}
            >
              <option value="">{tr("Select account…")}</option>
              {accounts.map((a) => (
                <option key={a.treasury_account_id} value={a.treasury_account_id}>
                  {[a.label, a.coa_code, a.currency === "XAF" ? null : a.currency].filter(Boolean).join(" · ")}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Entry Date")} required>
            <DateField
              value={entryDate}
              onChange={setEntryDate}
            />
          </Field>
          <Field label={tr("Source Document Ref")} required>
            <Input
              value={sourceRef}
              onChange={(e) => setSourceRef(e.target.value)}
              placeholder={tr("Bank slip or transfer reference")}
            />
          </Field>
        </div>

        <BookedAs
          entityId={entityId}
          clientId={clientId}
          dossierId={file.id}
          amount={exchange.crosses ? Number(counted) || exchange.data?.amount || 0 : amt}
          on={entryDate}
        />

        {error && <ErrorState message={error} />}
        {overDialog}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void submit()} loading={busy} disabled={!canSubmit}>
            {tr("Record a Deposit Received")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
