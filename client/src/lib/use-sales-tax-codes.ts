import * as React from "react";
import { listSalesTaxCodes, type TaxCode } from "@/lib/masterdata-api";

/** The sales tax codes, once per page. A partial list says so (class E); `ready` once they have come, or could not. */
export function useSalesTaxCodes(enabled = true) {
  const [codes, setCodes] = React.useState<TaxCode[]>([]);
  const [degraded, setDegraded] = React.useState(false);
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    if (!enabled) return;
    let live = true;
    listSalesTaxCodes()
      .then((r) => {
        if (!live) return;
        setCodes(r.codes);
        setDegraded(r.degraded);
      })
      .catch(() => {
        // Degraded read (class E): the note under the lines says the picker is partial.
        if (!live) return;
        setCodes([]);
        setDegraded(true);
      })
      .finally(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, [enabled]);
  return { codes, degraded, ready };
}
