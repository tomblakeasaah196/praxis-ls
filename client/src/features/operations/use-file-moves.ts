import * as React from "react";
import { transitionActions } from "@praxis/shared";
import { useConfirm } from "@/components/ui/use-confirm";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useCanMove } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";

type Move = "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
type FileRow = Pick<api.Dossier, "dossier_id" | "ref" | "status" | "milestone_total" | "milestone_done">;

/** The step that comes next for a file in this state. */
export const nextMove = (status?: string | null): "IN_PROGRESS" | "COMPLETED" | null =>
  status === "OPEN" ? "IN_PROGRESS" : status === "IN_PROGRESS" ? "COMPLETED" : null;

/** A completed or cancelled file is final: the server refuses to change it, so
 *  nothing that would is offered. */
export const isClosed = (status?: string | null) => status === "COMPLETED" || status === "CANCELLED";

/**
 * Moving a file along its life, from the list and from the file itself.
 *
 * Starting a file is one click. Completing and cancelling are the end of it, so
 * they are asked about first, and the question says what is still open.
 */
export function useFileMoves(onMoved: () => void) {
  // Each step asks for its own right: the map is the one the route mounts.
  const mayMove = useCanMove("MOD-29", transitionActions.operationsFileTransition);
  const [confirm, dialog] = useConfirm();
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  async function agreed(file: FileRow, to: Move) {
    if (to === "IN_PROGRESS") return true;
    if (to === "CANCELLED")
      return confirm({
        title: tv("Cancel file {{ref}}?", { ref: file.ref }),
        body: tr("A cancelled file cannot be opened again. Its reference is kept and never used again."),
        confirmLabel: tr("Cancel the File"),
        cancelLabel: tr("Keep It"),
        destructive: true,
      });
    const total = file.milestone_total || 0;
    const open = total - (file.milestone_done || 0);
    return confirm({
      title: tv("Complete file {{ref}}?", { ref: file.ref }),
      body: [
        open > 0 && tv("{{open}} of its {{total}} milestones are not done yet.", { open, total }),
        tr("A completed file cannot be opened again."),
      ]
        .filter(Boolean)
        .join(" "),
      confirmLabel: tr("Complete the File"),
      cancelLabel: tr("Not Yet"),
    });
  }

  async function move(file: FileRow, to: Move) {
    setError(null);
    if (!(await agreed(file, to))) return;
    setBusyId(file.dossier_id);
    try {
      await api.transitionDossier(file.dossier_id, to);
      onMoved();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusyId(null);
    }
  }

  // `dialog` is the question itself: the screen that asks renders it.
  return { mayMove, move, busyId, error, dialog };
}
