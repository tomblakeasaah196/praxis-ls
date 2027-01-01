import { MIN_CHARS } from "./port-name";
import * as React from "react";
import * as placeSearch from "@praxis/shared/rules/place-search";
import { publicGet } from "./api";
import type { PlaceSearchResult } from "./places-api";

/**
 * Finding a port or an airport as it is typed (PRT-02, PRT-03).
 *
 * ── WHY IT ANSWERS BEFORE THE SERVER DOES ──────────────────────────────────
 *
 * On a slow 3G line one question to the server is half a second away, and a
 * list that trails the typing by half a second feels broken. So the field holds
 * the 200 busiest ports of its kind (about 16 kB, once per visit) and answers
 * from those at once, with the same ranking the server uses
 * (`@praxis/shared` rules/place-search). The server's answer, over the whole
 * library, replaces it when it arrives.
 *
 * The local answer is STRICT: no spelling corrections. "Kribi" is not among the
 * 200, and the closest of them would be a wrong port offered for half a second,
 * which is long enough to press.
 */

/** What a sea or an air field may offer: the library's ports, never a town (E2E-19). */
export type PlaceKind = "AIRPORT" | "SEAPORT";

/** A seaport or an airport from the library, as a port field shows it (PRT-02). */
export type Port = {
  geo_place_id: string;
  name: string;
  official_name: string | null;
  city: string | null;
  country: string | null;
  kind: string | null;
  unlocode: string | null;
  iata: string | null;
  icao: string | null;
  other_names: string[];
  traffic_rank: number;
};

/** The port a visitor chose, as the form keeps it: enough to show it again after a refresh. */
export type PortChoice = {
  geo_place_id: string;
  name: string;
  code: string | null;
  city: string | null;
  country: string | null;
  kind: PlaceKind;
};

/** "CM" is "Cameroon" or "Cameroun", in the reader's language. */
export function countryName(
  code: string | null | undefined,
  lang: string,
): string | null {
  if (!code) return null;
  try {
    return (
      new Intl.DisplayNames([lang], { type: "region" }).of(
        code.toUpperCase(),
      ) || code
    );
  } catch {
    // class D, best-effort: an old browser reads the ISO code, still a country.
    return code;
  }
}

/** The library's ports of one kind that answer to `q`, best first. */
export const searchPorts = (
  q: string,
  opts: { kind: PlaceKind; limit: number; signal?: AbortSignal },
) =>
  publicGet<{ status: PlaceSearchResult["status"]; results: Port[] }>(
    "/public/places",
    {
      query: { q: q.trim(), kind: opts.kind, limit: opts.limit },
      signal: opts.signal,
    },
  );

/** Long enough to skip a request between two quick letters, too short to notice. */
const DEBOUNCE_MS = 120;
const LIMIT = 8;
export { MIN_CHARS };

const starters = new Map<PlaceKind, Promise<Port[]>>();

/** The busiest ports of a kind. A failure is forgotten, so the next field asks again. */
export function starterPorts(kind: PlaceKind): Promise<Port[]> {
  const held = starters.get(kind);
  if (held) return held;
  const asked = publicGet<Port[]>("/public/places/starter", { query: { kind } })
    .then((rows) => (Array.isArray(rows) ? rows : []))
    .catch(() => {
      // class D, best-effort: without the starter list the server still answers.
      starters.delete(kind);
      return [];
    });
  starters.set(kind, asked);
  return asked;
}

/** Tests only: forget what was fetched. */
export const forgetStarters = () => starters.clear();

/** The one port the text names outright (its code, its name or another of its names), or null. */
export function onlyExact(text: string, ports: Port[]): Port | null {
  const hits = ports.filter((p) => placeSearch.isExact(text, p));
  return hits.length === 1 ? hits[0] : null;
}

export type PortSearch = {
  /** The text these results answer. */
  term: string;
  ports: Port[];
  /** `local` is this browser's own answer while the server is asked. */
  state: "idle" | "local" | "done" | "failed";
};

const IDLE: PortSearch = { term: "", ports: [], state: "idle" };

export function usePortSearch(
  kind: PlaceKind,
  text: string,
  enabled: boolean,
): PortSearch {
  const term = text.trim();
  const asks = enabled && term.length >= MIN_CHARS;
  const [starter, setStarter] = React.useState<Port[]>([]);
  const [answer, setAnswer] = React.useState<
    (PortSearch & { kind: PlaceKind }) | null
  >(null);

  React.useEffect(() => {
    let live = true;
    void starterPorts(kind).then((rows) => live && setStarter(rows));
    return () => {
      live = false;
    };
  }, [kind]);

  React.useEffect(() => {
    if (!asks) return;
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      searchPorts(term, { kind, limit: LIMIT, signal: ctl.signal })
        .then((r) => {
          if (ctl.signal.aborted) return;
          setAnswer(
            r.status === "UNAVAILABLE"
              ? { term, kind, ports: [], state: "failed" }
              : { term, kind, ports: r.results, state: "done" },
          );
        })
        .catch(() => {
          // An aborted request is a newer letter, not a failure.
          if (!ctl.signal.aborted)
            setAnswer({ term, kind, ports: [], state: "failed" });
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [asks, term, kind]);

  const local = React.useMemo(
    () =>
      asks
        ? placeSearch.rank(term, starter, { limit: LIMIT, loose: false })
        : [],
    [asks, term, starter],
  );

  if (!asks) return IDLE;
  const mine =
    answer && answer.term === term && answer.kind === kind ? answer : null;
  if (!mine) return { term, ports: local, state: "local" };
  // The server did not answer: what this browser knows is still worth offering.
  return mine.state === "failed" ? { ...mine, ports: local } : mine;
}
