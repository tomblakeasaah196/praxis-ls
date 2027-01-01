/**
 * Ask to Read: which people, which pages, by when (doc/DOCUMENT_LIBRARY.md §12).
 * A manager is given their own team, whoever runs Training everybody. The server
 * works out the same list again before it asks anybody.
 */
import * as React from "react";
import { reference as rules } from "@shared";
import { screenLang, tn, tr, tv } from "@/lib/i18n";
import { todayISO } from "@/lib/format";
import { fold } from "@/lib/search-match";
import { errMsg, useResource } from "@/lib/use-resource";
import { nameOf, type ReferenceDocument } from "@/lib/reference-api";
import { nextWeek, readingAsksApi, wholeText } from "@/lib/reading-asks-api";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";

const digits = (v: string) => v.replace(/\D/g, "").slice(0, 5);

export function AskToReadDialog({ doc, fileId, page, onClose, onAsked }: {
  doc: ReferenceDocument;
  /** The file and the page being read, when it is asked from the reader. */
  fileId?: string;
  page?: number;
  onClose: () => void;
  onAsked: () => void;
}) {
  const toast = useToast();
  const who = useResource(() => readingAsksApi.people(), []);
  const files = doc.edition?.files.filter((f) => f.live) ?? [];
  const [file, setFile] = React.useState(() => files.find((f) => f.file_id === fileId) ?? rules.fileFor(files, screenLang()));
  const [some, setSome] = React.useState(false);
  const [from, setFrom] = React.useState(String(page ?? 1));
  const [to, setTo] = React.useState(String(page ?? 1));
  const [chosen, setChosen] = React.useState<ReadonlySet<string>>(new Set());
  const [q, setQ] = React.useState("");
  const [department, setDepartment] = React.useState("");
  const [due, setDue] = React.useState(nextWeek);
  const [note, setNote] = React.useState("");
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const people = who.data?.people ?? [];
  const within = who.data?.departments.find((d) => d.scope_id === department);
  const words = fold(q).split(/\s+/).filter(Boolean);
  const shown = people.filter((p) => (!within || within.user_ids.includes(p.user_id)) && words.every((w) => fold([p.name, p.job_title, p.department].filter(Boolean).join(" ")).includes(w)));
  const allShown = shown.length > 0 && shown.every((p) => chosen.has(p.user_id));
  const noLogin = within ? within.no_login : (who.data?.no_login ?? 0);
  const pick = (ids: string[], on: boolean) =>
    setChosen((before) => {
      const next = new Set(before);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const [first, last] = [Number(from), Number(to)];
  const pagesWrong = !some
    ? ""
    : !first || !last
      ? tr("Give the first and the last page.")
      : last < first
        ? tr("The last page comes after the first.")
        : file?.pages && last > file.pages
          ? tn(file.pages, "This text has {{n}} page.", "This text has {{n}} pages.")
          : "";
  const dueWrong = !due ? tr("Choose a date.") : due < todayISO() ? tr("Choose today or a later day.") : "";
  const whoWrong = chosen.size ? "" : tr("Choose who should read it.");

  const send = async () => {
    setTried(true);
    if (pagesWrong || dueWrong || whoWrong) return;
    setBusy(true);
    try {
      const { asked, already } = await readingAsksApi.ask({
        scope: doc.scope, document_id: doc.document_id, user_ids: [...chosen], due_on: due, ...(note.trim() ? { note: note.trim() } : {}),
        ...(some && file ? { file_id: file.file_id, page_from: first, page_to: last } : {}),
      });
      toast.success(
        [
          tn(asked, "{{n}} person was asked, and has a task.", "{{n}} people were asked, and each has a task."),
          already ? tn(already, "{{n}} person already had it to read.", "{{n}} people already had it to read.") : "",
        ].filter(Boolean).join(" "),
      );
      onAsked();
    } catch (e) {
      toast.error(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      placement="right"
      size="lg"
      title={tv("{{name}}: Ask to Read", { name: nameOf(doc) })}
      wrapTitle
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>{tr("Cancel")}</Button>
          <Button onClick={() => void send()} loading={busy} disabled={!people.length}>
            {chosen.size ? tn(chosen.size, "Ask {{n}} Person", "Ask {{n}} People") : tr("Ask to Read")}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        <div className="space-y-3">
          <Segmented
            label={tr("What to Read")}
            value={some ? "some" : "all"}
            onChange={(v) => setSome(v === "some")}
            options={[{ value: "all", label: wholeText() }, { value: "some", label: tr("Some Pages") }]}
          />
          {some && (
            <div className="flex flex-wrap items-end gap-3">
              <Field label={tr("From Page")} error={tried && pagesWrong ? pagesWrong : undefined}>
                <Input inputMode="numeric" value={from} onChange={(e) => setFrom(digits(e.target.value))} className="num w-24" />
              </Field>
              <Field label={tr("To Page")}>
                <Input inputMode="numeric" value={to} onChange={(e) => setTo(digits(e.target.value))} className="num w-24" />
              </Field>
              {files.length > 1 && (
                <Segmented
                  label={tr("Language")}
                  value={file?.language === "en" ? "en" : "fr"}
                  onChange={(l) => setFile(rules.fileFor(files, l))}
                  options={[{ value: "fr", label: "FR" }, { value: "en", label: "EN" }]}
                />
              )}
            </div>
          )}
        </div>

        <section aria-labelledby="ask-who" className="space-y-2">
          <div className="flex items-baseline justify-between gap-3">
            <h3 id="ask-who" className="text-sm font-semibold">{tr("Who Should Read It")}</h3>
            <span role="status" className="text-sm text-muted-foreground">{chosen.size ? tn(chosen.size, "{{n}} person chosen", "{{n}} people chosen") : ""}</span>
          </div>
          {who.error ? (
            <ErrorState message={who.error} />
          ) : !who.data ? (
            <LoadingRow label={tr("Loading…")} />
          ) : !people.length ? (
            <EmptyState title={tr("Nobody to ask")} hint={tr("The people who report to you will be here once they have a login.")} />
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {who.data.departments.length > 0 && (
                  <Select
                    value={department}
                    onValueChange={setDepartment}
                    aria-label={tr("Department")}
                    className="min-w-40 flex-1"
                    options={[{ value: "", label: who.data.all ? tr("Everyone") : tr("My Team") }, ...who.data.departments.map((d) => ({ value: d.scope_id, label: d.name }))]}
                  />
                )}
                <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Search a name or a job")} aria-label={tr("Search a name or a job")} className="min-w-40 flex-1" />
              </div>
              <div className="rounded-lg border">
                <Checkbox
                  className="border-b px-3 py-2.5"
                  checked={allShown ? true : shown.some((p) => chosen.has(p.user_id)) ? "indeterminate" : false}
                  onCheckedChange={(on) => pick(shown.map((p) => p.user_id), on)}
                  disabled={!shown.length}
                  label={<span className="font-medium">{words.length ? tr("Everyone Found") : within ? tv("Everyone in {{name}}", { name: within.name }) : who.data.all ? tr("Everyone") : tr("My Team")} ({shown.length})</span>}
                />
                <ul className="max-h-72 overflow-y-auto">
                  {shown.map((p) => (
                    <li key={p.user_id}>
                      <Checkbox
                        className="px-3 py-2"
                        checked={chosen.has(p.user_id)}
                        onCheckedChange={(on) => pick([p.user_id], on)}
                        label={
                          <>
                            {p.name}
                            {p.job_title && <span className="block text-xs text-muted-foreground">{p.job_title}</span>}
                          </>
                        }
                      />
                    </li>
                  ))}
                  {!shown.length && <li className="px-3 py-4 text-sm text-muted-foreground">{tr("Nobody matches")}</li>}
                </ul>
              </div>
              {noLogin > 0 && <p className="text-xs text-muted-foreground">{tn(noLogin, "{{n}} person has no login, so cannot be asked.", "{{n}} people have no login, so cannot be asked.")}</p>}
              {tried && whoWrong && <Callout tone="bad">{whoWrong}</Callout>}
            </>
          )}
        </section>

        <Field label={tr("To Read By")} error={tried && dueWrong ? dueWrong : undefined} about={tr("Each person gets a task for this day, and a reminder the day before.")}>
          <DateField value={due} onChange={(iso) => setDue(iso || "")} min={todayISO()} />
        </Field>
        <Field label={tr("Message (Optional)")}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} />
        </Field>
      </div>
    </Dialog>
  );
}
