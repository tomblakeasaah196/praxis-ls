/**
 * The buttons beside a pro forma (BIL-01): the deposit invoice made on it, and
 * the deposit it asks for. The page says what is asked, and is read again when
 * it changes.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { currentLocale, tr } from "@/lib/i18n";
import { getQuotation } from "@/lib/quotation-api";
import { useCan } from "@/lib/route-access";
import { useResource } from "@/lib/use-resource";
import { DepositInvoiceDialog } from "@/features/finance/deposit-invoice-dialog";
import { startFrom } from "@/lib/deposit-invoice-api";
import { useDepositRights } from "@/features/finance/deposit-views";
import { ProFormaDialog } from "./pro-forma-dialog";

export default function ProFormaOnDocument({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { data: q, error, reload } = useResource(() => getQuotation(id), [id, currentLocale()]);
  const [open, setOpen] = React.useState(false);
  const [asking, setAsking] = React.useState(false);
  const can = useCan("MOD-27");
  const deposits = useDepositRights();

  if (error) return <ErrorState message={error} />;
  if (!q) return null;
  return (
    <>
      {q.dossier_id && deposits.ask && (
        <Button icon={null} onClick={() => setAsking(true)}>
          {tr("Ask for a Deposit")}
        </Button>
      )}
      {can("edit") && (
        <Button variant="outline" icon={null} onClick={() => setOpen(true)}>
          {tr("Change the Deposit")}
        </Button>
      )}
      <DepositInvoiceDialog open={asking} start={startFrom(q)} onClose={() => setAsking(false)} />
      <ProFormaDialog
        open={open}
        onClose={() => setOpen(false)}
        q={q}
        onSaved={() => {
          setOpen(false);
          reload();
          onChanged();
        }}
      />
    </>
  );
}
