/**
 * Closing a window with something typed in it asks first.
 *
 * Escape and a press outside close a dialog, and both are easy to do by
 * accident: a new operations file is three steps long. Nothing is asked when
 * nothing was typed. (Leaving a SCREEN is `useLeaveGuard`.)
 *
 * @example
 *   const [close, closeDialog] = useCloseGuard(dirty, onClose);
 *   return <><Dialog open onClose={close}>…</Dialog>{closeDialog}</>;
 */
import * as React from "react";
import { useConfirm, type ConfirmOptions } from "@/components/ui/use-confirm";
import { tr } from "@/lib/i18n";

export function useCloseGuard(
  dirty: boolean,
  onClose: () => void,
  words?: Partial<ConfirmOptions>,
): [() => void, React.ReactNode] {
  const [confirm, dialog] = useConfirm();
  const close = () => {
    if (!dirty) {
      onClose();
      return;
    }
    void confirm({
      title: tr("Close without saving?"),
      body: tr("What you have entered in this window is not saved yet."),
      confirmLabel: tr("Close Without Saving"),
      cancelLabel: tr("Keep Editing"),
      destructive: true,
      ...words,
    }).then((ok) => {
      if (ok) onClose();
    });
  };
  return [close, dialog];
}
