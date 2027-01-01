/**
 * The top of a worksheet: what the record is, where it stands, and what can be
 * done to it. The same in its two shells (`components/record-360.tsx`): its own
 * page carries the name as its heading; a sheet has it in the title bar already
 * and shows the pills and the buttons alone.
 */
import type * as React from "react";
import { Record360Header } from "@/components/record-360";

export function WorksheetHeader({
  variant = "page",
  pills,
  actions,
  ...identity
}: {
  /** What the shell around it has already drawn: "modal" has a title bar with the name in it. */
  variant?: "page" | "modal";
  title: string;
  /** `h2` inside a page that has its own title. */
  heading?: "h1" | "h2";
  /** `num` for a reference, so its figures line up. */
  titleClassName?: string;
  /** Its state, and where its approval stands. */
  pills?: React.ReactNode;
  /** One line under the title. Empty entries are dropped. */
  meta?: (string | null | undefined | false)[];
  subtitle?: React.ReactNode;
  /** `<WorksheetActions>`, or the record's own component around it. */
  actions?: React.ReactNode;
}) {
  if (variant === "page") return <Record360Header pills={pills} actions={actions} {...identity} />;
  return (
    <div className="space-y-3">
      {pills ? <div className="flex flex-wrap items-center gap-2">{pills}</div> : null}
      {actions}
    </div>
  );
}
