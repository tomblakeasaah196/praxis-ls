/**
 * The end of a file (owner, 23/12/2026): "closing verifies that all milestones
 * are complete; if not there is a serious warning and a reason required".
 *
 * The window reads the whole file first and says in one place what is still
 * open on it. With nothing open, completing is one quiet question. With
 * anything open it is a warning, and it takes a reason that stays on the file.
 * With a milestone not done, it also takes somebody who may approve: the others
 * read what is left, and who can close it as it is.
 *
 * What it shows is the server's own answer (operations_file.closing.js), which
 * is asked again when the button is pressed: a file that moved in between is
 * read again here rather than closed on yesterday's news.
 */
import * as React from "react";
import { fileClosing } from "@shared";
import { Callout } from "@/components/ui/callout";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { SkeletonTable } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { num } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { errMsg, useResource } from "@/lib/use-resource";
import { WhatIsOpen, isAnythingOpen } from "./what-is-open";

type Closing = "COMPLETED" | "CANCELLED";

/** What is wrong, first: the sentence that has to be read before the answer. */
function Warning({ found }: { found: api.ClosingCheck }) {
  const { total, open } = found.milestones;
  if (found.to === "CANCELLED")
    return (
      <Callout tone="bad" title={tr("A cancelled file cannot be opened again.")}>
        {tr("Its reference is kept and never used again.")}
      </Callout>
    );
  const left = open.length;
  const count = { left: num(left), total: num(total) };
  const behind =
    left === 0
      ? null
      : left === total
        ? tv("None of its {{total}} milestones is done.", count)
        : left === 1
          ? tv("1 of its {{total}} milestones is not done.", count)
          : tv("{{left}} of its {{total}} milestones are not done.", count);
  return (
    <Callout tone="bad" title={left || !total ? tr("This file is not finished.") : tr("Something is still open on this file.")}>
      {behind} {tr("Once completed, it cannot be opened again.")}
    </Callout>
  );
}

export function CloseFileDialog({
  file,
  to,
  onClose,
  onClosed,
}: {
  file: Pick<api.Dossier, "dossier_id" | "ref">;
  to: Closing;
  onClose: () => void;
  onClosed: () => void;
}) {
  const completing = to === "COMPLETED";
  const check = useResource(() => api.closingCheck(file.dossier_id, to), [file.dossier_id, to], { fresh: true });
  const found = check.data;
  const [reason, setReason] = React.useState("");
  const [left, setLeft] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const why = reason.trim();
  const said = fileClosing.isReason(why);
  const refused = Boolean(found && !found.may_close);
  const serious = Boolean(found?.needs_reason);

  async function close() {
    setBusy(true);
    setError(null);
    try {
      await api.transitionDossier(file.dossier_id, to, serious ? why : undefined);
      onClosed();
      onClose();
    } catch (e) {
      // The file may have moved since it was read: look again, and say why.
      setError(errMsg(e));
      check.reload();
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open
      size="lg"
      busy={busy}
      destructive={serious || !completing}
      dismissible={!why}
      onClose={onClose}
      title={completing ? tv("Complete file {{ref}}?", { ref: file.ref }) : tv("Cancel file {{ref}}?", { ref: file.ref })}
      cancelLabel={serious ? tr("Keep the File Open") : tr("Not Yet")}
      confirmLabel={!completing ? tr("Cancel the File") : serious ? tr("Complete It Anyway") : tr("Complete the File")}
      confirmDisabled={!found || (serious && !said)}
      onConfirm={refused ? undefined : () => void close()}
      body={
        <div className="space-y-4">
          {check.loading && !found ? (
            <div role="status" aria-label={tr("Reading the file…")}>
              <SkeletonTable rows={3} cols={2} />
            </div>
          ) : check.error && !found ? (
            <ErrorState message={check.error} />
          ) : found ? (
            <>
              {serious ? (
                <Warning found={found} />
              ) : (
                <p className="text-sm text-muted-foreground">
                  {isAnythingOpen(found) ? tr("Its milestones are done.") : tr("Its milestones are done and nothing is left open.")}{" "}
                  {tr("Once completed, it cannot be opened again.")}
                </p>
              )}
              {refused && (
                <Callout tone="info" title={tr("You cannot complete it like this.")}>
                  {tr("Finish its milestones first. If it has to be closed before that, ask the CEO: they can, with a reason.")}
                </Callout>
              )}
              {isAnythingOpen(found) && <WhatIsOpen fileId={file.dossier_id} found={found} onLeave={onClose} />}
              {serious && !refused && (
                <Field
                  label={completing ? tr("Why Is It Being Completed Like This?") : tr("Why Is It Being Cancelled?")}
                  about={tr("The reason stays on the file with what was open, for whoever reads it later.")}
                  required
                  error={left && why && !said ? tv("Say why, in at least {{n}} characters.", { n: num(fileClosing.REASON_MIN) }) : undefined}
                >
                  <Textarea
                    rows={3}
                    maxLength={fileClosing.REASON_MAX}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    onBlur={() => setLeft(true)}
                    placeholder={completing ? tr("The client collected the goods at the port, no delivery was needed.") : tr("The client withdrew the booking.")}
                  />
                </Field>
              )}
            </>
          ) : null}
          {error && <ErrorState message={error} />}
        </div>
      }
    />
  );
}
