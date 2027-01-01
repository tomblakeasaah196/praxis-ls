import * as React from "react";
import { transitionActions } from "@praxis/shared";
import { useConfirm } from "@/components/ui/use-confirm";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useCanMove } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";
import { CloseFileDialog } from "./close-file-dialog";

type Move = "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
type FileRow = Pick<api.Dossier, "dossier_id" | "ref" | "status" | "milestone_total" | "milestone_left">;

/** A completed or cancelled file is final: the server refuses to change it, so
 *  nothing that would is offered. */
export const isClosed = (status?: string | null) => status === "COMPLETED" || status === "CANCELLED";

/** Closed, or every milestone done: the story is complete, and its report can be downloaded. */
export const isOver = (file: { status: string; milestone_done?: number | null; milestone_total?: number | null }) =>
  isClosed(file.status) || (Boolean(file.milestone_total) && Number(file.milestone_done) >= Number(file.milestone_total));

/**
 * The step that comes next for a file. One with milestones starts by itself when
 * the first of them is done, so Start is only for a file that has none.
 */
export const nextMove = (file: Pick<FileRow, "status" | "milestone_total">): "IN_PROGRESS" | "COMPLETED" | null =>
  file.status === "IN_PROGRESS" ? "COMPLETED" : file.status === "OPEN" && !file.milestone_total ? "IN_PROGRESS" : null;

/**
 * Moving a file along its life, from its own page. Every step asks first.
 * Completing and cancelling are the end of it, so the window that asks reads the
 * whole file (close-file-dialog.tsx).
 */
export function useFileMoves(onMoved: () => void) {
  // Each step asks for its own right: the map is the one the route mounts.
  const mayMove = useCanMove("MOD-29", transitionActions.operationsFileTransition);
  const [closing, setClosing] = React.useState<{ file: FileRow; to: "COMPLETED" | "CANCELLED" } | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, startQuestion] = useConfirm();

  async function move(file: FileRow, to: Move) {
    setError(null);
    if (to !== "IN_PROGRESS") {
      setClosing({ file, to });
      return;
    }
    const sure = await confirm({
      title: tr("Start this file?"),
      body: tv("{{ref}} goes from Open to In Progress.", { ref: file.ref }),
      confirmLabel: tr("Start the File"),
      cancelLabel: tr("Not Yet"),
    });
    if (!sure) return;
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
  const dialog = closing ? (
    <CloseFileDialog file={closing.file} to={closing.to} onClose={() => setClosing(null)} onClosed={onMoved} />
  ) : (
    startQuestion
  );
  return { mayMove, move, busyId, error, dialog };
}
