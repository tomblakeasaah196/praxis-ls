/**
 * What a deposit pays for on its file (BIL-03): the disbursements still to bill
 * first, then our services. Shown while a deposit is asked for and while the
 * money is recorded, in the figures the server works out.
 */
import { InfoHint } from "@/components/ui/info-hint";
import { tr } from "@/lib/i18n";
import type { DepositShare } from "@/lib/deposit-invoice-api";
import { Figure } from "./before-posting";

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
