/**
 * The supporting bills of one invoice, as its page holds them (BIL-05). Every
 * change is saved as it is made and answers with all of them, so what is on
 * screen is always what the server would send.
 */
import * as React from "react";
import { useToast } from "@/components/ui/toast";
import { getInvoicePackage, type InvoicePackage } from "@/lib/invoice-package-api";
import { errMsg, useResource } from "@/lib/use-resource";

export function useInvoicePack(id: string) {
  const toast = useToast();
  const { data, error, reload } = useResource(() => getInvoicePackage(id), [id], { fresh: true });
  const [pack, setPack] = React.useState<InvoicePackage | null>(null);
  React.useEffect(() => setPack(data ?? null), [data]);

  /** One change after another: an answer that arrives late never undoes the one after it. */
  const queue = React.useRef(Promise.resolve());
  const change = React.useCallback(
    (work: () => Promise<InvoicePackage>) => {
      queue.current = queue.current.then(async () => {
        try {
          setPack(await work());
        } catch (e) {
          toast.error(errMsg(e));
          reload();
        }
      });
      return queue.current;
    },
    [reload, toast],
  );
  /** Once what was typed is saved: before anything reads the bills on the server. */
  const settled = React.useCallback(() => queue.current, []);
  return { pack, error, reload, setPack, change, settled };
}
export type InvoicePack = ReturnType<typeof useInvoicePack>;
