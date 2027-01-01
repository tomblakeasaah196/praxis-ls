import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { useRecordParam } from "@/app/layout/nav-trail-context";

/**
 * What the Review window counts and goes through ("2 of 5"): the approvals this
 * reader can answer. Their own request is somebody else's to answer, so it opens
 * from its row and is never the next one (the CEO may answer theirs, APR-01).
 */
export const answerable = <T extends { raised_by_me?: boolean | null; can_override?: boolean | null }>(rows: readonly T[]) =>
  rows.filter((r) => !r.raised_by_me || r.can_override);

/**
 * The approval open over a list, kept in its address (`?focus=`): an alert, an
 * email and a colleague's link open it, and Back closes it. `go` shows another one
 * in the same window, which is not a step to come back through.
 */
export function useOpenApproval<T>(rows: readonly T[] | null | undefined, idOf: (row: T) => string, param = "focus") {
  const { id, open, close } = useRecordParam(rows, idOf, { param });
  const [, setParams] = useSearchParams();
  const go = React.useCallback(
    (other: string) =>
      setParams(
        (now) => {
          const then = new URLSearchParams(now);
          then.set(param, other);
          return then;
        },
        { replace: true },
      ),
    [setParams, param],
  );
  return { id, open, close, go };
}
