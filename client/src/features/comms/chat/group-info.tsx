/**
 * Group Info (owner request, 16 Dec 2026): one window for everything about a
 * group, close to WhatsApp's and lean. Opened from the conversation header
 * (the group's photo or name) and from the conversation menu.
 *
 *   top       the group photo, its name, how many are in it
 *   about     the description, and who made the group and when
 *   shared    the latest photos and the counts that open every photo and file,
 *             each one opening its message in the chat (shared-media.tsx)
 *   people    everyone in it, searchable, the owner and admins marked; a tap on
 *             a person offers Message, Call, View Profile and, for those allowed,
 *             Make Group Admin and Remove from Group; Add People at the top
 *   bottom    Leave Group
 *
 * WHO MAY CHANGE WHAT is the server's rule (smartcomm.service): the owner and
 * the admins they made change the photo, name and description and who is in
 * it; only the owner makes or unmakes admins; nobody removes the owner, and
 * only the owner removes an admin. `can_manage` and `can_manage_admins` on the
 * channel are the server saying so in advance, and every write also asks for
 * Chat `edit` (rule seven), so the window never offers what the route refuses.
 *
 * There is no Mute anywhere (owner decision, 16 Dec 2026): it is very
 * important that everyone gets the notifications.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { tr, trc, tv } from "@/lib/i18n";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Pill } from "@/components/ui/pill";
import { InlineEdit } from "@/components/ui/inline-edit";
import { DropdownMenu, DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { ErrorState, Spinner } from "@/components/ui/states";
import { FilePicker } from "@/components/ui/image-upload";
import { UploadProgress } from "@/components/ui/upload-progress";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { PhotoButton } from "@/components/ui/photo-button";
import { ColourAvatar } from "./colour-avatar";
import { useResource, errMsg } from "@/lib/use-resource";
import { useUpload } from "@/lib/use-upload";
import { dateDmy } from "@/lib/format";
import { cn } from "@/lib/cn";
import * as api from "@/lib/smartcomm-api";
import { useCallCapabilities } from "../call/call-capabilities";
import { dial } from "../call/call-session";
import { PersonCardDialog, type PersonTarget } from "../person-card";
import { AddPeopleDialog } from "./conversation-menu";
import { SharedStrip } from "./shared-media";

const isOwner = (m: api.ChannelMember) => m.is_creator === true || m.member_role === "OWNER";

/** The description: read, or written in place by those who may change it. */
function Description({
  channel,
  canEdit,
  onSaved,
}: {
  channel: api.Channel;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(channel.topic || "");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (!editing) setDraft(channel.topic || "");
  }, [channel.topic, editing]);
  // The reader just pressed the button that opened the box: take them into it.
  // An effect, not the autoFocus attribute (jsx-a11y/no-autofocus).
  const boxRef = React.useRef<HTMLTextAreaElement>(null);
  React.useEffect(() => {
    if (editing) boxRef.current?.focus();
  }, [editing]);
  async function save() {
    setBusy(true);
    try {
      await api.updateGroupInfo(channel.group_id, { description: draft.trim() || null });
      setEditing(false);
      onSaved();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  if (editing) {
    return (
      <div className="space-y-2">
        <Textarea
          aria-label={tr("Group Description")}
          value={draft}
          maxLength={500}
          rows={3}
          ref={boxRef}
          onChange={(e) => setDraft(e.target.value)}
        />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" icon={null} disabled={busy} onClick={() => setEditing(false)}>
            {tr("Cancel")}
          </Button>
          <Button size="sm" icon={null} loading={busy} onClick={() => void save()}>
            {tr("Save")}
          </Button>
        </div>
      </div>
    );
  }
  if (channel.topic) {
    return (
      <div className="flex items-start justify-between gap-3">
        <p className="whitespace-pre-wrap break-words text-sm" data-group-description>
          {channel.topic}
        </p>
        {canEdit && (
          <Button variant="ghost" size="sm" icon={null} onClick={() => setEditing(true)}>
            {tr("Edit")}
          </Button>
        )}
      </div>
    );
  }
  return canEdit ? (
    <button
      type="button"
      onClick={() => setEditing(true)}
      className="text-sm text-primary-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {tr("Add Group Description")}
    </button>
  ) : (
    <p className="text-sm text-muted-foreground">{tr("No description.")}</p>
  );
}

/** The group photo, large, with Change and Remove for those who may. */
function GroupPhoto({
  channel,
  canEdit,
  onSaved,
}: {
  channel: api.Channel;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const toast = useToast();
  // The `avatar` profile: squared with an attention crop before it is sent,
  // then the server's avatar treatment, as a person's profile picture.
  const upload = useUpload<{ avatar_ref: string }>({
    profile: "avatar",
    maxBytes: 5 * 1024 * 1024,
    send: (file, ctx) => api.setGroupPhoto(channel.group_id, file, ctx.onProgress, ctx.signal),
    onAllComplete: () => onSaved(),
  });
  const item = upload.items[0] ?? null;
  const busy = item?.state === "compressing" || item?.state === "uploading";
  const [removing, setRemoving] = React.useState(false);
  async function remove() {
    setRemoving(true);
    try {
      await api.removeGroupPhoto(channel.group_id);
      onSaved();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setRemoving(false);
    }
  }
  const src = (busy && item?.previewUrl) || channel.avatar_ref || null;
  return (
    <div className="flex flex-col items-center gap-2">
      <PhotoButton name={channel.name || tr("Group")} src={src}>
        <ColourAvatar name={channel.name || tr("Group")} src={src} size="xl" className="ring-4 ring-card shadow-sm" />
      </PhotoButton>
      {canEdit && (
        <div className="flex items-center gap-3 text-xs">
          <FilePicker
            variant="inline"
            accept="image/png,image/jpeg,image/webp,image/gif"
            disabled={busy}
            trigger={
              <span className="font-medium text-primary-ink hover:underline">
                {channel.avatar_ref ? tr("Change Photo") : tr("Add Photo")}
              </span>
            }
            onPick={(files) => void upload.pick(files)}
          />
          {channel.avatar_ref && !busy && (
            <button
              type="button"
              disabled={removing}
              onClick={() => void remove()}
              className="font-medium text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {tr("Remove Photo")}
            </button>
          )}
        </div>
      )}
      {item && item.state !== "idle" && item.state !== "success" && (
        <UploadProgress className="w-48" state={item.state} percent={item.percent} error={item.error} />
      )}
    </div>
  );
}

/** One person in the list; a tap opens what can be done with them. */
function MemberRow({
  member,
  me,
  channel,
  canDial,
  canChat,
  onMessage,
  onCall,
  onProfile,
  onRole,
  onRemove,
}: {
  member: api.ChannelMember;
  me: boolean;
  channel: api.Channel;
  canDial: boolean;
  canChat: boolean;
  onMessage: () => void;
  onCall: () => void;
  onProfile: () => void;
  onRole: (role: "ADMIN" | "MEMBER") => void;
  onRemove: () => void;
}) {
  const can = useCan("MOD-64T");
  const name = member.full_name || member.email || tr("Colleague");
  const owner = isOwner(member);
  const admin = !owner && member.member_role === "ADMIN";
  const mayRole = can("edit") && channel.can_manage_admins === true && !owner;
  // An admin removes members; only the owner removes an admin; nobody the owner.
  const mayRemove = can("edit") && channel.can_manage === true && !owner && (!admin || channel.can_manage_admins === true);
  const row = (
    <span className="flex w-full items-center gap-3 px-1 py-2 text-left">
      <ColourAvatar name={name} src={member.avatar_ref} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{me ? tv("{{name}} (You)", { name }) : name}</span>
        {member.email && <span className="block truncate text-xs text-muted-foreground">{member.email}</span>}
      </span>
      {owner ? <Pill tone="orange">{trc("Owner", "group")}</Pill> : admin ? <Pill tone="blue">{tr("Admin")}</Pill> : null}
    </span>
  );
  if (me) return <li data-member={member.user_id}>{row}</li>;
  const first = name.split(" ")[0];
  return (
    <li data-member={member.user_id}>
      <DropdownMenu
        trigger={
          <button
            type="button"
            className="w-full rounded-md transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={tv("Options for {{name}}", { name })}
          >
            {row}
          </button>
        }
      >
        {canChat && <DropdownItem onSelect={onMessage}>{tv("Message {{name}}", { name: first })}</DropdownItem>}
        {canDial && <DropdownItem onSelect={onCall}>{tv("Call {{name}}", { name: first })}</DropdownItem>}
        <DropdownItem onSelect={onProfile}>{tr("View Profile")}</DropdownItem>
        {(mayRole || mayRemove) && <DropdownSeparator />}
        {mayRole && (
          <DropdownItem onSelect={() => onRole(admin ? "MEMBER" : "ADMIN")}>
            {admin ? tr("Dismiss as Admin") : tr("Make Group Admin")}
          </DropdownItem>
        )}
        {mayRemove && (
          <DropdownItem destructive onSelect={onRemove}>
            {tr("Remove from Group")}
          </DropdownItem>
        )}
      </DropdownMenu>
    </li>
  );
}

export function GroupInfoDialog({
  channel,
  meId,
  open,
  onClose,
  onChanged,
  onLeft,
}: {
  channel: api.Channel;
  meId: string;
  open: boolean;
  onClose: () => void;
  /** Something about the group changed: re-read it and the list. */
  onChanged: () => void;
  /** The reader left the group: close it. */
  onLeft: () => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const can = useCan("MOD-64T");
  const canOpen = useCanOpenRoute();
  const canDial = useCallCapabilities()?.can_dial === true;
  const [confirm, confirmElement] = useConfirm();
  const id = channel.group_id;
  const members = useResource(
    () => (open ? api.listMembers(id) : Promise.resolve([] as api.ChannelMember[])),
    // Re-read when the group changes under the window (someone added, a role
    // changed): the header's detail reload hands a new channel in.
    [id, open, channel.member_count, channel.updated_at],
  );
  const [q, setQ] = React.useState("");
  const [adding, setAdding] = React.useState(false);
  const [person, setPerson] = React.useState<PersonTarget | null>(null);
  const canEdit = can("edit") && channel.can_manage === true;
  // An auditor's conversation has one member who cannot leave it (SET-19).
  const canLeave = channel.kind !== "AUDITOR";

  const changed = () => {
    members.reload();
    onChanged();
  };
  const list = members.data || [];
  const term = q.trim().toLowerCase();
  const shown = term
    ? list.filter((m) => `${m.full_name || ""} ${m.email || ""}`.toLowerCase().includes(term))
    : list;
  const count = channel.member_count ?? list.length;

  async function direct(m: api.ChannelMember) {
    const ch = await api.createChannel({ name: m.full_name || "", kind: "DIRECT", member_ids: [m.user_id] });
    return ch.group_id;
  }
  async function message(m: api.ChannelMember) {
    try {
      const groupId = await direct(m);
      onClose();
      navigate(`/comms?channel=${groupId}`);
    } catch (e) {
      toast.error(errMsg(e));
    }
  }
  async function call(m: api.ChannelMember) {
    try {
      const groupId = await direct(m);
      void dial(groupId, m.full_name || null, m.avatar_ref ?? null);
    } catch (e) {
      toast.error(errMsg(e));
    }
  }
  async function setRole(m: api.ChannelMember, role: "ADMIN" | "MEMBER") {
    try {
      await api.setMemberRole(id, m.user_id, role);
      const name = m.full_name || m.email || "";
      toast.success(role === "ADMIN" ? tv("{{name}} is now an admin.", { name }) : tv("{{name}} is no longer an admin.", { name }));
      changed();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }
  async function remove(m: api.ChannelMember) {
    const name = m.full_name || m.email || tr("this person");
    const ok = await confirm({
      title: tv("Remove {{name}}?", { name }),
      body: tr("They will no longer see this conversation or its files."),
      confirmLabel: tr("Remove"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.removeMember(id, m.user_id);
      toast.success(tv("{{name}} was removed.", { name }));
      changed();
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
      onClose();
      onLeft();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }
  async function rename(next: string) {
    await api.updateGroupInfo(id, { name: next.trim() });
    onChanged();
  }

  if (!open) return null;
  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title={tr("Group Info")}
        size="md"
        footer={
          canLeave ? (
            /* @access:open leaving ends only the reader's own place in the group: POST /channels/:id/leave needs only Chat view. */
            <Button variant="ghost" icon={null} className="text-destructive" onClick={() => void leave()} data-leave-group>
              {tr("Leave Group")}
            </Button>
          ) : undefined
        }
      >
        <div className="space-y-5" data-testid="group-info">
          <div className="flex flex-col items-center gap-1 text-center">
            <GroupPhoto channel={channel} canEdit={canEdit} onSaved={onChanged} />
            <div className="mt-1 w-full min-w-0 text-lg font-semibold">
              {canEdit ? (
                <InlineEdit
                  value={channel.name || ""}
                  label={tr("Group Name")}
                  required
                  onSave={rename}
                  className="text-lg font-semibold"
                />
              ) : (
                channel.name
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {count === 1 ? tv("Group · {{n}} member", { n: count }) : tv("Group · {{n}} members", { n: count })}
            </p>
          </div>

          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold text-muted-foreground">{tr("Description")}</h3>
            <Description channel={channel} canEdit={canEdit} onSaved={onChanged} />
            {channel.created_at && (
              <p className="text-xs text-muted-foreground" data-group-created>
                {channel.created_by_name
                  ? tv("Created by {{name}} on {{date}}", { name: channel.created_by_name, date: dateDmy(channel.created_at) })
                  : tv("Created on {{date}}", { date: dateDmy(channel.created_at) })}
              </p>
            )}
          </section>

          <SharedStrip groupId={id} onShowInChat={onClose} />

          <section className="space-y-2">
            <h3 className="text-xs font-semibold text-muted-foreground">
              {count === 1 ? tr("1 Member") : tv("{{n}} Members", { n: count })}
            </h3>
            {list.length > 6 && (
              <Input
                type="search"
                aria-label={tr("Search Members")}
                placeholder={tr("Search members…")}
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            )}
            {canEdit && (
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="flex w-full items-center gap-3 rounded-md px-1 py-2 text-left text-sm font-medium text-primary-ink transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                data-add-people
              >
                <span aria-hidden className="grid h-8 w-8 place-items-center rounded-full bg-primary/10 text-base">+</span>
                {tr("Add People")}
              </button>
            )}
            {members.loading && !members.data ? (
              <div className="grid place-items-center py-6">
                <Spinner />
              </div>
            ) : members.error ? (
              <ErrorState message={members.error} />
            ) : (
              <ul className={cn("divide-y divide-border")}>
                {shown.map((m) => (
                  <MemberRow
                    key={m.user_id}
                    member={m}
                    me={m.user_id === meId}
                    channel={channel}
                    canDial={canDial}
                    canChat={canOpen("/comms") && can("create")}
                    onMessage={() => void message(m)}
                    onCall={() => void call(m)}
                    onProfile={() => setPerson({ userId: m.user_id, initial: { full_name: m.full_name || undefined, avatar_ref: m.avatar_ref ?? null } })}
                    onRole={(role) => void setRole(m, role)}
                    onRemove={() => void remove(m)}
                  />
                ))}
                {!shown.length && term && (
                  <li className="py-4 text-center text-sm text-muted-foreground">{tr("No one in this group matches.")}</li>
                )}
              </ul>
            )}
          </section>
        </div>
      </Dialog>
      {adding && <AddPeopleDialog channel={channel} onClose={() => setAdding(false)} onAdded={changed} />}
      <PersonCardDialog target={person} onClose={() => setPerson(null)} />
      {confirmElement}
    </>
  );
}
