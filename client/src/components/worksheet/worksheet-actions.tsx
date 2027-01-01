/**
 * The buttons of a worksheet, the same on every one of them (owner, 31/12/2026).
 * The transit order had them first, and he calls that page perfect.
 *
 *   1. One main button: the next step for THIS reader. None while it is
 *      somebody else's turn.
 *   2. View: the printed paper.
 *   3. One icon: the pencil, or the open padlock once the record is locked.
 *   4. Three dots for everything else, what cannot be taken back last.
 *
 * ── AN APPROVAL IS ANSWERED HERE ────────────────────────────────────────────
 *
 * When the record waits for the reader, Approve and Reject are the main button,
 * on the page itself: nobody goes to the Approvals list and comes back. Whose
 * turn it is comes from the server (`approval`, from `withApproval` in
 * `workflow/pending-approval.js`), and so does the word: a step that validates is
 * answered with Validate, because the server refuses the other one. `next` is
 * not drawn while the record waits, so a screen cannot offer two strong buttons.
 *
 * ── WHAT STAYS WITH THE RECORD ──────────────────────────────────────────────
 *
 * Which step comes next, and who may take it. This component checks no grant:
 * hand it what the reader may do, and null for the rest. Its windows (send,
 * cancel, history) are the record's own, drawn as `children`.
 *
 * @example
 * <WorksheetActions
 *   menuLabel={tr("Costing actions")}
 *   paper={{ docType: "COSTING", id, title: costing.ref || tr("Costing") }}
 *   approval={costing.approval}
 *   withdraw={can("create") ? { onSelect: withdraw } : null}
 *   next={draft && can("create") ? { label: tr("Send for Approval"), onSelect: submit } : null}
 *   change={mayEdit ? { kind: "edit", onSelect: edit } : mayUnlock ? { kind: "unlock", onSelect: unlock } : null}
 *   more={[can("create") && { label: tr("Send Again"), onSelect: send }]}
 *   onHistory={() => setOpen("history")}
 *   destructive={[mayCancel && { label: tr("Cancel Costing"), onSelect: cancel }]}
 *   onChanged={reload}
 * >
 *   {windows}
 * </WorksheetActions>
 */
import * as React from "react";
import { DocButton } from "@/components/doc-button";
import { Button } from "@/components/ui/button";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { PencilIcon, UnlockIcon } from "@/components/ui/icons";
import { MoreMenu } from "@/components/ui/more-menu";
import { useToast } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { useDecideApproval, type DecideAction } from "@/features/governance/use-decide-approval";
import type { PendingApproval } from "@/lib/approval-state";
import { fetchDocumentPdf } from "@/lib/document-api";
import { tr } from "@/lib/i18n";
import { printPdf } from "@/lib/pdf-print";
import { errMsg } from "@/lib/use-resource";

type Maybe<T> = T | null | undefined | false | "";

export type WorksheetStep = {
  label: string;
  onSelect: () => void;
  /** Not the reader's own turn: offered, but not as the strong button. */
  quiet?: boolean;
  loading?: boolean;
};
export type WorksheetAction = { label: string; onSelect: () => void; disabled?: boolean };
/** The pencil, or the open padlock of a record that is locked. */
export type WorksheetChange = { kind: "edit" | "unlock"; onSelect: () => void; /** Instead of Edit, or Request Unlock. */ label?: string };
export type WorksheetPaper = {
  docType: string;
  id: string;
  /** Names the document page, and the printed file. */
  title: string;
  /** The paper is drawn from the SAVED record: save what was typed first, and answer false to stay. */
  beforeOpen?: () => boolean | Promise<boolean>;
};

export type WorksheetActionsProps = {
  /** Names the three dots for whoever cannot see them, "Costing actions". */
  menuLabel: string;
  /** Read the record again: after an answer, and after one that was refused. */
  onChanged: () => void;
  /** Its printed paper: View on the page, Print behind the dots. */
  paper?: Maybe<WorksheetPaper>;
  /** View for a paper made on demand, that has no document page to open: the record's own window. */
  onView?: Maybe<() => void>;
  /** Drawn beside the document itself, which needs no button to open or print it. */
  beside?: boolean;
  /** What it waits for, as the server says it. Null when nothing does. */
  approval?: Maybe<PendingApproval>;
  /** It is with its approver. Follows `approval`; set it when the record says so in a field of its own. */
  waiting?: boolean;
  /** Takes it back from its approver, for whoever may. */
  withdraw?: Maybe<Omit<WorksheetStep, "label" | "quiet">>;
  /** With no approval chain a record is decided by a route of its own: that call. Without it, `next` is the answer. */
  onDecide?: (action: DecideAction) => Promise<unknown>;
  next?: Maybe<WorksheetStep>;
  change?: Maybe<WorksheetChange>;
  /** Behind the three dots, most used first. */
  more?: Maybe<WorksheetAction>[];
  onHistory?: Maybe<() => void>;
  /** Last behind the dots, in red: what cannot be taken back. */
  destructive?: Maybe<WorksheetAction>[];
  /** One of the record's own acts is running: nothing else can be pressed. */
  busy?: boolean;
  /** The record's own windows. */
  children?: React.ReactNode;
};

const kept = <T,>(list: Maybe<T>[] | undefined): T[] => (list || []).filter(Boolean) as T[];

export function WorksheetActions({
  menuLabel,
  onChanged,
  paper,
  onView,
  beside = false,
  approval,
  waiting = Boolean(approval),
  withdraw,
  onDecide,
  next,
  change,
  more,
  onHistory,
  destructive,
  busy = false,
  children,
}: WorksheetActionsProps) {
  const toast = useToast();
  const [decide, decideDialogs] = useDecideApproval();
  const [running, setRunning] = React.useState<DecideAction | "print" | null>(null);
  const off = busy || Boolean(running);

  // Decided by a route of its own and no such call given: the record's own step answers.
  const ownStep = Boolean(approval && approval.on_record) && !onDecide;
  const myTurn = Boolean(approval && approval.may_decide) && !ownStep;
  const theirTurn = waiting && !myTurn && !ownStep;

  async function run(what: NonNullable<typeof running>, act: () => Promise<unknown>, after?: () => void) {
    setRunning(what);
    try {
      await act();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setRunning(null);
      after?.();
    }
  }
  /** Whatever comes of it, the page is read again: a refusal is most often somebody else's answer. */
  const answer = (action: DecideAction) =>
    void run(action, () => (onDecide ? onDecide(action) : decide(approval || {}, action)), onChanged);
  const print = (p: WorksheetPaper) =>
    void run("print", async () => {
      if (p.beforeOpen && !(await p.beforeOpen())) return;
      await printPdf(await fetchDocumentPdf(p.docType, p.id, null), p.title);
    });

  /** `icon` null: none, whatever its word is. */
  const step = (s: WorksheetStep, icon?: null) => (
    <Button size="sm" variant={s.quiet ? "outline" : "default"} disabled={off} loading={s.loading} onClick={s.onSelect} icon={icon}>
      {s.label}
    </Button>
  );
  const yes: DecideAction = approval && approval.decision === "validate" ? "validate" : "approve";
  let main: React.ReactNode = null;
  if (myTurn) {
    main = (
      <>
        {step({ label: yes === "validate" ? tr("Validate") : tr("Approve"), onSelect: () => answer(yes), loading: running === yes })}
        {step({ label: tr("Reject"), onSelect: () => answer("reject"), quiet: true, loading: running === "reject" })}
      </>
    );
  } else if (theirTurn) {
    // In French its word is also the one for Remove, and drew a bin: nothing is deleted.
    main = withdraw ? step({ ...withdraw, label: tr("Withdraw"), quiet: true }, null) : null;
  } else if (next) {
    main = step(next);
  }

  const paperHere = !beside && paper ? paper : null;
  const item = (a: WorksheetAction, red = false) => (
    <DropdownItem key={a.label} destructive={red} disabled={a.disabled} onSelect={a.onSelect}>
      {a.label}
    </DropdownItem>
  );
  const groups = [
    [...kept(more).map((a) => item(a)), ...(myTurn && withdraw ? [item({ label: tr("Withdraw"), onSelect: withdraw.onSelect })] : [])],
    [
      ...(paperHere ? [item({ label: tr("Print"), onSelect: () => print(paperHere) })] : []),
      ...(onHistory ? [item({ label: tr("History"), onSelect: onHistory })] : []),
    ],
    kept(destructive).map((a) => item(a, true)),
  ].filter((g) => g.length > 0);

  const changeLabel = change ? change.label || (change.kind === "edit" ? tr("Edit") : tr("Request Unlock")) : "";
  return (
    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
      {main}
      {paperHere ? <DocButton docType={paperHere.docType} id={paperHere.id} title={paperHere.title} label={tr("View")} beforeOpen={paperHere.beforeOpen} /> : null}
      {!paperHere && onView ? <Button size="sm" variant="outline" disabled={off} onClick={onView}>{tr("View")}</Button> : null}
      {change ? (
        <Tooltip content={changeLabel}>
          <Button size="icon" variant="outline" className="h-9 w-9" aria-label={changeLabel} onClick={change.onSelect}>
            {change.kind === "edit" ? <PencilIcon /> : <UnlockIcon />}
          </Button>
        </Tooltip>
      ) : null}
      {groups.length ? (
        <MoreMenu label={menuLabel} disabled={off}>
          {groups.map((g, i) => (
            <React.Fragment key={i}>
              {i > 0 ? <DropdownSeparator /> : null}
              {g}
            </React.Fragment>
          ))}
        </MoreMenu>
      ) : null}
      {decideDialogs}
      {children}
    </div>
  );
}
