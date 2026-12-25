/**
 * The conversation menu, in the thread header (audit K4; owner decision
 * 09/12/2026).
 *
 * Nothing about a conversation could be changed once it was made: no rename,
 * no adding or removing people, no leaving, and the pin mark on a list row
 * could never appear because nothing set it. Now:
 *
 *   anyone          Group Info or Contact Info, Pin / Unpin, Print and
 *                   Authenticate (24 Dec 2026), Leave Group (a group)
 *
 * Renaming, the photo, the description and who is in it moved into Group Info
 * (chat/group-info.tsx, 16 Dec 2026), which holds the server's rule for who
 * may change them. There is no Mute (owner decision, 16 Dec 2026).
 *
 * Leave asks first, through `useConfirm`, and is destructive: once out, a
 * person no longer sees the conversation and cannot come back alone.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { DropdownMenu, DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { useResource, errMsg } from "@/lib/use-resource";
import * as api from "@/lib/smartcomm-api";
import { PeoplePicker } from "./people-picker";

function MoreIcon() {
  return (
    <svg viewBox="0 0 24 24" width={18} height={18} fill="currentColor" aria-hidden>
      <circle cx="12" cy="5" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="12" cy="19" r="1.8" />
    </svg>
  );
}

/** Add People: the New Conversation picker, without the people already here. */
export function AddPeopleDialog({
  channel,
  onClose,
  onAdded,
}: {
  channel: api.Channel;
  onClose: () => void;
  onAdded: () => void;
}) {
  const toast = useToast();
  const members = useResource(() => api.listMembers(channel.group_id), [channel.group_id]);
  const [picked, setPicked] = React.useState<api.Colleague[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const here = React.useMemo(() => (members.data || []).map((m) => m.user_id), [members.data]);
  const toggle = (person: api.Colleague) =>
    setPicked((list) =>
      list.some((p) => p.user_id === person.user_id)
        ? list.filter((p) => p.user_id !== person.user_id)
        : [...list, person],
    );
  async function add() {
    if (!picked.length || busy) return;
    setBusy(true);
    setError(null);
    try {
      // One after another: a partial failure leaves the ones that were added
      // in, and says what stopped the rest.
      for (const person of picked) {
        await api.addMember(channel.group_id, person.user_id);
      }
      toast.success(picked.length > 1 ? tv("{{n}} people added.", { n: picked.length }) : tr("Added to the group."));
      onAdded();
      onClose();
    } catch (e) {
      setError(errMsg(e));
      onAdded();
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Add People")}
      size="md"
      footer={
        <>
          <Button variant="ghost" icon={null} onClick={onClose} disabled={busy}>{tr("Cancel")}</Button>
          <Button icon={null} onClick={add} loading={busy} disabled={!picked.length || busy}>
            {tr("Add People")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <PeoplePicker selected={picked} onToggle={toggle} exclude={here} />
        {error && <ErrorState message={error} />}
      </div>
    </Dialog>
  );
}

export function ConversationMenu({
  channel,
  onChanged,
  onLeft,
  onOpenInfo,
  onCertify,
}: {
  channel: api.Channel;
  /** Something about the conversation changed: re-read it and the list. */
  onChanged: () => void;
  /** The reader is no longer in it: close it. */
  onLeft: () => void;
  /** Open Group Info (a group) or the other person's card (a direct conversation). */
  onOpenInfo?: () => void;
  /** Open Print and Authenticate: the conversation certified as a PDF. */
  onCertify?: () => void;
}) {
  const toast = useToast();
  const [confirm, confirmElement] = useConfirm();
  // An auditor's conversation is neither: its one member is the person the
  // auditor asked, who cannot leave it or bring anybody in (SET-19).
  const group = channel.kind !== "DIRECT" && channel.kind !== "AUDITOR";
  const id = channel.group_id;

  async function run(work: () => Promise<unknown>, done: string) {
    try {
      await work();
      toast.success(done);
      onChanged();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }
  async function leave() {
    const ok = await confirm({
      title: tr("Leave this group?"),
      body: tr("You will no longer see this conversation or its files. Someone in it can add you back."),
      confirmLabel: tr("Leave Group"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.leaveChannel(id);
      toast.success(tr("You left the group."));
      onLeft();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  return (
    <>
      <DropdownMenu
        trigger={
          <button
            type="button"
            aria-label={tr("Conversation Options")}
            title={tr("Conversation Options")}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <MoreIcon />
          </button>
        }
      >
        {onOpenInfo && channel.kind !== "AUDITOR" && (
          <DropdownItem onSelect={onOpenInfo}>
            {channel.kind === "DIRECT" ? tr("Contact Info") : tr("Group Info")}
          </DropdownItem>
        )}
        {/* @access:open the pin is the reader's own mark: POST /channels/:id/pin needs only Chat view. */}
        <DropdownItem
          onSelect={() =>
            void run(
              () => api.pinChannel(id, !channel.is_pinned),
              channel.is_pinned ? tr("Unpinned.") : tr("Pinned to the top."),
            )
          }
        >
          {channel.is_pinned ? tr("Unpin") : tr("Pin")}
        </DropdownItem>
        {/* @access:open certifying needs only Chat view and a place in the conversation, which the reader has. */}
        {onCertify && <DropdownItem onSelect={onCertify}>{tr("Print and Authenticate")}</DropdownItem>}
        {group && (
          <>
            <DropdownSeparator />
            {/* @access:open leaving ends only the reader's own place in the group: POST /channels/:id/leave needs only Chat view. */}
            <DropdownItem destructive onSelect={() => void leave()}>
              {tr("Leave Group")}
            </DropdownItem>
          </>
        )}
      </DropdownMenu>
      {confirmElement}
    </>
  );
}
