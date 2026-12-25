/**
 * Praxis AI's door into My Notes: "what did we agree with the transporter?".
 *
 * THE PERSON'S OWN NOTES, AND NOBODY ELSE'S. There is no module to grant, so
 * the read declares `selfGated`, as `search_help` does: any signed-in person may
 * run it, and it binds who is asking. It takes no person's id and offers none.
 * With nobody behind it, it finds nothing.
 *
 * THE LIVE NOTEBOOK, whatever the LIVE or TEST chip says: there is only one
 * (migration 15820), so in TEST the query names the live table.
 *
 * READ ONLY. The assistant does not write in somebody's notebook: Tidy Up does,
 * from the note itself, with the original one press away.
 */
"use strict";

const { z } = require("zod");
const { LIVE_SCHEMA, isSandboxClient } = require("../../smartcomm/smartcomm.env");
const repo = require("./notes.repo");

/**
 * What the assistant is handed must fit what it reads of one answer
 * (services/ai/datasets.js cuts a line at 600 characters and the whole at
 * 12,000), or it would be cut there, blindly. So it is chosen here: a few notes,
 * and of a long one the lines that say the words, with those around them.
 */
const MOST = 6;
const MOST_LINES = 40;
const BUDGET = 9000;

const schema = z.object({
  words: z.string().max(200).optional().describe("The names, places or subjects to look for, not the whole question. Leave out for the latest notes."),
});

const HOW_TO_CITE =
  "These are the person's own private notes, as they typed them. Answer from them only, and link each note you use as [its title](link). "
  + "When none answers, say that their notes do not say it.";

/** The words worth looking for: "le", "of" and "to" are in every note. */
const wordsOf = (text) => [...new Set(String(text || "").toLowerCase().match(/[\p{L}\d][\p{L}\d'/-]{2,}/gu) || [])].slice(0, 8);

const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The lines of one note worth reading for these words, in their order. */
function linesFor(text, words, room) {
  const lines = text.split("\n").filter(Boolean);
  const said = words.map(fold);
  const near = new Set();
  lines.forEach((l, i) => {
    if (said.some((w) => fold(l).includes(w))) for (let j = i - 2; j <= i + 4; j += 1) near.add(j);
  });
  const total = (list) => list.reduce((n, l) => n + l.length, 0);
  const kept = [];
  for (const l of total(lines) <= room || !near.size ? lines : lines.filter((_, i) => near.has(i))) {
    if (kept.length === MOST_LINES || total(kept) + l.length > room) break;
    kept.push(l);
  }
  return { lines: kept, part: kept.length < lines.length };
}

async function searchMyNotes(client, payload, caller) {
  if (!caller || !caller.user_id) return { notes: [] };
  const words = wordsOf(payload && payload.words);
  const rows = await repo.findByWords(client, caller.user_id, {
    words, limit: MOST, table: isSandboxClient(client) ? `${LIVE_SCHEMA}.user_note` : "user_note",
  });
  const notes = [];
  let room = BUDGET;
  for (const n of rows) {
    if (room < 300) break;
    const { lines, part } = linesFor(n.body_text, words, room);
    const starred = n.starred_lines.map((l) => l.text).filter((t) => lines.includes(t));
    const note = {
      title: n.label,
      link: `/workspace/notes?note=${n.note_id}`,
      written_on: n.created_at,
      changed_on: n.updated_at,
      ...(n.links && n.links.length ? { about: n.links.map((l) => l.label) } : {}),
      ...(n.is_starred ? { starred: true } : {}),
      ...(starred.length ? { starred_lines: starred } : {}),
      lines,
      ...(part ? { only_part_shown: true } : {}),
    };
    room -= JSON.stringify(note).length;
    notes.push(note);
  }
  return { notes, how_to_cite: HOW_TO_CITE };
}

module.exports = {
  entity: "my_note",
  module_key: null,
  reads: [
    {
      key: "search_my_notes",
      service: searchMyNotes,
      schema,
      permission: { selfGated: true },
      describe:
        "The person's own private notes from My Notes: what they wrote down in a meeting or about a client, a file or a call, with the lines they starred. "
        + "Use it when they ask what they noted, wrote down, agreed or decided, or name a note. Only their own notes: nobody else's can be read, by anyone.",
    },
  ],
  writes: [],
  searchMyNotes,
};
