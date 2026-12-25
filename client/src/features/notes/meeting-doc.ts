/** What a note of a meeting starts with. */
import type { NoteDoc } from "@shared";
import { dateFmt, timeFmt } from "@/lib/format";
import { tv } from "@/lib/i18n";
import type { Around } from "@/lib/notes-api";

const line = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const NAMED = 10;

/** The first lines of the notes of a meeting: when, where and with whom. */
export function meetingDoc(m: NonNullable<Around["meeting"]>): NoteDoc {
  const when = tv("{{date}}, {{from}} to {{to}}", { date: dateFmt(m.start_at), from: timeFmt(m.start_at), to: timeFmt(m.end_at) });
  const people = m.people.slice(0, NAMED).join(", ");
  const more = m.people.length - NAMED;
  return {
    type: "doc",
    content: [
      line(m.location ? `${when} · ${m.location}` : when),
      ...(people ? [line(more > 0 ? tv("With {{people}} and {{n}} more", { people, n: more }) : tv("With {{people}}", { people }))] : []),
      { type: "paragraph" },
    ],
  };
}
