/**
 * One act on a record, from its page: ask first when it moves a stage or money,
 * say what went wrong, and read the record again whatever comes of it, because
 * a refusal is most often somebody else's answer.
 *
 * @example
 * const { act, busy, dialog } = useRecordAct(reload);
 * const start = () => act(() => api.setWorkOrderStatus(id, "IN_PROGRESS"), {
 *   ask: { title: tr("Start this job?"), confirmLabel: tr("Start Work") },
 * });
 * return <WorksheetActions busy={busy} …>{dialog}</WorksheetActions>;
 */
import * as React from "react";
import { useToast } from "@/components/ui/toast";
import { useConfirm, type ConfirmOptions } from "@/components/ui/use-confirm";
import { tr } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";

export type RecordAct = (call: () => Promise<unknown>, how?: { ask?: ConfirmOptions; done?: string }) => Promise<boolean>;

export function useRecordAct(onChanged: () => void): { act: RecordAct; busy: boolean; dialog: React.ReactNode } {
  const toast = useToast();
  const [confirm, dialog] = useConfirm();
  const [busy, setBusy] = React.useState(false);

  const act: RecordAct = async (call, { ask, done } = {}) => {
    if (ask && !(await confirm({ cancelLabel: tr("Go Back"), ...ask }))) return false;
    setBusy(true);
    try {
      await call();
      if (done) toast.success(done);
      return true;
    } catch (e) {
      toast.error(errMsg(e));
      return false;
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  return { act, busy, dialog };
}
