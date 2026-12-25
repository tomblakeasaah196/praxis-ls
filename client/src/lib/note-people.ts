/**
 * Who an @ in a note may name (owner, 25/12/2026): the colleagues who can open
 * the kind of record the note is on, as the API answers it. The same list
 * decides who is told, so the @ never offers somebody it would not reach.
 *
 * Kept for five minutes and shared by every note box on the screen. When it
 * cannot be read nobody is offered, and the note itself still saves.
 */
import { useQuery } from "@tanstack/react-query";
import { tenant } from "@/lib/api-client";
import { tenantKey } from "@/lib/query-client";
import type { MentionPerson } from "@/features/comms/chat/mention-model";

/** What a note can be written on (the API's NOTE_MODULES). */
export type NoteOn = "task" | "lead" | "meeting" | "training" | "q_ticket";

const NOBODY: MentionPerson[] = [];

/** `null` asks nothing: a personal task, or an answer a client will read. */
export function useNotePeople(on: NoteOn | null): MentionPerson[] {
  const path = `/notifications/note-people?on=${on || ""}`;
  const { data } = useQuery<MentionPerson[]>({
    queryKey: tenantKey(path),
    queryFn: () => tenant<MentionPerson[]>(path),
    enabled: !!on,
    staleTime: 5 * 60_000,
  });
  return on && Array.isArray(data) ? data : NOBODY;
}
