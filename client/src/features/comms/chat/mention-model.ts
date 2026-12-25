/**
 * The data side of chat @mentions: who may be named, the picker's rows for a
 * query, and the context the bubbles of one conversation read. No components
 * live here, so `mentions.tsx` (the picker and the jump button) and
 * `mention-text.tsx` (the chips in a bubble) both stay fast-refresh friendly.
 * The why of the feature is at the top of `mentions.tsx`.
 */
import * as React from "react";
import { mentionDetect } from "@praxis/shared";
import { screenLang } from "@/lib/i18n";

export type MentionPerson = {
  user_id: string;
  name: string;
  avatar_ref?: string | null;
};

/** One row of the picker: a person, or `@all`. */
export type MentionOption =
  | { kind: "person"; person: MentionPerson }
  | { kind: "all" };

/** What the bubbles of one conversation need to draw a mention. */
export type MentionContextValue = {
  /** The conversation's members, the reader included. */
  people: MentionPerson[];
  meId?: string | null;
  /** A name chip opens that person's card. */
  onOpenPerson?: (person: MentionPerson) => void;
};

export const MentionContext = React.createContext<MentionContextValue>({ people: [] });

export function useMentionContext(): MentionContextValue {
  return React.useContext(MentionContext);
}

/** Case and accents ignored: "timothee" finds "Timothée". */
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The longest picker list: more than this and the reader should type more. */
export const MAX_OPTIONS = 6;

/**
 * The picker's rows for what has been typed after `@`. A person matches when
 * their name, or any word of it from there on, starts with the query, so "mass"
 * finds Timothee Massomba and "timothee m" still finds him. A query ending in a
 * space that no name continues ("Timothee Massomba ") matches nobody, which is
 * what closes the picker once a name has been chosen.
 */
export function mentionOptions(
  people: ReadonlyArray<MentionPerson>,
  query: string,
  { allowAll = true, limit = MAX_OPTIONS }: { allowAll?: boolean; limit?: number } = {},
): MentionOption[] {
  const q = fold(query);
  const starts = (name: string) => {
    const n = fold(name);
    if (n.startsWith(q)) return 0;
    for (let i = 1; i < n.length; i++) {
      if (n[i - 1] === " " && n.slice(i).startsWith(q)) return 1;
    }
    return -1;
  };
  const ranked = people
    .map((person) => ({ person, rank: starts(person.name) }))
    .filter((x) => x.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.person.name.localeCompare(b.person.name));
  const out: MentionOption[] = ranked.map(({ person }) => ({ kind: "person" as const, person }));
  if (allowAll && mentionDetect.ALL_WORDS.some((word) => word.startsWith(q))) out.push({ kind: "all" });
  return out.slice(0, limit);
}

/** The mention that calls everyone, in the reader's language: "@all", « @tous ». Either is understood from anybody. */
export const everyoneMention = () => (screenLang() === "fr" ? "@tous" : `@${mentionDetect.ALL}`);

export const mentionOptionText = (o: MentionOption) => (o.kind === "all" ? everyoneMention() : `@${o.person.name}`);

