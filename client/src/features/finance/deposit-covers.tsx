/**
 * What a deposit pays for on its file (BIL-03): the disbursements still to bill
 * first, then our services. Shown while a deposit is asked for and while the
 * money is recorded, in the figures the server works out.
 *
 * It is read on the file's accepted quotation. A file that has none (storage,
 * small works) has nothing to read it on once VAT is counted: then the window
 * asks what part of the deposit pays disbursements (INV-44).
 */
import { AmountInput } from "@/components/amount-input";
import { InfoHint } from "@/components/ui/info-hint";
import { Field } from "@/components/ui/modal";
import { tr, tv } from "@/lib/i18n";
import type { DepositShare } from "@/lib/deposit-invoice-api";
import { useBaseCurrency, useDecimalsOf } from "@/lib/use-base-currency";
import { Figure } from "./before-posting";

/** What part of a deposit pays disbursements, on a file with no accepted quotation to read it on. */
export function DisbursementPart({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string }) {
  const base = useBaseCurrency();
  const decimals = useDecimalsOf()(base);
  return (
    <Field
      label={tv("Part for Disbursements ({{currency}})", { currency: base })}
      required
      error={error}
      about={tr("This file has no accepted quotation to read it on. Type what the client pays back at cost, such as customs duties, or 0 when there is none. The rest pays for our services, with their VAT.")}
    >
      <AmountInput className="num text-right" decimals={decimals} value={value} onChange={onChange} placeholder="0" />
    </Field>
  );
}

export function DepositCovers({ share, about }: { share: DepositShare; about: string }) {
  return (
    <div className="rounded-lg border border-border bg-card/40 p-3 text-sm">
      <div className="mb-2 flex items-center gap-1.5">
        <span className="micro uppercase tracking-wide">{tr("What This Deposit Covers")}</span>
        <InfoHint label={tr("What This Deposit Covers")}>{about}</InfoHint>
      </div>
      <div className="grid grid-cols-2 gap-y-1">
        <Figure label={tr("Disbursements")} value={share.disbursement} />
        {share.counted ? (
          <>
            <Figure label={tr("Services (HT)")} value={share.service - share.vat} />
            <Figure label={tr("VAT")} value={share.vat} />
          </>
        ) : (
          <Figure label={tr("Services (TTC)")} value={share.service} />
        )}
        {share.beyond > 0 && <Figure label={tr("Beyond the quotation")} value={share.beyond} />}
      </div>
    </div>
  );
}
