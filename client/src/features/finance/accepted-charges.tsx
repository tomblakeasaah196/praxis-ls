/**
 * What the client accepted, put on the invoice when its file is chosen (INV-63).
 *
 * The filled invoice existed only behind the quotation's own menu, which takes
 * the right to edit quotations: whoever keeps the invoices opened an empty form
 * and typed every line again. The lines come as they were accepted, less what
 * the file's other invoices bill. Nothing somebody typed is ever replaced: they
 * are asked, and the accepted lines go under theirs.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import * as fin from "@/lib/finance-api";
import { num } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { useResource } from "@/lib/use-resource";
import { lineRead, type InvoiceLine } from "./invoice-lines";
import { blankInvLine } from "./shared";

/** Nothing chosen and nothing typed: a line the form opened with. */
const isBlank = (l: InvoiceLine) => !l.dictionary_item_id && !l.label.trim() && !Number(l.amount);

export function AcceptedCharges({ dossierId, invoiceId = null, lines, setLines }: {
  dossierId: string;
  /** The draft being edited: it is offered the lines only while it has none. */
  invoiceId?: string | null;
  lines: InvoiceLine[];
  setLines: React.Dispatch<React.SetStateAction<InvoiceLine[]>>;
}) {
  const can = useCan("MOD-51");
  const decimals = useDecimalsOf()("XAF");
  const { data } = useResource(
    async () => (dossierId ? { dossierId, ...(await fin.linesToBill(dossierId, invoiceId)) } : null),
    [dossierId, invoiceId],
    { fresh: true },
  );
  const offer = data && data.dossierId === dossierId ? data : null;
  /** The lines as they were put here, for as long as nobody changes them. */
  const [placed, setPlaced] = React.useState<InvoiceLine[] | null>(null);
  const untouched = lines.every(isBlank) || lines === placed;

  const place = React.useCallback((over: InvoiceLine[], from: fin.ToBill | null) => {
    const next = [...over, ...(from?.lines ?? []).map((l) => lineRead(l, decimals))];
    const shown = next.length ? next : [blankInvLine()];
    setPlaced(from?.lines.length ? shown : null);
    setLines(shown);
  }, [decimals, setLines]);

  // Another file brings its own lines, and none takes away the ones the last file brought.
  // Before the window is drawn, or the offer below shows for an instant on a form that fills itself.
  const read = React.useRef<unknown>(null);
  React.useLayoutEffect(() => {
    const now = offer ?? (dossierId ? read.current : null);
    if (now === read.current) return;
    read.current = now;
    if (untouched) place([], offer);
  }, [offer, dossierId, untouched, place]);

  if (!offer) return null;
  const number = offer.quotation?.doc_number || tr("the quotation");
  if (!offer.quotation) {
    return lines.every(isBlank) ? <p className="text-sm text-muted-foreground">{tr("The client has accepted no quotation on this file. Pick the charges below.")}</p> : null;
  }
  if (!offer.lines.length) {
    return offer.left_out ? <p className="text-sm text-warn">{tv("Everything the client accepted on {{number}} is billed already.", { number })}</p> : null;
  }
  const leftOut = offer.left_out ? <> {tv("Billed already and left out: {{n}}.", { n: num(offer.left_out) })}</> : null;
  if (placed && lines === placed) {
    return <p className="text-sm text-muted-foreground">{tv("Filled with what the client accepted on {{number}}.", { number })}{leftOut}</p>;
  }
  // A draft that has lines is as somebody left it, and so are lines filled here and changed since.
  if (invoiceId || placed || !can("create")) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
      <span>{tv("The client accepted quotation {{number}} on this file.", { number })}{leftOut}</span>
      <Button type="button" size="sm" variant="outline" onClick={() => place(lines.filter((l) => !isBlank(l)), offer)}>
        {tr("Add the Accepted Charges")}
      </Button>
    </div>
  );
}
