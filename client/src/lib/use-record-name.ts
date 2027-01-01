/**
 * What a record is called by the shell around it: the step it leaves in the
 * back arrow's trail on its own page, the title bar of its sheet on a phone.
 * The line under the title goes with it, because `<WorksheetHeader>` leaves
 * both to the sheet.
 *
 * @example
 * const line = [order.registration, dateFmt(order.opened_on)];
 * useRecordName({ variant, title, line, onNamed });
 */
import * as React from "react";
import { useTrailTitle } from "@/app/layout/nav-trail-context";

export type OnNamed = (title: string, line: string) => void;

export function useRecordName({
  variant,
  title,
  line,
  onNamed,
}: {
  variant: "page" | "modal";
  /** Null while the record is read. */
  title: string | null;
  /** The same parts as the header's `meta`. */
  line?: (string | null | undefined | false)[];
  onNamed?: OnNamed;
}) {
  useTrailTitle(variant === "page" ? title : null);
  const under = (line || []).filter(Boolean).join(" · ");
  React.useEffect(() => {
    if (title) onNamed?.(title, under);
  }, [title, under, onNamed]);
}
