/**
 * The blockage box (13975) — "I am blocked, and here is why", on the task panel.
 *
 * ── HIDDEN UNTIL TRUE ──────────────────────────────────────────────────────
 *
 * A task with no hold shows ONE affordance: `Add Blockage`. Nothing about
 * blockages occupies the panel until somebody has one, because a permanent
 * "blockage" chrome on every task teaches people to skip over it — the same
 * reason a fire extinguisher is behind a door and not on the table. With a
 * live hold, the section becomes a COLLAPSED header (pill + the note's first
 * line + since when): the fact is visible at a glance, the detail is one tap
 * away, and a panel holding a five-line hold story still fits on a phone.
 * Opened, the header drops the note and the date, because both are printed in
 * full right under it: the same words twice read as a glitch, not a summary.
 *
 * ── THE EXPLAINER IS SAID ONCE, BEHIND THE ⓘ ──────────────────────────────
 *
 * The coaching sentence (register it: it counts for your review even when
 * the task is overdue, and the due date moves when you resolve it) sits
 * behind the house `<InfoHint>` beside the Add Blockage button. It used to be
 * a hand-rolled hover tooltip AND a paragraph printed again in the composer:
 * the same words twice, one copy of which a phone could not reach.
 *
 * ── RESOLVE MOVES THE DUE DATE ─────────────────────────────────────────────
 *
 * The Resolve button closes the hold and the server moves an open task's due
 * date forward by exactly the blocked duration. The confirmation says so in
 * words before the click, because a deadline that moves without warning is a
 * surprise, and a surprise in a logistics ERP is a phone call.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/ui/info-hint";
import { Pill } from "@/components/ui/pill";
import { Input } from "@/components/ui/input";
import { DateTimeField } from "@/components/ui/datetime-field";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { Field } from "@/components/ui/modal";
import { SearchSelect, type Row } from "@/components/ui/search-select";
import { useAuth } from "@/app/auth/auth-context";
import { ASSIGNEES_PATH, assigneeLabel, toAssignee } from "../assignees";
import { cn } from "@/lib/cn";
import { errMsg } from "@/lib/use-resource";
import { dateTimeFmt } from "@/lib/format";
import { tn, tr, trc, tv } from "@/lib/i18n";
import { listChannels, type Channel } from "@/lib/smartcomm-api";
import type { Audience, Task } from "../api";
import { useRaiseBlockage, useResolveBlockage } from "../hooks";

/** "this file" only when there IS a file: a task with none is not one. */
const explainer = (onFile: boolean) =>
  tr(
    onFile
      ? "Are you blocked in the execution of this file? Register the blockage: it counts for your performance review even when the task is overdue, and resolving it moves the due date by the time you were blocked."
      : "Are you blocked in the execution of this task? Register the blockage: it counts for your performance review even when the task is overdue, and resolving it moves the due date by the time you were blocked.",
  );

/** "2 days 4 hours", "3 hours", "20 minutes": how long a hold moved the due date. */
function humanDuration(seconds: number): string {
  const inDays = (n: number) => tn(n, "{{n}} day", "{{n}} days");
  const inHours = (n: number) => tn(n, "{{n}} hour", "{{n}} hours");
  const inMinutes = (n: number) => tn(n, "{{n}} minute", "{{n}} minutes");
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  if (days) return hours ? `${inDays(days)} ${inHours(hours)}` : inDays(days);
  if (hours) return minutes ? `${inHours(hours)} ${inMinutes(minutes)}` : inHours(hours);
  return inMinutes(minutes);
}

type Person = { user_id: string; name: string };
type ChannelPick = { group_id: string; name: string };

const personKey = (row: Row) => String(row.user_id);
const personLabel = (row: Row) => assigneeLabel(toAssignee(row));

export function BlockageSection({
  task,
  audience,
  readOnly = false,
  timeZone,
}: {
  task: Task;
  audience?: Audience;
  /** No `edit` grant: the hold is shown, the Add and Resolve buttons are not. */
  readOnly?: boolean;
  /** The tenant's clock, so every time here reads as the business reads it. */
  timeZone?: string;
}) {
  const toast = useToast();
  const { user } = useAuth();
  const me = user?.user_id ?? null;
  const raise = useRaiseBlockage();
  const resolve = useResolveBlockage();

  const active = task.blockage ?? null;
  const history = (task.blockages ?? []).filter((b) => b.resolved_at);
  const closed = task.status === "DONE" || task.status === "CANCELLED";

  const [composing, setComposing] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);
  const [resolving, setResolving] = React.useState(false);
  const fmt = (value: string | null | undefined) => dateTimeFmt(value, timeZone);

  const [note, setNote] = React.useState("");
  const [eta, setEta] = React.useState("");
  const [people, setPeople] = React.useState<Person[]>([]);
  const [channels, setChannels] = React.useState<ChannelPick[]>([]);
  const [resolveNote, setResolveNote] = React.useState("");

  // The raiser is never offered to "Tell someone": the server drops the caller
  // from `notify_user_ids` (you do not notify yourself of your own hold), so a
  // chip with your name on it promised a message that never went (QA-8,
  // 08/12/2026). Stable, because the search refetches when its filter changes.
  const notMe = React.useCallback((row: Row) => String(row.user_id) !== me, [me]);

  // The raiser's SmartComm groups, loaded only when the composer opens: a
  // panel render must not cost a comms round trip nobody asked for.
  const [groupOptions, setGroupOptions] = React.useState<ChannelPick[]>([]);
  React.useEffect(() => {
    if (!composing) return;
    let live = true;
    listChannels()
      .then((list) => {
        if (!live) return;
        setGroupOptions(
          (list || [])
            .filter((c: Channel) => c.kind !== "DIRECT")
            .map((c: Channel) => ({ group_id: c.group_id, name: c.name })),
        );
      })
      .catch((err) => {
        // Class E (degraded read): the channel chooser is a courtesy on top of
        // the raise, so its absence hides the chooser rather than blocking the
        // hold — but a read that failed is visible to us, not swallowed.
        console.warn("[workspace] blockage composer: channel list unavailable", err);
        setGroupOptions([]);
      });
    return () => {
      live = false;
    };
  }, [composing]);

  if (!active && history.length === 0 && (closed || readOnly)) return null;

  const submitRaise = async () => {
    const trimmed = note.trim();
    if (!trimmed) {
      toast.error(tr("Say what is blocking the work. A blockage with no note is a badge with nothing behind it."));
      return;
    }
    try {
      const res = await raise.mutateAsync({
        taskId: task.task_id,
        note: trimmed,
        estimatedResolveAt: eta || null,
        notifyUserIds: people.length ? people.map((p) => p.user_id) : undefined,
        channelIds: channels.length ? channels.map((c) => c.group_id) : undefined,
        audience,
      });
      toast.success(
        res.chat_posted === false
          ? // Chat is real in both modes, so a TEST blockage posts nothing to it.
            tr("Blockage registered. In TEST, people are told by notification and nothing is posted to chat.")
          : res.notified > 0
          ? [
              tr("Blockage registered."),
              tn(
                res.notified,
                "1 person told by notification and SmartComm.",
                "{{n}} people told by notification and SmartComm.",
              ),
              res.channels_posted.length
                ? tn(res.channels_posted.length, "Posted to 1 channel.", "Posted to {{n}} channels.")
                : "",
            ].filter(Boolean).join(" ")
          : tr("Blockage registered. The task now carries the hold."),
      );
      setComposing(false);
      setNote("");
      setEta("");
      setPeople([]);
      setChannels([]);
    } catch (err) {
      toast.error(errMsg(err) || tr("Could not register the blockage"));
    }
  };

  const submitResolve = async () => {
    if (!active) return;
    try {
      const res = await resolve.mutateAsync({
        taskId: task.task_id,
        blockageId: active.task_blockage_id,
        resolveNote: resolveNote.trim() || null,
        audience,
      });
      toast.success(
        res.new_due_at
          ? tv("Blockage resolved. The due date moved to {{date}} by the blocked time.", { date: fmt(res.new_due_at) })
          : tr("Blockage resolved. The task is unblocked."),
      );
      setResolving(false);
      setResolveNote("");
      setExpanded(false);
    } catch (err) {
      toast.error(errMsg(err) || tr("Could not resolve the blockage"));
    }
  };

  return (
    <section aria-labelledby={`blockages-${task.task_id}`} className="space-y-2 rounded-lg border border-border p-3">
      {/* A visible heading, because the Blocked callout above sends the reader
          to "Blockages below": a section it names has to be findable by name. */}
      <div className="flex items-center gap-1">
        <h3 id={`blockages-${task.task_id}`} className="text-sm font-medium">
          {tr("Blockages")}
        </h3>
        {!active && !closed && !readOnly && (
          <InfoHint label={tr("About blockages")}>{explainer(Boolean(task.dossier_id))}</InfoHint>
        )}
      </div>
      {active ? (
        <>
          {/* THE COLLAPSED HEADER: the fact at a glance, the story one tap away.
              The note asks for 10rem before it shares its line, so in a narrow
              panel the caption wraps under it instead of starving it to "W."
              (08/12/2026). Opened, the header is only the pill and Collapse:
              the note and the date are printed in full just below it. */}
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-left"
          >
            <Pill tone="warn" className="shrink-0">
              {trc("Blocked", "task")}
            </Pill>
            {!expanded && <span className="min-w-0 grow basis-40 truncate text-sm">{active.note}</span>}
            <span className={cn("micro shrink-0 text-muted-foreground", expanded && "ml-auto")}>
              {expanded ? tr("Collapse") : tv("Expand · since {{date}}", { date: fmt(active.raised_at) })}
            </span>
          </button>

          {expanded && (
            <div className="space-y-3">
              <p className="whitespace-pre-wrap text-sm">{active.note}</p>
              <p className="micro text-muted-foreground">
                {trc("Raised by {{name}}", "blockage", { name: active.raised_by_name || tr("someone") })} · {fmt(active.raised_at)}
                {active.estimated_resolve_at && (
                  <>
                    {" · "}
                    {tv("expected to clear {{date}}", { date: fmt(active.estimated_resolve_at) })}
                    {new Date(active.estimated_resolve_at).getTime() < Date.now() && ` ${tr("(forecast passed)")}`}
                  </>
                )}
              </p>

              {!closed && !readOnly &&
                (resolving ? (
                  <div className="space-y-2 rounded-md border border-border p-2">
                    <p className="text-sm">
                      {tv("Resolving moves the due date forward by the time you were blocked (since {{date}}).", {
                        date: fmt(active.raised_at),
                      })}
                    </p>
                    <Input
                      value={resolveNote}
                      onChange={(e) => setResolveNote(e.target.value)}
                      placeholder={tr("Optional: network restored at Douala customs")}
                      aria-label={tr("Resolution note")}
                    />
                    <div className="flex gap-2">
                      <Button size="sm" onClick={submitResolve} disabled={resolve.isPending}>
                        {tr("Resolve Blockage")}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setResolving(false)}>
                        {tr("Cancel")}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => setResolving(true)}>
                    {tr("Resolve Blockage")}
                  </Button>
                ))}
            </div>
          )}
        </>
      ) : (
        !closed && !readOnly && !composing && (
          <Button size="sm" variant="outline" onClick={() => setComposing(true)}>
            {tr("Add Blockage")}
          </Button>
        )
      )}

      {composing && !active && (
        <div className="space-y-2 rounded-md border border-border p-2">
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={tr("Held at customs, network down since Tuesday")}
            aria-label={tr("Blockage note")}
            rows={2}
          />
          {/* The house DateTimeField, not a native `datetime-local`: the
              native control renders its DATE part in the OS locale, and this
              corridor reads day-first — the date-format gate enforces it. */}
          <label htmlFor="blockage-eta" className="micro text-muted-foreground">
            {tr("Expected to clear by (optional)")}
          </label>
          <DateTimeField id="blockage-eta" value={eta} onChange={setEta} />
          <div className="space-y-1">
            <p className="micro text-muted-foreground">
              {tr("Tell someone (they get a forced notification and a SmartComm message):")}
            </p>
            {/* The assignee lookup (active logins), not `/employees`, which
                needs HR's grant and answered 403 to Operations (item 44).
                The search itself rather than `AssigneePicker`, because this
                one list leaves the reader out (see `notMe`). */}
            <Field label={tr("Add Person")} htmlFor="blockage-notify">
              <SearchSelect
                id="blockage-notify"
                path={ASSIGNEES_PATH}
                label={tr("Add Person")}
                getKey={personKey}
                getLabel={personLabel}
                filter={notMe}
                onSelect={(row) => {
                  const a = toAssignee(row);
                  if (a.user_id === me) return;
                  setPeople((prev) =>
                    prev.some((p) => p.user_id === a.user_id)
                      ? prev
                      : [...prev, { user_id: a.user_id, name: assigneeLabel(a) }],
                  );
                }}
              />
            </Field>
            {people.map((p) => (
              <span key={p.user_id} className="mr-1 inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs">
                {p.name}
                <button type="button" aria-label={tv("Remove {{name}}", { name: p.name })} onClick={() => setPeople((prev) => prev.filter((x) => x.user_id !== p.user_id))}>
                  ×
                </button>
              </span>
            ))}
          </div>
          {groupOptions.length > 0 && (
            <div className="space-y-1">
              <p className="micro text-muted-foreground">{tr("Post to a SmartComm channel:")}</p>
              {groupOptions
                .filter((g) => !channels.some((c) => c.group_id === g.group_id))
                .slice(0, 8)
                .map((g) => (
                  <button
                    key={g.group_id}
                    type="button"
                    className="mr-1 rounded-full border border-border px-2 py-0.5 text-xs"
                    onClick={() => setChannels((prev) => [...prev, g])}
                  >
                    + {g.name}
                  </button>
                ))}
              {channels.map((c) => (
                <span key={c.group_id} className="mr-1 inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs">
                  {c.name}
                  <button type="button" aria-label={tv("Remove {{name}}", { name: c.name })} onClick={() => setChannels((prev) => prev.filter((x) => x.group_id !== c.group_id))}>
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={submitRaise} disabled={raise.isPending}>
              {tr("Register Blockage")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setComposing(false)}>
              {tr("Cancel")}
            </Button>
          </div>
        </div>
      )}

      {history.length > 0 && (
        <details className="text-sm">
          <summary className="micro cursor-pointer text-muted-foreground">
            {tv("Past blockages ({{n}})", { n: history.length })}
          </summary>
          <ul className="mt-1 space-y-1">
            {history.map((b) => (
              <li key={b.task_blockage_id} className="rounded-md border border-border p-2">
                <p className="text-sm">{b.note}</p>
                <p className="micro text-muted-foreground">
                  {fmt(b.raised_at)}
                  {b.resolved_at ? ` → ${fmt(b.resolved_at)}` : ""}
                  {b.due_shift_seconds ? ` · ${tv("due date moved by {{time}}", { time: humanDuration(b.due_shift_seconds) })}` : ""}
                  {b.resolved_by_name ? ` · ${tv("resolved by {{name}}", { name: b.resolved_by_name })}` : ""}
                </p>
                {b.resolve_note && <p className="text-xs text-muted-foreground">{b.resolve_note}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
