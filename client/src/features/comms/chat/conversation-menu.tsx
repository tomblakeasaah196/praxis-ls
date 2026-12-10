/**
 * The conversation menu, in the thread header (audit K4; owner decision
 * 09/12/2026).
 *
 * Nothing about a conversation could be changed once it was made: no rename,
 * no adding or removing people, no leaving, and the pin and mute marks on a
 * list row could never appear because nothing set them. Now:
 *
 *   anyone          Pin / Unpin, Mute / Unmute, and Leave Group (a group)
 *   who made it     Rename Group, Add People, Remove People
 *
 * The second line is the SERVER's rule (smartcomm.service `assertManager`);
 * `channel.can_manage` is the server saying so in advance, so this menu and the
 * route cannot disagree. Every write also asks for its grant (rule seven): pin,
 * mute and leave are `view` on MOD-64T, the three changes are `edit`.
 *
 * Leave and Remove ask first, through `useConfirm`, and are destructive: once
 * out, a person no longer sees the conversation and cannot come back alone.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { DropdownMenu, DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ErrorState, Spinner } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { useToast } from "@/components/ui/toast";
import { useCan } from "@/lib/route-access";
import { useResource, errMsg } from "@/lib/use-resource";
import * as api from "@/lib/smartcomm-api";
import { PeoplePicker } from "./people-picker";
import { Avatar } from "@/components/ui/avatar";
import { PersonAvatarButton } from "../person-card";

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
function AddPeopleDialog({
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

/** Remove People: who is here, each with Remove, for the person who made it. */
function RemovePeopleDialog({
  channel,
  meId,
  onClose,
  onRemoved,
}: {
  channel: api.Channel;
  meId: string;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const toast = useToast();
  const [confirm, confirmElement] = useConfirm();
  const can = useCan("MOD-64T");
  const members = useResource(() => api.listMembers(channel.group_id), [channel.group_id]);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const others = (members.data || []).filter((m) => m.user_id !== meId);
  async function remove(person: api.ChannelMember) {
    const name = person.full_name || person.email || tr("This person");
    const ok = await confirm({
      title: tv("Remove {{name}} from the group?", { name }),
      body: tr("They will no longer see this conversation or its files."),
      confirmLabel: tr("Remove"),
      destructive: true,
    });
    if (!ok) return;
    setBusyId(person.user_id);
    try {
      await api.removeMember(channel.group_id, person.user_id);
      toast.success(tr("Removed from the group."));
      members.reload();
      onRemoved();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusyId(null);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Remove People")}
      size="md"
      footer={<Button variant="ghost" icon={null} onClick={onClose}>{tr("Close")}</Button>}
    >
      {members.loading && !members.data ? (
        <p role="status" className="flex items-center justify-center gap-2 p-3 text-sm text-muted-foreground">
          <Spinner className="h-3.5 w-3.5" />
          {tr("Loading people…")}
        </p>
      ) : members.error ? (
        <ErrorState message={members.error} />
      ) : !others.length ? (
        <p className="p-3 text-center text-sm text-muted-foreground">{tr("No one else is in this group.")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {others.map((m) => (
            <li key={m.user_id} className="flex items-center gap-2 px-3 py-2 text-sm">
              {/* The person: their avatar and name open their card. */}
              <PersonAvatarButton
                target={{ userId: m.user_id, initial: { full_name: m.full_name || m.email || "", avatar_ref: m.avatar_ref ?? null } }}
                label={m.full_name || m.email || ""}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left hover:underline"
              >
                <Avatar name={m.full_name || m.email || ""} src={m.avatar_ref} size="sm" />
                <span className="min-w-0 truncate">{m.full_name || m.email}</span>
              </PersonAvatarButton>
              {/* Removing someone is Chat edit on the route, and the server also
                  requires the person who made the group. */}
              {can("edit") && (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={null}
                  loading={busyId === m.user_id}
                  disabled={!!busyId}
                  onClick={() => void remove(m)}
                >
                  {tr("Remove")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {confirmElement}
    </Dialog>
  );
}

export function ConversationMenu({
  channel,
  meId,
  onChanged,
  onLeft,
}: {
  channel: api.Channel;
  meId: string;
  /** Something about the conversation changed: re-read it and the list. */
  onChanged: () => void;
  /** The reader is no longer in it: close it. */
  onLeft: () => void;
}) {
  const toast = useToast();
  const can = useCan("MOD-64T");
  const [confirm, confirmElement] = useConfirm();
  const [prompt, promptElement] = usePrompt();
  const [dialog, setDialog] = React.useState<"add" | "remove" | null>(null);
  // An auditor's conversation is neither: its one member is the person the
  // auditor asked, who cannot leave it or bring anybody in (SET-19).
  const group = channel.kind !== "DIRECT" && channel.kind !== "AUDITOR";
  /** The person who made the group (the server checks that too). Chat `edit`
   *  is asked inline below, where the gate and the reader can both see it. */
  const creator = group && channel.can_manage === true;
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
  async function rename() {
    const name = await prompt({
      title: tr("Rename Group"),
      label: tr("Group Name"),
      defaultValue: channel.name || "",
      confirmLabel: tr("Rename"),
      validate: (v) => (v.trim() ? null : tr("Give the group a name.")),
    });
    if (name === null || name.trim() === (channel.name || "")) return;
    await run(() => api.renameChannel(id, name.trim()), tr("Group renamed."));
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
        {/* @access:open pin and mute are the reader's own marks: POST /channels/:id/pin and /mute need only Chat view. */}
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
        <DropdownItem
          onSelect={() =>
            void run(
              () => api.muteChannel(id, !channel.is_muted),
              channel.is_muted ? tr("Notifications are on again.") : tr("Muted: you will not be notified."),
            )
          }
        >
          {channel.is_muted ? tr("Unmute") : tr("Mute")}
        </DropdownItem>
        {can("edit") && creator && (
          <>
            <DropdownSeparator />
            <DropdownItem onSelect={() => void rename()}>{tr("Rename Group")}</DropdownItem>
            <DropdownItem onSelect={() => setDialog("add")}>{tr("Add People")}</DropdownItem>
            <DropdownItem onSelect={() => setDialog("remove")}>{tr("Remove People")}</DropdownItem>
          </>
        )}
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
      {dialog === "add" && <AddPeopleDialog channel={channel} onClose={() => setDialog(null)} onAdded={onChanged} />}
      {dialog === "remove" && (
        <RemovePeopleDialog channel={channel} meId={meId} onClose={() => setDialog(null)} onRemoved={onChanged} />
      )}
      {confirmElement}
      {promptElement}
    </>
  );
}
