/**
 * The event write form — create and edit, one component.
 *
 * ── THE CLASH IS A WARNING, NOT A WALL ─────────────────────────────────────
 *
 * Two things genuinely can happen in one room, and a calendar that refuses to
 * book the second one gets worked around by people not booking rooms at all —
 * which is worse than the double-booking it was meant to prevent. So the server
 * answers 409 `CLASH_DETECTED` with the conflicting rows, this form shows them,
 * and one more click books it anyway (`force: true`). The user decides; the
 * product just makes sure they decided.
 *
 * ── END DEFAULTS TO AN HOUR AFTER START ────────────────────────────────────
 *
 * Because "an hour" is the modal event and an empty end field is a form that
 * cannot be submitted. It is overwritten the moment the user types their own,
 * and never silently re-derived afterwards.
 *
 * ── AN OPENED EVENT IS READ FROM ITS DETAIL ────────────────────────────────
 *
 * The list rows the grid, the week and the agenda draw carry neither guests
 * nor reminders, so a dialog seeded from a row showed nobody invited, never
 * offered an invitee their Accept / Decline / Maybe, and a Save wrote back a
 * single legacy reminder over the three the event had. The dialog therefore
 * reads `useEvent(id)` and waits for it before seeding the form; the guest
 * list rides the same query, so an add, a removal or an answer refreshes it.
 *
 * ── WHO GETS THE FORM ──────────────────────────────────────────────────────
 *
 * The detail read says what THIS reader may do (`can_manage`, `can_delete`),
 * decided by the rules the server's writes apply. Someone who may not manage
 * the event (an invitee, a colleague who sees it by scope) reads it, and
 * answers their invitation; they are not handed a form the server would
 * refuse on Save (D1).
 *
 * Managing follows the delete rule (owner decision, 08/12/2026): the
 * organiser, or someone with MOD-00A delete AND tenant-wide reach. The server
 * decides that and says so; the dialog adds only what the routes add, that
 * every event write is guarded with MOD-00A `edit`, so a reader without it is
 * never handed the form, whatever an older server's detail read claims.
 */
import * as React from "react";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DateTimeField } from "@/components/ui/datetime-field";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api-client";
import { errMsg } from "@/lib/use-resource";
import { tr, trc, tv } from "@/lib/i18n";
import { useConfirm } from "@/components/ui/use-confirm";
import { useAuth } from "@/app/auth/auth-context";
import { useCan } from "@/lib/route-access";
import type { CalendarEvent, EventInput, RepeatScope } from "../api";
import {
  useCreateEvent,
  useDeleteEvent,
  useEvent,
  useUpdateEvent,
  useWorkspaceContext,
} from "../hooks";
import {
  addWallMinutes,
  dateLocale,
  tenantDateTimeFmt,
  tenantDay,
  tenantTimeFmt,
  tenantWallInput,
} from "../time";
import { firstDay } from "./dates";
import { describeRule } from "../repeat";
import { EVENT_TYPE_OPTIONS, humanizeType } from "../labels";
import { RepeatField } from "../repeat-field";
import { RemindersField } from "../reminders-field";
import { draftsToInput, fromLegacyReminder, toReminderDrafts } from "../reminder-drafts";
import type { ReminderDraft } from "../reminder-drafts";
import { ParticipantsSection } from "./participants-section";

const TITLE_MAX = 200;
const LOCATION_MAX = 300;

/** The shape the server sends back inside a 409 `CLASH_DETECTED`. A clash
 *  with an event the reader cannot see comes back `busy`, with no id and no
 *  title: the room is taken, and that is all this reader is told. */
type Clash = {
  calendar_event_id: string | null;
  title: string | null;
  start_at: string;
  end_at: string;
  location: string | null;
  busy?: boolean;
};

/** The form's own fields, so a server error lands under the field it names. */
type FieldKey = "title" | "type" | "location" | "start" | "end" | "description";
type FieldErrors = Partial<Record<FieldKey, string>>;

/** The API's field names, as the 422 `fields` map keys them. */
// @prose:keep identifiers mapping API field names to form keys; nothing here is rendered
const SERVER_FIELD: Record<string, FieldKey> = {
  title: "title",
  event_type: "type",
  location: "location",
  start_at: "start",
  end_at: "end",
  description: "description",
};

/** "must be at or after the start" reads as a sentence under a field. */
function asSentence(message: string): string {
  const text = tr(message.trim());
  if (!text) return text;
  const first = text.charAt(0).toUpperCase() + text.slice(1);
  return /[.!?]$/.test(first) ? first : `${first}.`;
}

/** The creator, or the guest marked organiser: what the server's
 *  `isEventOrganiser` decides, for a detail read from an older server that
 *  carries no `can_manage`. */
function isOrganiser(event: CalendarEvent, me: string | null): boolean {
  if (!me) return false;
  if (event.created_by === me) return true;
  return (event.participants ?? []).some((p) => p.user_id === me && p.is_organiser);
}

export function EventDialog({
  open,
  onClose,
  event,
  eventId: eventIdProp,
  defaultDay,
}: {
  open: boolean;
  onClose: () => void;
  /** The event to open, by id (a deep link has nothing more)... */
  eventId?: string | null;
  /** ...or by a list row. Only its id is used: the form reads the detail. */
  event?: CalendarEvent | null;
  /** `YYYY-MM-DD` when opened from a day cell. */
  defaultDay?: string | null;
}) {
  const toast = useToast();
  const { user } = useAuth();
  const me = user?.user_id ?? null;
  const create = useCreateEvent();
  const update = useUpdateEvent();
  const del = useDeleteEvent();
  const contextQ = useWorkspaceContext();
  const timeZone = contextQ.data?.timeZone;
  const [confirm, confirmDialog] = useConfirm();
  const eventId = eventIdProp ?? event?.calendar_event_id ?? null;
  const editing = !!eventId;
  const initialised = React.useRef<string | null>(null);
  // The detail read (guests, the three reminders, what this reader may do).
  // The row the caller passed carries none of them, so the form waits for it.
  const detailQ = useEvent(open && eventId ? eventId : null);
  const source = editing ? (detailQ.data ?? null) : null;
  const can = useCan("MOD-00A");
  const mayEdit = can("edit");
  const mayManage = !editing || (mayEdit && (source ? (source.can_manage ?? isOrganiser(source, me)) : false));
  const mayDelete = mayEdit && Boolean(source && (source.can_delete ?? isOrganiser(source, me)));
  const readOnly = editing && Boolean(source) && !mayManage;

  const [title, setTitle] = React.useState("");
  const [eventType, setEventType] = React.useState<string>("meeting");
  const [location, setLocation] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [startAt, setStartAt] = React.useState("");
  const [endAt, setEndAt] = React.useState("");
  const [allDay, setAllDay] = React.useState(false);
  // The up-to-three reminders of 13890, edited as rows rather than as the
  // single preset of 13810.
  const [reminders, setReminders] = React.useState<ReminderDraft[]>([]);
  const [repeatRule, setRepeatRule] = React.useState<string | null>(null);
  const [seriesScope, setSeriesScope] = React.useState<RepeatScope>("this");
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<FieldErrors>({});
  const [clashes, setClashes] = React.useState<Clash[]>([]);

  React.useEffect(() => {
    if (!open) {
      initialised.current = null;
      return;
    }
    if (!timeZone) return;
    // An opened event seeds from its detail read, never from the list row.
    if (editing && !source) return;
    const seed = source;
    const key = `${seed?.calendar_event_id ?? "new"}:${defaultDay ?? ""}:${timeZone}`;
    if (initialised.current === key) return;
    initialised.current = key;
    setTitle(seed?.title ?? "");
    setEventType(seed?.event_type ?? "meeting");
    setLocation(seed?.location ?? "");
    setDescription(seed?.description ?? "");
    setStartAt(
      seed
        ? tenantWallInput(seed.start_at, timeZone)
        : dayToInput(defaultDay, "09:00"),
    );
    setEndAt(
      seed
        ? tenantWallInput(seed.end_at, timeZone)
        : dayToInput(defaultDay, "10:00"),
    );
    setAllDay(seed?.all_day ?? false);
    setReminders(
      seed
        ? seed.reminders && seed.reminders.length
          ? toReminderDrafts(seed.reminders, timeZone)
          : fromLegacyReminder(seed.reminder_minutes, seed.remind_at, timeZone)
        : [],
    );
    setRepeatRule(seed?.recurrence_rule ?? null);
    setSeriesScope("this");
    setError(null);
    setFieldErrors({});
    setClashes([]);
  }, [defaultDay, editing, open, source, timeZone]);

  /** One hour after start, in the tenant wall-clock field's string shape. */
  function defaultEnd(start: string): string {
    return addWallMinutes(start, 60);
  }

  function buildInput(force = false): EventInput | { error: string } {
    const built = draftsToInput(reminders);
    if ("error" in built) return built;
    const input: EventInput = {
      title: title.trim(),
      event_type: eventType,
      location: location.trim() ? location.trim() : null,
      description: description.trim() ? description.trim() : null,
      start_at: startAt,
      end_at: endAt,
      all_day: allDay,
      // PR 3's list supersedes the 13810 pair server-side; an empty list
      // disarms. See the task dialog for the same payload contract.
      reminders: built.input,
      // On create, a one-off event omits recurrence_rule; on edit, an explicit
      // null disarms an existing series.
      recurrence_rule: repeatRule || (editing ? null : undefined),
      force,
    };
    // Only meaningful for a row that is one occurrence of a series; the server
    // ignores it otherwise.
    if (editing && source?.recurrence_series_id) input.series = seriesScope;
    return input;
  }

  /** A field's error, cleared as soon as the person edits that field. */
  function clearField(key: FieldKey) {
    if (fieldErrors[key]) setFieldErrors((f) => ({ ...f, [key]: undefined }));
  }

  async function submit(force = false) {
    setError(null);
    if (!title.trim()) {
      setFieldErrors({ title: tr("An event needs a title.") });
      return;
    }
    if (!startAt || !endAt) {
      setFieldErrors(
        !startAt ? { start: tr("Choose when it starts.") } : { end: tr("Choose when it ends.") },
      );
      return;
    }
    if (endAt < startAt) {
      setFieldErrors({ end: tr("The event has to end after it starts.") });
      return;
    }
    setFieldErrors({});
    const built = buildInput(force);
    if ("error" in built) {
      setError(built.error);
      return;
    }
    const input = built;
    try {
      if (editing && eventId)
        await update.mutateAsync({ id: eventId, input });
      else await create.mutateAsync(input);
      toast.success(editing ? tr("Event updated") : tr("Event added"));
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === "CLASH_DETECTED") {
        // Show what is already booked and let the user decide — see header.
        // The server puts `AppError.details` on the wire as `fields`, so the
        // rows are at `fields.clashes` and not at `fields` itself.
        const payload = err.fields as { clashes?: Clash[] } | undefined;
        const found = Array.isArray(payload?.clashes) ? payload.clashes : [];
        setClashes(found);
        // The server's sentence, said from its facts so that it reads in the
        // reader's language.
        setError(
          found.length
            ? tv(
                found.length === 1
                  ? "1 event is already booked at {{place}} during this time. Choose “Book it anyway” to keep both."
                  : "{{n}} events are already booked at {{place}} during this time. Choose “Book it anyway” to keep both.",
                { n: found.length, place: input.location ?? "" },
              )
            : tr(err.message),
        );
        return;
      }
      // A 422 names the fields it refused. Each lands under its own field as
      // a sentence; one the form does not show is said plainly in the
      // callout, never as "end_at: must be…".
      if (err instanceof ApiError && err.status === 422 && err.fields && typeof err.fields === "object") {
        const next: FieldErrors = {};
        const rest: string[] = [];
        for (const [name, value] of Object.entries(err.fields as Record<string, unknown>)) {
          const text = asSentence(Array.isArray(value) ? String(value[0] ?? "") : String(value ?? ""));
          if (!text) continue;
          const key = SERVER_FIELD[name.split(".")[0]];
          if (key) next[key] = text;
          else rest.push(text);
        }
        setFieldErrors(next);
        setError(rest.length ? rest.join(" ") : asSentence(err.message || tr("Check the fields below.")));
        return;
      }
      const message = errMsg(err);
      setError(message);
      toast.error(message);
    }
  }

  async function remove() {
    if (!eventId) return;
    // The body names the event, as the task's delete names the task (QA-6,
    // 08/12/2026): "this event" at the moment of commit asks the reader to
    // trust that the dialog behind the confirm is still the one they meant.
    // The SAVED title, not the form's: an unsaved edit is not what is deleted.
    const name = (source?.title || title).trim();
    const what = name ? tv("“{{title}}”", { title: name }) : tr("This event");
    const ok = await confirm({
      title: tr("Delete this event?"),
      body: source?.recurrence_series_id
        ? tv("{{what}} will be removed from the calendar. Occurrences already spawned stay in the history of their series.", { what })
        : tv("{{what}} will be removed from the calendar. This cannot be undone from here.", { what }),
      confirmLabel: tr("Delete Event"),
      cancelLabel: tr("Keep it"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await del.mutateAsync(eventId);
      toast.success(tr("Event deleted"));
      onClose();
    } catch (err) {
      toast.error(errMsg(err));
    }
  }

  const busy = create.isPending || update.isPending || del.isPending;
  // Seeded and ready to save: a new event at once, an opened one once its
  // detail has arrived (see the header).
  const ready = !editing || Boolean(source);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={!editing ? tr("New Event") : readOnly || !source ? tr("Event") : tr("Edit Event")}
      size="lg"
      footer={
        <>
          {mayDelete && (
            <Button
              variant="ghost"
              onClick={() => void remove()}
              disabled={busy}
              className="mr-auto text-destructive"
            >
              {tr("Delete")}
            </Button>
          )}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {readOnly ? tr("Close") : tr("Cancel")}
          </Button>
          {mayManage && (
            <Button
              onClick={() => void submit(false)}
              disabled={busy || !timeZone || !ready}
            >
              {editing ? tr("Save Changes") : tr("Add Event")}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {contextQ.isLoading && <LoadingRow label={tr("Loading the tenant clock…")} />}
        {editing && detailQ.isLoading && <LoadingRow label={tr("Loading the event…")} />}
        {editing && detailQ.error && (
          <ErrorState
            message={errMsg(detailQ.error)}
            action={
              <Button variant="outline" size="sm" onClick={() => void detailQ.refetch()}>
                {tr("Retry")}
              </Button>
            }
          />
        )}
        {contextQ.error && (
          <ErrorState
            message={tr(contextQ.error.message)}
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => void contextQ.refetch()}
              >
                {tr("Retry")}
              </Button>
            }
          />
        )}
        {confirmDialog}
        {error && (
          <Callout
            tone={clashes.length ? "warn" : "bad"}
            title={clashes.length ? tr("Something is already booked") : undefined}
          >
            {error}
          </Callout>
        )}

        {clashes.length > 0 && (
          <div className="space-y-2">
            <ul className="space-y-1 rounded-md border p-3 text-sm">
              {clashes.map((c, i) => (
                <li
                  key={c.calendar_event_id ?? `busy-${i}`}
                  className="flex flex-wrap gap-x-2"
                >
                  <span className="num">
                    {tv("{{start}} to {{end}}", {
                      start: tenantDateTimeFmt(c.start_at, timeZone ?? "Africa/Douala"),
                      end: tenantTimeFmt(c.end_at, timeZone ?? "Africa/Douala"),
                    })}
                  </span>
                  <span className="font-medium">{c.busy || !c.title ? tr("Busy") : c.title}</span>
                  {c.location && (
                    <span className="text-muted-foreground">{c.location}</span>
                  )}
                </li>
              ))}
            </ul>
            <Button
              variant="outline"
              onClick={() => void submit(true)}
              disabled={busy}
            >
              {tr("Book it anyway")}
            </Button>
          </div>
        )}

        {readOnly && source && (
          <>
            <EventSummary event={source} timeZone={timeZone ?? "Africa/Douala"} />
            <ParticipantsSection event={source} canManage={false} />
          </>
        )}

        {ready && !readOnly && (
        <>
        <Field label={tr("Title")} required htmlFor="event-title" error={fieldErrors.title}>
          <Input
            id="event-title"
            value={title}
            maxLength={TITLE_MAX}
            onChange={(e) => {
              setTitle(e.target.value);
              clearField("title");
              if (error && !clashes.length) setError(null);
            }}
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Type")} htmlFor="event-type" error={fieldErrors.type}>
            <Select
              id="event-type"
              value={eventType}
              onChange={(e) => {
                setEventType(e.target.value);
                clearField("type");
              }}
            >
              {/* A type written by another client that is not in the list still
                  has to be selectable, or editing would silently change it. */}
              {!EVENT_TYPE_OPTIONS.includes(
                eventType as (typeof EVENT_TYPE_OPTIONS)[number],
              ) && <option value={eventType}>{humanizeType(eventType)}</option>}
              {EVENT_TYPE_OPTIONS.map((t) => (
                <option key={t} value={t}>
                  {humanizeType(t)}
                </option>
              ))}
            </Select>
          </Field>

          <Field
            label={tr("Where")}
            htmlFor="event-location"
            about={tr("Booking a place that is already taken at that time shows what is there before it saves.")}
            error={fieldErrors.location}
          >
            <Input
              id="event-location"
              value={location}
              maxLength={LOCATION_MAX}
              onChange={(e) => {
                setLocation(e.target.value);
                clearField("location");
              }}
            />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={trc("Starts", "event")} required htmlFor="event-start" error={fieldErrors.start}>
            <DateTimeField
              id="event-start"
              value={startAt}
              onChange={(v) => {
                setStartAt(v);
                clearField("start");
                // Only fill an end the user has not chosen. Overwriting one
                // they typed would be the form arguing with them.
                if (!endAt && v) setEndAt(defaultEnd(v));
              }}
            />
          </Field>

          <Field label={tr("Ends")} required htmlFor="event-end" error={fieldErrors.end}>
            <DateTimeField
              id="event-end"
              value={endAt}
              onChange={(v) => {
                setEndAt(v);
                clearField("end");
              }}
            />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <RemindersField
            rows={reminders}
            onChange={setReminders}
            recurring={Boolean(repeatRule) || Boolean(source?.recurrence_series_id)}
            idPrefix="event"
          />

          <div className="flex items-end">
            <Checkbox
              checked={allDay}
              onCheckedChange={(v) => {
                setAllDay(v);
                const day = startAt.slice(0, 10);
                if (!day) return;
                if (v) {
                  // An all-day event spans the day; leaving 09:00-10:00 stored
                  // would make the grid draw it as a one-hour appointment. A
                  // multi-day end keeps its own day.
                  const endDay = endAt.slice(0, 10);
                  setStartAt(`${day}T00:00`);
                  setEndAt(`${endDay && endDay > day ? endDay : day}T23:59`);
                } else if (startAt.endsWith("T00:00")) {
                  // Unticked: the midnight-to-23:59 span is not a time anybody
                  // chose, so offer the ordinary hour on the same day instead.
                  setStartAt(`${day}T09:00`);
                  setEndAt(`${day}T10:00`);
                }
                clearField("start");
                clearField("end");
              }}
              label={tr("All day")}
            />
          </div>
        </div>

        {/* Who is coming: the participants live on the SAVED event, so this
            section answers only in edit mode; a brand-new event gains invitees
            the moment it exists, and offering the editor here would write
            invitations against an id that is not yet one. */}
        {editing && source && (
          <ParticipantsSection event={source} canManage={mayManage} />
        )}

        <RepeatField
          idPrefix="event"
          value={repeatRule}
          dueIso={startAt || null}
          onChange={setRepeatRule}
        />

        {editing && source?.recurrence_series_id && (
          <Field label={tr("Apply Changes To")} htmlFor="event-series-scope">
            <Select
              id="event-series-scope"
              value={seriesScope}
              onChange={(e) => setSeriesScope(e.target.value as RepeatScope)}
            >
              <option value="this">{tr("Just this one")}</option>
              <option value="series">{tr("This and future occurrences")}</option>
            </Select>
          </Field>
        )}

        <Field label={tr("Notes")} htmlFor="event-description" error={fieldErrors.description}>
          <Textarea
            id="event-description"
            value={description}
            rows={3}
            maxLength={2000}
            onChange={(e) => {
              setDescription(e.target.value);
              clearField("description");
            }}
          />
        </Field>
        </>
        )}
      </div>
    </Dialog>
  );
}

/**
 * The event as someone who may not change it reads it: what, when, where,
 * who organised it and any notes. Plain text rather than a disabled form, so
 * nothing on screen looks like it is waiting to be filled in.
 */
function EventSummary({ event, timeZone }: { event: CalendarEvent; timeZone: string }) {
  const sameDay = tenantDay(event.start_at, timeZone) === tenantDay(event.end_at, timeZone);
  const days = (start: string, end: string) => trc("{{start}} to {{end}}", "days", { start, end });
  const when = event.all_day
    ? tv("{{when}}, all day", {
        when: sameDay
          ? dayFmt(event.start_at, timeZone)
          : days(dayFmt(event.start_at, timeZone), dayFmt(event.end_at, timeZone)),
      })
    : sameDay
      ? tv("{{start}} to {{end}}", { start: tenantDateTimeFmt(event.start_at, timeZone), end: tenantTimeFmt(event.end_at, timeZone) })
      : days(tenantDateTimeFmt(event.start_at, timeZone), tenantDateTimeFmt(event.end_at, timeZone));
  const repeats = describeRule(event.recurrence_rule);
  const rows: [string, React.ReactNode][] = [
    [tr("Title"), <span className="font-medium">{event.title}</span>],
    [tr("Type"), humanizeType(event.event_type)],
    [tr("When"), <span className="num">{when}</span>],
  ];
  if (repeats) rows.push([tr("Repeats"), repeats]);
  if (event.location) rows.push([tr("Where"), event.location]);
  if (event.created_by_name) rows.push([tr("Organiser"), event.created_by_name]);
  if (event.description) rows.push([tr("Notes"), <span className="whitespace-pre-line">{event.description}</span>]);
  return (
    <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[7rem_1fr]">
      {rows.map(([label, value]) => (
        <React.Fragment key={label}>
          <dt className="micro sm:pt-0.5">{label}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

/** "Tue 15 Sep 2026" on the tenant's clock, day first. */
function dayFmt(value: string, timeZone: string): string {
  return firstDay(
    new Intl.DateTimeFormat(dateLocale(), {
      timeZone,
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(new Date(value)),
  );
}

/** A tenant-local day cell's `YYYY-MM-DD` plus a time of day. */
function dayToInput(day: string | null | undefined, time: string): string {
  return day ? `${day}T${time}` : "";
}
