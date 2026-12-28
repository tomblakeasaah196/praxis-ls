/**
 * The button beside a pro forma that changes the deposit it asks for (BIL-01).
 * The page says what is asked, and is read again when it changes.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { currentLocale, tr } from "@/lib/i18n";
import { getQuotation } from "@/lib/quotation-api";
import { useCan } from "@/lib/route-access";
import { useResource } from "@/lib/use-resource";
import { ProFormaDialog } from "./pro-forma-dialog";

export default function ProFormaOnDocument({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { data: q, error, reload } = useResource(() => getQuotation(id), [id, currentLocale()]);
  const [open, setOpen] = React.useState(false);
  const can = useCan("MOD-27");

  if (error) return <ErrorState message={error} />;
  if (!q || !can("edit")) return null;
  return (
    <>
      <Button variant="outline" icon={null} onClick={() => setOpen(true)}>
        {tr("Change the Deposit")}
      </Button>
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
