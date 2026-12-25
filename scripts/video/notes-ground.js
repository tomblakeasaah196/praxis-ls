"use strict";
/**
 * Sample notes for the pictures and the videos (doc/HELP_CENTER.md §6): Brice's notebook, as he would keep it
 * on the pictures' day. My Notes is one notebook in LIVE and in TEST, so unlike the rest of the sample data it
 * is written in LIVE. Put back as seeded on every run: a take leaves its own notes behind.
 */
const { myNote } = require("../../packages/shared");
const { emailOf } = require("./cast");
const { SLUG, tenantClient } = require("./ground");

const p = (text, starred = false) => ({ type: "paragraph", ...(starred ? { attrs: { starred: true } } : {}), content: [{ type: "text", text }] });
const h = (text) => ({ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text }] });
const todo = (...items) => ({
  type: "taskList",
  content: items.map(([text, checked, starred]) => ({ type: "taskItem", attrs: { checked: Boolean(checked) }, content: [p(text, starred)] })),
});

/** Newest first. `at` is Douala time on, or before, the pictures' day. */
const NOTES = [
  {
    id: "5a3c1f00-0000-4000-8000-000000000001",
    at: "2026-12-01T09:42:00+01:00",
    title: "Weekly operations meeting",
    content: [
      p("Kribi container: the shipping line wants the original BL, not a scan"),
      p("Client needs delivery before Friday 4 December, no later", true),
      h("To do"),
      todo(["Call the transporter about a truck for Thursday"], ["Ask Finance if the port charges are paid", false, true], ["Send the client the new date", true]),
    ],
  },
  {
    id: "5a3c1f00-0000-4000-8000-000000000002",
    at: "2026-11-27T16:10:00+01:00",
    title: "Numbers I keep asking for",
    starred: true,
    content: [p("Port gate closes at 17:30, and at 13:00 on Saturday", true), p("Customs help desk: ask for the import section")],
  },
  {
    id: "5a3c1f00-0000-4000-8000-000000000003",
    at: "2026-11-30T11:05:00+01:00",
    title: "",
    content: [p("Ideas for the client visit: show the milestones on a phone"), p("Bring two printed quotations")],
  },
  {
    id: "5a3c1f00-0000-4000-8000-000000000004",
    at: "2026-11-18T14:20:00+01:00",
    title: "Training on dangerous goods",
    content: [p("Class 3 and class 8 never share a container", true), p("Papers go with the driver, not after")],
  },
];

async function ensureNotesData(log = console.warn, { who = "brice" } = {}) {
  const client = await tenantClient(SLUG, "live");
  try {
    const { rows } = await client.query("SELECT user_id FROM app_user WHERE lower(email::text) = lower($1)", [emailOf(who)]);
    if (!rows[0]) throw new Error(`${emailOf(who)} is not in LIVE: run the prepare step first.`);
    await client.query("DELETE FROM user_note WHERE user_id = $1", [rows[0].user_id]);
    for (const n of NOTES) {
      const words = { title: n.title, doc: myNote.cleanDoc({ type: "doc", content: n.content }) };
      const d = myNote.digest(words);
      await client.query(
        `INSERT INTO user_note (note_id, user_id, title, doc, label, snippet, body_text, starred_lines, todo_total, todo_done, is_starred, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)`,
        [n.id, rows[0].user_id, words.title, JSON.stringify(words.doc), d.label, d.snippet, d.text, JSON.stringify(d.starred_lines), d.todo_total, d.todo_done, Boolean(n.starred), n.at],
      );
    }
    log(`My Notes: ${NOTES.length} sample notes for ${who}`);
  } finally {
    await client.end();
  }
}

module.exports = { ensureNotesData, NOTES };
