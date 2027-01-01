/**
 * What a record says of itself: who created it and when, the last change a person
 * made to it, who approved or posted it, and for a client or a supplier the day
 * of their last activity (src/modules/record_details). `<RecordDetails>` draws it.
 *
 * ONLY FOR THOSE WHO APPROVE IN THE RECORD'S MODULE (owner, 30/12/2026). The
 * server refuses everybody else, and each refusal is kept as an attempt, so
 * nothing is asked for them: `may` is false and no request leaves. The module of
 * each kind is the one the route checks (`recordModules`, packages/shared).
 */
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { recordModules, type RecordKind } from "@shared";
import { useShell } from "@/app/layout/shell-context";
import { tenant, type ApiError } from "./api-client";
import { tenantKey } from "./query-client";
import { useCan } from "./route-access";
import { errMsg } from "./use-resource";

/** A moment, or a day alone (`YYYY-MM-DD`) for a paper's own date. */
type When = { at: string };
/** `by` is null where nobody here is known to have done it. `system`: the app did, by itself. */
type Done = When & { by: string | null; system?: boolean };

export type RecordFacts = {
  created: Done | null;
  /** `outside`: somebody without an account here, from a link. */
  changed: (Done & { outside: boolean }) | null;
  /** While it stands: an approval that was taken back is not said. */
  decided: (Done & { says: "APPROVED" | "POSTED" }) | null;
  /** Of a client or a supplier. Null when there was none, absent when nobody can say. */
  last_activity?: (When & { what: "FILE" | "QUOTATION" | "INVOICE" | "PAYMENT" | "MESSAGE" | "ORDER" }) | null;
};

/**
 * May this reader read the details of this kind of record? A button whose right
 * is not known yet is offered (`useCan`). This is no button: until the right is
 * known, it is not theirs.
 */
export function useMayReadDetails(kind: RecordKind | null | undefined): boolean {
  const module = kind ? recordModules.RECORD_MODULES[kind] : undefined;
  const { resolved, access } = useShell();
  const can = useCan(module ?? "");
  return !!module && resolved && (access.isCeo || !!access.actions) && can("approve");
}

/**
 * `readWith` is what the page itself read of the record (several reads: a list
 * of them). When the page reads it again and it has changed, somebody has just
 * changed the record, and its details are read again too.
 */
export function useRecordDetails(kind: RecordKind | null | undefined, id: string | null | undefined, readWith?: unknown) {
  const qc = useQueryClient();
  const may = useMayReadDetails(kind) && !!id;
  // A code of the dictionary begins with a #.
  const path = `/record-details/${kind}/${encodeURIComponent(id ?? "")}`;
  // Always read as the page opens: another tab of it may just have changed the record.
  const q = useQuery({ queryKey: tenantKey(path), queryFn: () => tenant<RecordFacts>(path), enabled: may, staleTime: 0 });
  const reload = React.useCallback(() => void qc.invalidateQueries({ queryKey: tenantKey(path) }), [qc, path]);

  const seen = React.useRef<{ path: string; parts: unknown[] }>({ path, parts: [] });
  React.useEffect(() => {
    const before = seen.current;
    const parts = Array.isArray(readWith) ? readWith : [readWith];
    seen.current = { path, parts };
    // What a page reads first is not a change of the record, and neither is opening another record.
    if (before.path === path && parts.some((part, i) => part && before.parts[i] && part !== before.parts[i])) reload();
  }, [path, readWith, reload]);

  // A right taken back since this page was opened: nothing to show, as for anybody without it.
  const refused = (q.error as Partial<ApiError> | null)?.status === 403;
  return { may: may && !refused, facts: q.data ?? null, error: q.error && !refused ? errMsg(q.error) : null, reload };
}
