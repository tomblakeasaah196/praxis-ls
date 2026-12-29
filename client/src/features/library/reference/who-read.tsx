/**
 * Who has read what was asked (Ask to Read), for whoever asked and for whoever runs
 * Training: beside one text, and for all of them in a window.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { localName, tr, tv } from "@/lib/i18n";
import { dateFmt, todayISO } from "@/lib/format";
import { errMsg, useResource } from "@/lib/use-resource";
import type { ReferenceDocument } from "@/lib/reference-api";
import { pagesWords, readingAsksApi, wholeText, type Asked } from "@/lib/reading-asks-api";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Pill } from "@/components/ui/pill";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";

const titleOf = (a: Asked) => localName(a.title_en, a.title_fr) || a.title_en || a.title_fr || "";

function AskRow({ ask, named, open, onStop }: { ask: Asked; named: boolean; open: boolean; onStop: (a: Asked) => void }) {
  const [shown, setShown] = React.useState(open);
  const read = ask.people.filter((p) => p.read_at).length;
  const total = ask.people.length;
  const over = Boolean(ask.replaced_at);
  const late = !over && read < total && ask.due_on < todayISO();
  const listId = `who-read-${ask.request_id}`;
  return (
    <li className="space-y-2 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="min-w-0 flex-1 basis-48 font-medium leading-snug">{named ? titleOf(ask) : pagesWords(ask) || wholeText()}</p>
        {ask.again && !over && <Pill tone="blue">{tr("New Edition")}</Pill>}
        {over && <Pill>{tr("Replaced")}</Pill>}
        {late && <Pill tone="bad">{tr("Late")}</Pill>}
      </div>
      <p className="text-muted-foreground">
        {[named ? pagesWords(ask) : "", tv("By {{date}}", { date: dateFmt(ask.due_on) }), ask.asked_by_name ? tv("Asked by {{name}}", { name: ask.asked_by_name }) : ""].filter(Boolean).join(" · ")}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div aria-hidden className="h-1.5 min-w-24 flex-1 overflow-hidden rounded-full bg-border">
          <div className={cn("h-full rounded-full", read === total ? "bg-[rgb(var(--ok))]" : "bg-primary")} style={{ width: `${total ? (read / total) * 100 : 0}%` }} />
        </div>
        <button type="button" className="min-h-9 text-primary-ink hover:underline" aria-expanded={shown} aria-controls={listId} onClick={() => setShown(!shown)}>
          {read === total ? tr("Everyone has read it") : tv("{{n}} of {{total}} have read it", { n: read, total })}
        </button>
      </div>
      {shown && (
        <ul id={listId} className="divide-y rounded-lg border">
          {ask.people.map((p) => (
            <li key={p.user_id} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="min-w-0 truncate">{p.name}</span>
              {p.read_at ? <Pill tone="ok">{tv("Read {{date}}", { date: dateFmt(p.read_at) })}</Pill> : <Pill tone={late ? "bad" : "mute"}>{tr("Not Read Yet")}</Pill>}
            </li>
          ))}
        </ul>
      )}
      {shown && !over && read < total && (
        <Button size="sm" variant="ghost" onClick={() => onStop(ask)}>{tr("Stop Asking")}</Button>
      )}
    </li>
  );
}

/** Asks and who has read them. `about`: one text; without it, all of them, each named. */
export function AskedList({ about, focus = null, empty, onChange }: {
  about?: ReferenceDocument;
  /** The ask a link opened: its people are shown. */
  focus?: string | null;
  empty: React.ReactNode;
  onChange?: () => void;
}) {
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const asks = useResource(() => readingAsksApi.asked(about && { scope: about.scope, document_id: about.document_id }), [about?.document_id], { fresh: true });
  const stop = async (a: Asked) => {
    const ok = await confirm({
      title: tr("Stop asking them to read this?"),
      body: (
        <div className="space-y-2">
          <p>{titleOf(a)}</p>
          <p>{tr("The task leaves the list of everyone who has not read it yet. This cannot be undone, but you can ask again.")}</p>
        </div>
      ),
      confirmLabel: tr("Stop Asking"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await readingAsksApi.stop(a.request_id);
      asks.reload();
      onChange?.();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  if (asks.error) return <ErrorState message={asks.error} />;
  if (!asks.data) return <LoadingRow label={tr("Loading…")} />;
  if (!asks.data.length) return <>{empty}</>;
  // The one a link opened comes first.
  const rows = focus ? [...asks.data].sort((a, b) => Number(b.request_id === focus) - Number(a.request_id === focus)) : asks.data;
  return (
    <>
      <ul className="divide-y rounded-lg border">
        {rows.map((a) => <AskRow key={a.request_id} ask={a} named={!about} open={a.request_id === focus} onStop={(x) => void stop(x)} />)}
      </ul>
      {confirmDialog}
    </>
  );
}

export function WhoReadDialog({ focus, onChange, onClose }: { focus: string | null; onChange: () => void; onClose: () => void }) {
  return (
    <Dialog open onClose={onClose} placement="right" size="lg" title={tr("Who Has Read")}>
      <AskedList focus={focus} onChange={onChange} empty={<EmptyState title={tr("Nothing asked yet")} hint={tr("Open a text and press Ask to Read. Everyone you ask gets a task, and their answers come here.")} />} />
    </Dialog>
  );
}
