/**
 * What is done on a pro forma (BIL-01, APP-51): ask for its deposit, which makes
 * the deposit invoice, and change what it asks for. Asking comes before Send
 * until the first deposit is asked for; after it, a second is behind the dots.
 */
import * as React from "react";
import type { PaperStepsOf } from "@/components/paper-steps";
import { PaperStepsUnread } from "@/components/paper-steps-unread";
import { DepositInvoiceDialog } from "@/features/finance/deposit-invoice-dialog";
import { useDepositRights } from "@/features/finance/deposit-views";
import { DEPOSITS_PATH, startFrom, type DepositRow } from "@/lib/deposit-invoice-api";
import { currentLocale, tr } from "@/lib/i18n";
import { getQuotation } from "@/lib/quotation-api";
import { useCan } from "@/lib/route-access";
import { useList, useResource } from "@/lib/use-resource";
import { ProFormaDialog } from "./pro-forma-dialog";

const ProFormaSteps: PaperStepsOf = ({ id, version, onChanged, children }) => {
  const { data: q, error } = useResource(() => getQuotation(id), [id, currentLocale(), version]);
  const asked = useList<DepositRow>(`${DEPOSITS_PATH}?quotation_id=${id}`);
  const can = useCan("MOD-27");
  const rights = useDepositRights();
  const [open, setOpen] = React.useState<"ask" | "change" | null>(null);
  const close = () => setOpen(null);
  const again = () => {
    asked.reload();
    onChanged();
  };
  // Which button leads depends on both: neither is guessed while they are read.
  if (!q || asked.rows === null) {
    const unread = (q ? null : error) ?? asked.error;
    return unread ? <PaperStepsUnread error={unread} onAgain={again}>{children}</PaperStepsUnread> : children(null);
  }

  const already = asked.rows.some((r) => r.status !== "CANCELLED");
  const ask = q.dossier_id && rights.ask ? { label: tr("Ask for a Deposit"), onSelect: () => setOpen("ask") } : null;
  return children({
    next: already ? null : ask,
    beforeSending: true,
    more: [already && ask, can("edit") && { label: tr("Change the Deposit"), onSelect: () => setOpen("change") }],
    windows: (
      <>
        <DepositInvoiceDialog open={open === "ask"} start={startFrom(q)} onClose={close} />
        <ProFormaDialog
          open={open === "change"}
          onClose={close}
          q={q}
          onSaved={() => {
            close();
            onChanged();
          }}
        />
      </>
    ),
  });
};
export default ProFormaSteps;
