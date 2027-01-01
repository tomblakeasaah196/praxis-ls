/**
 * What one kind of paper adds to the buttons of its page (APP-50): a deposit
 * invoice its money, a pro forma the deposit asked on it. Everything a paper of
 * any kind can do (Approve, Sign, Send) is the page's own.
 */
import type * as React from "react";
import type { WorksheetAction, WorksheetStep } from "@/components/worksheet";

export type PaperSteps = {
  /** What comes next for it, once what every paper needs is done. */
  next?: WorksheetStep | null;
  /** It comes before the paper is sent to its client. */
  beforeSending?: boolean;
  more?: (WorksheetAction | null | undefined | false)[];
  destructive?: (WorksheetAction | null | undefined | false)[];
  /** The windows they open. */
  windows?: React.ReactNode;
};

/** Reads its record, and hands the page its steps. Null until it is read. */
export type PaperStepsOf = React.ComponentType<{
  id: string;
  /** Read again when it changes: something else on the page changed the record. */
  version: number;
  /** The record changed from here. */
  onChanged: () => void;
  children: (own: PaperSteps | null) => React.ReactElement;
}>;
