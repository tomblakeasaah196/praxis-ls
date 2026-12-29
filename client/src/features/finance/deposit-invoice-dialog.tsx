/**
 * Ask for a Deposit (BIL-01): the window that makes a deposit invoice before the
 * money, for Finance and for Sales. One window, opened from Billing, from an
 * accepted quotation and from the operations file (owner, 28/12/2026).
 *
 * It says what the amount will pay for while it is typed, and which deposits the
 * file already has, so nobody asks the client twice. It books nothing and sends
 * nothing: it opens the paper, which is where it is read and sent.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { depositInvoice } from "@shared";
import { AmountInput } from "@/components/amount-input";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DateField } from "@/components/ui/date-field";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import {
  DEPOSITS_PATH,
  depositInvoiceHref,
  isOpen,
  issueDepositInvoice,
  type DepositRow,
  type DepositShare,
  type DepositStart,
} from "@/lib/deposit-invoice-api";
import { loadEntities, today } from "@/lib/finance-api";
import { money } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { statusWords } from "@/lib/status-words";
import { useBaseCurrency, useDecimalsOf } from "@/lib/use-base-currency";
import { useDossierRef } from "@/lib/use-dossier-refs";
import { errMsg, useList, useRefresh } from "@/lib/use-resource";
import { DepositCovers, DisbursementPart } from "./deposit-covers";
import { optionLabel, useOptions } from "./shared";
import { useDepositShare } from "./use-deposit-share";

export function DepositInvoiceDialog({ open, start = {}, onClose }: { open: boolean; start?: DepositStart; onClose: () => void }) {
  return open ? <AskWindow start={start} onClose={onClose} /> : null;
}

/** What the amount will pay for, by the server's own reading of the file. */
function Covers({ share: data, error }: { share: DepositShare | null; error: string | null }) {
  if (error) return <Callout tone="warn">{error}</Callout>;
  if (!data) return null;
  return (
    <DepositCovers
      share={data}
      about={
        data.counted
          ? tr("The disbursements still to bill on the file first, without VAT, then our services with their VAT. That VAT is declared when the money arrives, not before.")
          : tr("The disbursements still to bill on the file first, without VAT, then our services. The VAT is on the final invoice.")
      }
    />
  );
}

/** The deposits the file already has: one not paid yet is what a second would repeat. */
function AlreadyAsked({ rows }: { rows: DepositRow[] }) {
  if (!rows.length) return null;
  const waiting = rows.some(isOpen);
  return (
    <Callout tone={waiting ? "warn" : "info"} title={waiting ? tr("This file has a deposit that is not paid yet") : tr("Deposits already paid on this file")}>
      <ul className="space-y-0.5">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="num">{r.doc_number || tr("Deposit")}</span>
            <span>
              <span className="num">{money(r.amount)}</span> · {statusWords(r.status)}
            </span>
          </li>
        ))}
      </ul>
    </Callout>
  );
}

function AskWindow({ start, onClose }: { start: DepositStart; onClose: () => void }) {
  const navigate = useNavigate();
  const refresh = useRefresh();
  const base = useBaseCurrency();
  const decimals = useDecimalsOf()(base);
  const inBase = start.asked && start.asked.currency === base ? start.asked.amount : null;

  const [dossierId, setDossierId] = React.useState(start.dossierId || "");
  const [amount, setAmount] = React.useState(inBase ? String(inBase) : "");
  const [issuedOn, setIssuedOn] = React.useState(today());
  const [company, setCompany] = React.useState("");
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // A file nearly always names its company. One that does not is asked for it.
  const { file } = useDossierRef(dossierId || null);
  const nameless = !!file && !file.entity_id;
  const { opts: entities } = useOptions(loadEntities, nameless);
  const entityId = String(file?.entity_id || company || (entities.length === 1 ? entities[0].id : ""));
  const { rows } = useList<DepositRow>(dossierId ? `${DEPOSITS_PATH}?dossier_id=${dossierId}` : null);
  const already = (rows || []).filter((r) => r.status !== "CANCELLED");

  const typed = amount.trim() === "" ? 0 : Number(amount);
  const quotationId = start.quotationId && dossierId === start.dossierId ? start.quotationId : null;
  const cover = useDepositShare(
    `${DEPOSITS_PATH}/covers`,
    dossierId ? { dossier_id: dossierId, ...(quotationId ? { quotation_id: quotationId } : {}), ...(nameless && entityId ? { entity_id: entityId } : {}) } : null,
    { amount: typed },
  );
  /** What is missing, once somebody has tried: the rules are the API's own (`@shared`). */
  const body = {
    dossier_id: dossierId,
    quotation_id: quotationId,
    entity_id: nameless ? entityId || null : null,
    amount: typed,
    ...(cover.part === null ? {} : { disbursement_part: cover.part }),
    issued_on: issuedOn,
  };
  const checked = depositInvoice.issue.safeParse({ ...body, amount: typed || undefined });
  const wrong = tried && !checked.success ? checked.error.flatten().fieldErrors : {};
  const says = (field: string) => {
    const why = (wrong as Record<string, string[] | undefined>)[field]?.[0];
    return why ? tr(why) : undefined;
  };
  const companyMissing = nameless && !entityId;
  const partMissing = cover.asksPart && cover.part === null;

  async function save() {
    setTried(true);
    if (!checked.success || companyMissing || partMissing) return;
    setBusy(true);
    setError(null);
    try {
      const made = await issueDepositInvoice(body);
      refresh();
      onClose();
      navigate(depositInvoiceHref(made.deposit_invoice_id));
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Ask for a Deposit")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void save()} loading={busy}>
            {tr("Make the Deposit Invoice")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <OperationsFilePicker
          required
          about={tr("The deposit invoice is made out to the file's own client. Its final invoice takes the deposit off.")}
          value={dossierId || null}
          onSelect={(picked) => {
            setDossierId(picked.dossier_id);
            setCompany("");
            setError(null);
          }}
          onClear={() => setDossierId("")}
          error={says("dossier_id")}
        />
        {nameless && (
          <Field label={tr("Entity")} required error={tried && companyMissing ? tr("Choose the company.") : undefined} about={tr("This file names no company. Choose the one that asks for the deposit.")}>
            <Select value={entityId} onChange={(e) => setCompany(e.target.value)}>
              <option value="">{tr("Select entity…")}</option>
              {entities.map((o) => (
                <option key={o.id} value={o.id}>
                  {optionLabel(o)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={tv("Amount ({{currency}})", { currency: base })}
            required
            error={says("amount")}
            hint={start.asked ? tv("The pro forma asks for {{amount}}.", { amount: money(start.asked.amount, start.asked.currency) }) : undefined}
          >
            <AmountInput className="num text-right" decimals={decimals} value={amount} onChange={setAmount} placeholder="0" />
          </Field>
          <Field label={tr("Date")} required error={says("issued_on")} about={tr("The date printed on the deposit invoice.")}>
            <DateField value={issuedOn} onChange={setIssuedOn} />
          </Field>
        </div>
        {cover.asksPart && (
          <DisbursementPart
            value={cover.typedPart}
            onChange={cover.setPart}
            error={tried && partMissing ? tr("Say how much of it pays disbursements, or 0.") : says("disbursement_part")}
          />
        )}
        <Covers share={cover.share} error={cover.error} />
        <AlreadyAsked rows={already} />
        {error ? <ErrorState message={error} /> : null}
      </div>
    </Dialog>
  );
}
