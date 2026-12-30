/**
 * A scan on its way to being searchable (doc/DOCUMENT_LIBRARY.md §12): what
 * whoever added it is told, with the time left counting down and a Skip. Its pages are read on the server, so the person
 * may leave; the time comes from the pages left and what one takes now, or took on
 * the last scans before the first page is done.
 */
import { tn, tr, tv } from "@/lib/i18n";
import type { ReferenceFile } from "@/lib/reference-api";
import { Button } from "@/components/ui/button";
import { timeWords, useTimeLeft } from "./scan-time";

/** On a file somebody adds: how far it is, and the choice to do without. */
export function ScanNote({ file, onSet }: { file: ReferenceFile; onSet: (on: boolean) => void }) {
  const left = useTimeLeft(file.scan);
  const { scan } = file;
  if (!scan) return null;
  if (scan.state === "ready") {
    if (!scan.hard) return null;
    return (
      <p className="text-xs text-muted-foreground">
        {tn(scan.hard, "1 page of this scan was hard to read. A search may miss words on it.", "{{n}} pages of this scan were hard to read. A search may miss words on them.")}
      </p>
    );
  }
  if (scan.state !== "reading") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted px-3 py-2 text-sm">
        <p className="min-w-0">{scan.state === "failed" ? tr("This scan could not be made searchable.") : tr("This scan can be read, and its words are not searched.")}</p>
        <Button size="sm" variant="outline" onClick={() => onSet(true)}>{scan.state === "failed" ? tr("Try Again") : tr("Make It Searchable")}</Button>
      </div>
    );
  }
  const percent = Math.round((scan.done / Math.max(1, scan.total)) * 100);
  const time = left === null ? null : timeWords(left);
  return (
    <div className="space-y-2 rounded-md bg-muted px-3 py-2.5 text-sm">
      <p>
        {[
          file.words_state === "ready"
            ? tn(scan.total, "1 page of this file is a scan.", "{{n}} pages of this file are scans.")
            : tn(file.pages ?? scan.total, "This is a scan of 1 page.", "This is a scan of {{n}} pages."),
          time && percent < 5 ? tv("Making it searchable takes {{time}}.", { time }) : time ? tv("Making it searchable: {{time}} left.", { time }) : tr("The time to make it searchable shows after the first page."),
          tr("You can leave this page. We will notify you when it is ready."),
        ].join(" ")}
      </p>
      <div className="flex items-center gap-3">
        <div
          role="progressbar"
          aria-label={tr("Making It Searchable")}
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-border"
        >
          <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${percent}%` }} />
        </div>
        <span className="num shrink-0 text-xs text-muted-foreground">{tv("{{n}} of {{total}}", { n: scan.done, total: scan.total })}</span>
        <Button size="sm" variant="ghost" onClick={() => onSet(false)}>{tr("Skip")}</Button>
      </div>
    </div>
  );
}
