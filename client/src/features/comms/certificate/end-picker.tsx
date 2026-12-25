/**
 * One end of the conversation to certify: a date and time, the messages of
 * that day under it, and the one picked. Typing a time picks the message at
 * that time; picking a message sets the time.
 *
 * The messages are native radios, so the arrow keys move along them and a
 * screen reader says "3 of 9".
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { dateFmt, timeFmt } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { messagesOfDay, sourceKey, type CertificateSource, type PickMessage } from "@/lib/certificate-api";
import { Button } from "@/components/ui/button";
import { DateTimeField } from "@/components/ui/datetime-field";
import { INDEX_ROW_IDLE, INDEX_ROW_OPEN } from "@/components/ui/index-row";
import { Field } from "@/components/ui/modal";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { dayBounds, dayOf, endOfDay, messageAt, startOfDay, toFieldValue, type End, type Side } from "./period";

/** What a message with no words of its own is, in the list. */
function wordsOf(m: PickMessage): string {
  if (m.deleted) return tr("Deleted message");
  if (m.text) return m.text;
  if (m.has_location) return tr("Location shared");
  const f = m.files[0];
  if (!f) return tr("Message without text");
  if (f.kind === "VOICE") return tr("Voice note");
  if (f.kind === "IMAGE") return tr("Photo");
  if (f.kind === "VIDEO") return tr("Video");
  return f.name || tr("Attachment");
}

export function EndPicker({
  side,
  source,
  end,
  onChange,
}: {
  side: Side;
  source: CertificateSource;
  end: End;
  onChange: (next: End) => void;
}) {
  const name = React.useId();
  const listRef = React.useRef<HTMLDivElement>(null);
  // The day last asked for, kept while the date is being retyped. Read in the
  // same render as the value, never a render later: with the old day's messages
  // still in hand, the new time would pick one of them.
  const lastValue = React.useRef(end.value);
  if (end.value) lastValue.current = end.value;
  const day = lastValue.current;
  // A day with more messages than one page starts at the time asked for.
  const [crowded, setCrowded] = React.useState<string | null>(null);
  const isCrowded = crowded === dayOf(day);
  const from = isCrowded ? day : dayOf(day);

  const list = useResource(async () => {
    const { since, until } = dayBounds(day);
    const start = isCrowded ? new Date(day).toISOString() : since;
    return { from, ...(await messagesOfDay(source, start, until)) };
  }, [sourceKey(source), from]);
  const data = list.data && list.data.from === from ? list.data : null;

  /* Nothing picked yet for this day: the message at the time in the field. */
  React.useEffect(() => {
    if (!data) return;
    if (data.more && !isCrowded) setCrowded(dayOf(day));
    if (end.message || !end.value) return;
    const hit = messageAt(data.messages, end.value, side);
    if (hit) onChange({ value: end.value, message: hit });
    // `onChange` is the dialog's own setter; the end and the day are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, end.message, end.value, side]);

  const picked = end.message?.message_id || null;
  React.useEffect(() => {
    const row = picked ? listRef.current?.querySelector<HTMLElement>(`[data-message="${picked}"]`) : null;
    const box = listRef.current;
    // Inside the list only: `scrollIntoView` would move the whole dialog. The
    // list is `relative`, so a row's offsetTop is already measured from it.
    if (row && box) box.scrollTop = row.offsetTop - box.clientHeight / 2 + row.clientHeight / 2;
  }, [picked, data]);

  const go = (iso: string) =>
    onChange({ value: side === "start" ? startOfDay(toFieldValue(iso)) : endOfDay(toFieldValue(iso)), message: null });

  return (
    <section className="min-w-0 space-y-3">
      <Field label={side === "start" ? tr("Start Date and Time") : tr("End Date and Time")}>
        <DateTimeField value={end.value} onChange={(value) => onChange({ value, message: value ? null : end.message })} />
      </Field>
      <div
        ref={listRef}
        role="radiogroup"
        aria-label={side === "start" ? tr("First message") : tr("Last message")}
        className="relative max-h-56 min-h-24 overflow-y-auto rounded-lg border border-border bg-background sm:h-72 sm:max-h-none"
      >
        {list.error ? (
          <div className="p-3">
            <ErrorState message={list.error} />
          </div>
        ) : !data ? (
          <LoadingRow label={tr("Loading the messages of this day…")} />
        ) : !data.messages.length ? (
          <div className="space-y-3 p-3">
            <EmptyState title={tr("No messages on this day")} />
            <div className="flex flex-wrap justify-center gap-2">
              {data.nearest_before && (
                <Button size="sm" variant="outline" icon={null} onClick={() => go(data.nearest_before as string)}>
                  {tv("Go to {{date}}", { date: dateFmt(data.nearest_before) })}
                </Button>
              )}
              {data.nearest_after && (
                <Button size="sm" variant="outline" icon={null} onClick={() => go(data.nearest_after as string)}>
                  {tv("Go to {{date}}", { date: dateFmt(data.nearest_after) })}
                </Button>
              )}
            </div>
          </div>
        ) : (
          data.messages.map((m) => {
            const on = m.message_id === picked;
            return (
              <label
                key={m.message_id}
                data-message={m.message_id}
                className={cn(
                  "relative m-1 before:content-none flex cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                  on ? INDEX_ROW_OPEN : INDEX_ROW_IDLE,
                )}
              >
                <input
                  type="radio"
                  name={name}
                  checked={on}
                  onChange={() => onChange({ value: toFieldValue(m.created_at), message: m })}
                  className="sr-only"
                />
                {/* The circle every radio in the app draws (ui/checkbox.tsx); the input above keeps the keyboard. */}
                <span
                  aria-hidden
                  className={cn(
                    "mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border bg-background",
                    on ? "border-primary" : "border-input",
                  )}
                >
                  {on ? <span className="block h-2 w-2 rounded-full bg-primary" /> : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="truncate font-medium">{m.author || tr("Someone")}</span>
                    <span className="num shrink-0 text-xs text-muted-foreground">{timeFmt(m.created_at)}</span>
                  </span>
                  <span className={cn("line-clamp-2 break-words text-muted-foreground", m.deleted && "italic")}>
                    {wordsOf(m)}
                  </span>
                </span>
              </label>
            );
          })
        )}
      </div>
      {data?.more ? (
        <p className="text-xs text-muted-foreground">
          {tr("This day has more messages than the list can show. Enter a later time to see the next ones.")}
        </p>
      ) : null}
    </section>
  );
}
