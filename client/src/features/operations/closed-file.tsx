/**
 * What a closed file says about its own end: when, by whom, why, and what was
 * still open that day. Whoever opens it next year reads it here, first.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { dateFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type * as api from "@/lib/operations-api";
import { WhatIsOpen, foundOnRecord, isAnythingOpen } from "./what-is-open";

export function ClosedFile({ fileId, status, closing }: { fileId: string; status: string; closing: api.FileClosing }) {
  const [open, setOpen] = React.useState(false);
  const found = closing.with && foundOnRecord(closing.with);
  const unfinished = Boolean(found && isAnythingOpen(found));
  const cancelled = status === "CANCELLED";
  const said = { date: dateFmt(closing.closed_at), name: closing.closed_by_name || "" };
  const line = cancelled
    ? closing.closed_by_name
      ? tv("File cancelled on {{date}} by {{name}}", said)
      : tv("File cancelled on {{date}}", said)
    : closing.closed_by_name
      ? tv("File completed on {{date}} by {{name}}", said)
      : tv("File completed on {{date}}", said);
  return (
    <section aria-label={tr("How this file was closed")} className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <p className="font-medium text-foreground">{line}</p>
          {closing.reason && <p className="mt-0.5 break-words text-foreground">{closing.reason}</p>}
          {found && !unfinished && <p className="mt-0.5 text-muted-foreground">{tr("Everything on it was done.")}</p>}
        </div>
        {unfinished && (
          <Button size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? tr("Hide What Was Open") : tr("See What Was Open")}
          </Button>
        )}
      </div>
      {open && found && (
        <div className="mt-3 rounded-lg bg-background">
          <WhatIsOpen fileId={fileId} found={found} past />
        </div>
      )}
    </section>
  );
}
