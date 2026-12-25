/**
 * What the person has around them, for a note to be about: the record on the
 * screen behind, and the meeting they are in (owner, 25/12/2026).
 *
 * LIVE ONLY. There is one notebook for both sides, and a file in TEST has the
 * same number as one in LIVE without being the same file.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import { entityRoute, myNote } from "@shared";
import * as api from "@/lib/notes-api";
import { tokenStore } from "@/lib/token-store";
import { useIsCompact } from "@/lib/use-media-query";
import { AROUND_KEY } from "./note-sessions";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** The lists that open one of their records from `?focus=`. An operations file is
 *  a page on a computer, and a sheet over its list on a phone. */
const IN_A_LIST: Record<string, string> = {
  "/operations/files": "dossier",
  ...Object.fromEntries(["client", "invoice", "purchase_order", "supplier_invoice"].map((t) => [entityRoute.SECTION[t], t])),
};
/** Their documents, opened to read (/documents/<type>/<id>). */
const AS_DOCUMENT: Record<string, string> = { FINAL_INVOICE: "invoice", PURCHASE_ORDER: "purchase_order" };

/** "dossier:<id>" for an address that shows one record a note can be about, or null. */
export function refAt(pathname: string, search: string): string | null {
  const path = pathname.replace(/\/+$/, "");
  const [, first, docType, docId] = path.split("/");
  const focus = new URLSearchParams(search).get("focus");
  const listed = focus && IN_A_LIST[path];
  const detail = entityRoute.parseUrl(path + search);
  const type = first === "documents" ? AS_DOCUMENT[docType] : listed || detail?.type;
  const id = first === "documents" ? docId : listed ? focus : detail?.id;
  return type && id && UUID.test(id) && myNote.LINK_TYPES.includes(type) ? `${type}:${id}` : null;
}

/**
 * On a phone an open record covers the floating icon, so My Notes is opened just
 * after closing it: the record is still on offer for five minutes.
 */
const JUST_CLOSED_MS = 5 * 60_000;
function useRefHere(open: boolean): string | null {
  const { pathname, search } = useLocation();
  const compact = useIsCompact();
  const ref = refAt(pathname, search);
  const [closed, setClosed] = React.useState<string | null>(null);
  React.useEffect(() => (ref ? () => setClosed(ref) : undefined), [ref]);
  // Not while the window is open: what it offers does not go from under the finger.
  React.useEffect(() => {
    if (!closed || open) return;
    const t = window.setTimeout(() => setClosed(null), JUST_CLOSED_MS);
    return () => window.clearTimeout(t);
  }, [closed, open]);
  return ref ?? (compact ? closed : null);
}

export const inLive = () => tokenStore.getEnv() !== "sandbox";

/**
 * Asked with the window open, or when the screen shows a record: the icon on
 * the rail then says that there is already a note about it.
 */
export function useAround(open: boolean): api.Around | null {
  const ref = useRefHere(open);
  const { data } = useQuery({
    queryKey: [...AROUND_KEY, ref],
    queryFn: () => api.around(ref),
    enabled: inLive() && (open || !!ref),
    staleTime: 60_000,
    // A meeting begins while the window is open.
    refetchInterval: open ? 120_000 : false,
    retry: false,
  });
  return data ?? null;
}
