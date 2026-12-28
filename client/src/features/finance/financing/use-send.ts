/** Send one thing from a loan's window, say it was done, close. Whatever is refused stays in the window. */
import * as React from "react";
import { useToast } from "@/components/ui/toast";
import type { LoanDetail } from "@/lib/financing-api";
import { errMsg } from "@/lib/use-resource";

export type LoanDialogProps = { loan: LoanDetail; onClose: () => void; onDone: () => void };

export function useSend({ onClose, onDone }: Pick<LoanDialogProps, "onClose" | "onDone">) {
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const send = async (run: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await run();
      toast.success(done);
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, send };
}
