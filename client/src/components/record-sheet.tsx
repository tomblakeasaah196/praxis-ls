/**
 * The phone's shell of a record that has a page of its own: a sheet over its
 * list, opened from `?focus=<id>` (`lib/record-360.ts`). The list row names it
 * at once when the list holds it; a link may open one it does not hold, and the
 * record then names the sheet itself once it is read (`lib/use-record-name.ts`).
 *
 * @example
 * {sheetId ? (
 *   <RecordSheet title={sheetRecord ? orderTitle(sheetRecord) : tr("Work Order")} onClose={closeSheet}>
 *     {(named) => <WorkOrder360 id={sheetId} variant="modal" onNamed={named} onChanged={reload} />}
 *   </RecordSheet>
 * ) : null}
 */
import * as React from "react";
import { Dialog } from "@/components/ui/dialog";
import type { OnNamed } from "@/lib/use-record-name";

export function RecordSheet({ title, onClose, children }: { title: string; onClose: () => void; children: (named: OnNamed) => React.ReactNode }) {
  const [read, setRead] = React.useState<{ title: string; line: string } | null>(null);
  const named = React.useCallback<OnNamed>((name, line) => setRead({ title: name, line }), []);
  return (
    <Dialog open onClose={onClose} size="xl" title={read?.title || title} description={read?.line || undefined}>
      {children(named)}
    </Dialog>
  );
}
