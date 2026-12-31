/**
 * What somebody was asked to read (Ask to Read): the list over the Learning shelf,
 * and the line over the page being read, with Mark as Read.
 */
import * as React from "react";
import { tn, tr, trc, tv } from "@/lib/i18n";
import { dateFmt, todayISO } from "@/lib/format";
import { errMsg } from "@/lib/use-resource";
import { nameOf, type ReferenceDocument } from "@/lib/reference-api";
import { pagesWords, readingAsksApi, type ToRead } from "@/lib/reading-asks-api";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { useToast } from "@/components/ui/toast";

const late = (a: ToRead) => a.due_on < todayISO();

/** "Awa asked you to read pages 12 to 15 by 05/01/2027." */
function askedWords(a: ToRead): string {
  const by = dateFmt(a.due_on);
  const name = a.asked_by_name || tr("Your manager");
  if (a.again) return tv("{{name}} asks you to read this new edition by {{date}}.", { name, date: by });
  if (!a.page_from) return tv("{{name}} asks you to read this text by {{date}}.", { name, date: by });
  if (a.page_to === a.page_from) return tv("{{name}} asks you to read page {{n}} by {{date}}.", { name, n: a.page_from, date: by });
  return tv("{{name}} asks you to read pages {{from}} to {{to}} by {{date}}.", { name, from: a.page_from, to: a.page_to ?? a.page_from, date: by });
}

/** Over the page being read. */
export function ReadingAsk({ ask, onRead }: { ask: ToRead; onRead: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  const mark = async () => {
    setBusy(true);
    try {
      await readingAsksApi.read(ask.request_id);
      toast.success(tr("Marked as read."));
      onRead();
    } catch (e) {
      toast.error(errMsg(e));
      setBusy(false);
    }
  };
  return (
    <div role="region" aria-label={tr("Asked to Read")} className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b bg-card px-4 py-2 text-sm">
      <div className="min-w-0 flex-1 basis-64">
        <p>
          {askedWords(ask)}
          {late(ask) && <Pill tone="bad" className="ml-2">{tr("Late")}</Pill>}
        </p>
        {ask.note && <p className="mt-0.5 line-clamp-3 whitespace-pre-line text-muted-foreground">{ask.note}</p>}
      </div>
      {/* @access:open whoever was asked marks their own reading, and nobody else can */}
      <Button size="sm" onClick={() => void mark()} loading={busy}>{tr("Mark as Read")}</Button>
    </div>
  );
}

const FIRST = 3;

/** Over the shelf: each opens the text at its page. */
export function ToReadList({ rows, onOpen }: { rows: { ask: ToRead; doc: ReferenceDocument }[]; onOpen: (ask: ToRead, doc: ReferenceDocument) => void }) {
  const [all, setAll] = React.useState(false);
  if (!rows.length) return null;
  return (
    <section aria-labelledby="to-read" className="mb-3 rounded-lg border bg-card">
      <h2 id="to-read" className="px-4 pt-3 text-sm font-semibold">{tr("To Read")}</h2>
      <ul className="divide-y">
        {(all ? rows : rows.slice(0, FIRST)).map(({ ask, doc }) => (
          <li key={ask.request_id} className="flex items-center gap-3 px-4 py-2.5">
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium leading-snug">{nameOf(doc)}</p>
              <p className="text-muted-foreground">
                {[pagesWords(ask), tv("By {{date}}", { date: dateFmt(ask.due_on) }), ask.asked_by_name].filter(Boolean).join(" · ")}
              </p>
            </div>
            {late(ask) && <Pill tone="bad">{tr("Late")}</Pill>}
            <Button size="sm" variant="outline" onClick={() => onOpen(ask, doc)} aria-label={tv("Read {{name}}", { name: nameOf(doc) })}>{trc("Read", "action")}</Button>
          </li>
        ))}
      </ul>
      {rows.length > FIRST && !all && (
        <button type="button" className="min-h-11 w-full border-t px-4 text-left text-sm text-primary-ink hover:bg-muted" onClick={() => setAll(true)}>
          {tn(rows.length - FIRST, "Show {{n}} More", "Show {{n}} More")}
        </button>
      )}
    </section>
  );
}
