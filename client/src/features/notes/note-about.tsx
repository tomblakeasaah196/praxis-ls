/**
 * What a note is about, in one row under its title: the records it is linked
 * to, the meeting it was taken in, and when it will ring.
 *
 * On a blank note the row offers what is around the person instead: notes for
 * the meeting they are in, a link to the record on the screen behind. It is
 * offered while the note is blank and then stays as it is, so the line being
 * typed never moves under the cursor.
 */
import * as React from "react";
import { entityRoute, type NoteLink } from "@shared";
import { cn } from "@/lib/cn";
import { dateTimeFmt } from "@/lib/format";
import { tv } from "@/lib/i18n";
import type { Around } from "@/lib/notes-api";
import { useIsCompact } from "@/lib/use-media-query";
import { AccessLink } from "@/components/ui/access-link";
import { CalendarIcon, ClockIcon, XIcon } from "@/components/ui/icons";
import { NotesIcon } from "@/components/quick-actions";
import { meetingDoc } from "./meeting-doc";
import { LinkIcon } from "./note-icons";
import { isBlankNote, link, put, sessionOf, unlink, type NoteSession } from "./note-sessions";
import { closeNotes, openNote, useNearby } from "./notes-store";
import { ringsAt } from "./remind-times";

const CHIP = "inline-flex h-7 max-w-full items-center gap-1.5 rounded-full border border-border text-xs [@media(pointer:coarse)]:h-9";
const PRESS = "transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Offer({ Icon, onPress, children }: { Icon: (p: React.SVGProps<SVGSVGElement>) => React.JSX.Element; onPress: () => void; children: string }) {
  return (
    <button type="button" onClick={onPress} className={cn(CHIP, PRESS, "border-dashed px-2.5 text-muted-foreground")}>
      <Icon width={14} height={14} className="shrink-0" />
      <span className="truncate">{children}</span>
    </button>
  );
}

function Linked({ to, onUnlink }: { to: NoteLink; onUnlink: () => void }) {
  const compact = useIsCompact();
  const Icon = to.ref.startsWith("calendar_event:") ? CalendarIcon : LinkIcon;
  return (
    <span className={cn(CHIP, "bg-card pl-2.5 text-foreground")}>
      <Icon width={14} height={14} className="shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate">
        <AccessLink
          to={entityRoute.urlFor(to.ref) || "/"}
          whenDenied="text"
          onClick={() => compact && closeNotes()}
          className="rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {to.label}
        </AccessLink>
      </span>
      {/* @access:open a person's own note: nobody else can reach it, whatever their role */}
      <button
        type="button"
        onClick={onUnlink}
        aria-label={tv("Remove the link to {{name}}", { name: to.label })}
        className={cn("grid h-full w-7 shrink-0 place-items-center rounded-full text-muted-foreground [@media(pointer:coarse)]:w-9", PRESS)}
      >
        <XIcon width={12} height={12} />
      </button>
    </span>
  );
}

export function NoteAbout({ session, alone, onLinked, onReminder }: { session: NoteSession; /** The list is not beside it. */ alone: boolean; onLinked: () => void; onReminder: () => void }) {
  const nearby = useNearby();
  const { key, links } = session;
  const offered = React.useRef<Around | null>(null);
  if (isBlankNote(key)) offered.current = nearby;
  const { meeting, record } = (!links.length && offered.current) || {};
  const rings = ringsAt(session.remindAt);

  // The cursor goes back to the note each time: the next thing is to write.
  const about = (to: { ref: string; label: string }) => {
    link(key, { ref: to.ref, label: to.label });
    onLinked();
  };
  const takeNotes = (m: NonNullable<Around["meeting"]>) => {
    if (isBlankNote(key)) put(key, { title: m.label, doc: meetingDoc(m) });
    about(m);
  };
  // Beside the list these stand at the top of it (notes-list.tsx).
  const earlier = alone ? [...(meeting?.notes ?? []), ...(record?.notes ?? [])].filter((n) => n.note_id !== sessionOf(key)?.id).slice(0, 2) : [];
  if (!links.length && !rings && !meeting && !record) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5 pb-2 pl-[46px] pr-3">
      {links.map((l) => (
        <Linked key={l.ref} to={l} onUnlink={() => unlink(key, l.ref)} />
      ))}
      {rings && (
        <button type="button" onClick={onReminder} className={cn(CHIP, PRESS, "bg-card px-2.5 text-foreground")} aria-label={tv("Reminder: {{when}}", { when: dateTimeFmt(rings) })}>
          <ClockIcon width={14} height={14} className="shrink-0 text-primary-mark" />
          {dateTimeFmt(rings)}
        </button>
      )}
      {earlier.map((n) => (
        <Offer key={n.note_id} Icon={NotesIcon} onPress={() => openNote(n.note_id)}>
          {tv("Open “{{note}}”", { note: n.label })}
        </Offer>
      ))}
      {meeting && (
        <Offer Icon={CalendarIcon} onPress={() => takeNotes(meeting)}>
          {tv("Notes for {{name}}", { name: meeting.label })}
        </Offer>
      )}
      {record && (
        <Offer Icon={LinkIcon} onPress={() => about(record)}>
          {tv("Link to {{name}}", { name: record.label })}
        </Offer>
      )}
    </div>
  );
}
