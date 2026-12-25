"use strict";
/**
 * The ground of the My Notes video (scenes/nt1-my-notes.js). It is filmed in LIVE: the meeting a person is in, the
 * file on screen and Make a Task are offered there only, because a file in TEST is not the real one.
 *
 * `ensureNotesVideoData` puts down what the story stands on: an invented client and her file, the cast's
 * conversations, a few tasks so that no board is empty. `lay(stage)` then puts Brice's notebook as the story has it
 * at one point, whatever the takes before it did, so any shot can be filmed again alone. The meeting is always
 * the one going on at the moment of filming: the server asks its own clock which one that is.
 *
 * Refused anywhere but a development database on this machine (ground.guard).
 */
const { myNote } = require("../../packages/shared");
const ground = require("./ground");
const { CAST, emailOf } = require("./cast");
const { ENV, TENANT } = require("./ai-ground");
const { SPOKEN } = require("./notes-ai");

const ID = Object.freeze({
  meeting: "5a3c1f00-0000-4000-8000-0000000000e2",
  meetingNote: "5a3c1f00-0000-4000-8000-000000000011",
  fileNote: "5a3c1f00-0000-4000-8000-000000000012",
  ownNote: "5a3c1f00-0000-4000-8000-000000000013",
});
const MEETING = Object.freeze({ title: "Weekly operations meeting", location: "Meeting Room 1" });
const CLIENT = "Nkolo Trading SARL";
const FILE_TITLE = "Two 40' containers, Kribi to Douala";
/** What Brice types on camera, in the order he types it. The scene and the stages after it say the same words. */
const WRITTEN = Object.freeze({
  bl: "Kribi container: original BL arrives Wednesday",
  starred: "Client wants delivery before Friday noon",
  todos: ["Call the transporter about a truck for Thursday", "Ask Serge if the port charges are paid", "Send the client the new date"],
  file: "Client will collect the empty pallets himself",
});
const TASK_TITLE = WRITTEN.todos[0];

const p = (text, attrs) => ({ type: "paragraph", ...(attrs ? { attrs } : {}), ...(text ? { content: [{ type: "text", text }] } : {}) });
const h = (text) => ({ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text }] });
const todo = (items) => ({ type: "taskList", content: items.map(([text, checked, attrs]) => ({ type: "taskItem", attrs: { checked: Boolean(checked) }, content: [p(text, attrs)] })) });

/** The notes of the weeks before: what the list, Starred Lines and the search have to show. */
const OLDER = [
  {
    n: 1, daysAgo: 9, starred: true, title: "Numbers I keep asking for",
    content: [p("Port gate closes at 17:30, and at 13:00 on Saturday", { starred: true }), p("Customs help desk: ask for the import section")],
  },
  { n: 2, daysAgo: 2, title: "", content: [p("Ideas for the client visit: show the milestones on a phone"), p("Bring two printed quotations")] },
  {
    n: 3, daysAgo: 16, title: "Visit to the Kribi terminal",
    content: [
      h("Said at the terminal"), p("Containers for Bonabéri leave from gate 4, not gate 2", { starred: true }),
      h("To do"), todo([["Send the terminal our contact list", true], ["Ask for a second access badge", true]]),
    ],
  },
  { n: 4, daysAgo: 38, title: "Training on dangerous goods", content: [p("Class 3 and class 8 never share a container", { starred: true }), p("Papers go with the driver, not after")] },
];

/** A LIVE client stamped as the server stamps one. */
async function liveClient() {
  const c = await ground.tenantClient(ground.SLUG, "live");
  const { Client } = require("pg");
  const cfg = require("../../src/config/env").config;
  const plat = new Client({ host: cfg.DB_HOST, port: cfg.DB_PORT, database: cfg.DB_NAME, user: cfg.DB_USER, password: cfg.DB_PASSWORD });
  await plat.connect();
  c[TENANT] = (await plat.query("SELECT tenant_id FROM platform.tenant WHERE slug = $1", [ground.SLUG])).rows[0].tenant_id;
  await plat.end();
  c[ENV] = "live";
  return c;
}

async function with_(fn) {
  ground.guard();
  const c = await liveClient();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

async function people(c) {
  const out = {};
  for (const key of Object.keys(CAST)) {
    const { rows } = await c.query("SELECT user_id, full_name, email FROM app_user WHERE lower(email::text) = lower($1)", [emailOf(key)]);
    if (!rows[0]) throw new Error(`${emailOf(key)} is not in LIVE: run the prepare step first.`);
    out[key] = rows[0];
  }
  return out;
}
/** Everything a manager may do with tasks and the calendar, as the server would have it for one. */
const ctxOf = (person) => ({ user: person, audience: "all", canReadAll: true, scope_ids: null });

/** The invented client and her file, by the product's own service. */
async function ensureFile(c, who) {
  const found = (await c.query("SELECT dossier_id, ref FROM dossier WHERE title = $1 LIMIT 1", [FILE_TITLE])).rows[0];
  if (found) return found;
  let client = (await c.query("SELECT client_id FROM client_master WHERE legal_name = $1", [CLIENT])).rows[0];
  if (!client) client = (await c.query("INSERT INTO client_master (name, legal_name, country_code) VALUES ($1, $1, 'CM') RETURNING client_id", [CLIENT])).rows[0];
  const entity = (await c.query("SELECT entity_id FROM corporate_entity WHERE is_active ORDER BY created_at LIMIT 1")).rows[0];
  const type = (await c.query("SELECT service_type_id FROM service_type WHERE key = 'SEA_FREIGHT_IMPORT'")).rows[0];
  return require("../../src/modules/operations/operations_file/operations_file.service").create(c, {
    data: {
      entity_id: entity.entity_id, client_id: client.client_id, service_type_id: type.service_type_id, title: FILE_TITLE,
      owner_ops_id: who.brice.user_id, details: { pol: "Antwerp", pod: "Kribi", commodity: "Floor tiles", incoterm: "CIF" },
    },
    actor: { user_id: who.nadege.user_id },
  });
}

/** Work already on the boards, so that a new task joins some. */
const WORK = [
  ["Chase the original BL for the Kribi container", "brice", "IN_PROGRESS", 1],
  ["Confirm the Thursday slot at the terminal", "brice", "TO_DO", 2],
  ["Check the packing list against the booking", "carine", "TO_DO", 1],
  ["Send the export papers to the carrier", "carine", "IN_PROGRESS", 3],
];
async function ensureWork(c, who) {
  const tasks = require("../../src/modules/dashboard/workspace/tasks.service");
  for (const [title, on, status, days] of WORK) {
    const { rows } = await c.query("SELECT 1 FROM task WHERE title = $1", [title]);
    if (rows[0]) continue;
    const due = new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);
    await tasks.createTask(c, ctxOf(who.nadege), { title, status, priority: "NORMAL", due_at: due, assigned_to: who[on].user_id });
  }
}

/** The meeting that is going on: from the last half hour to an hour later, whenever it is filmed. */
async function layMeeting(c, who) {
  const start = new Date(Math.floor(Date.now() / 1_800_000) * 1_800_000);
  const end = new Date(start.getTime() + 3_600_000);
  await c.query(
    `INSERT INTO calendar_event (calendar_event_id, title, start_at, end_at, location, created_by) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (calendar_event_id) DO UPDATE SET start_at = $3, end_at = $4, is_deleted = false`,
    [ID.meeting, MEETING.title, start.toISOString(), end.toISOString(), MEETING.location, who.nadege.user_id],
  );
  for (const key of ["nadege", "brice", "carine", "serge"]) {
    const there = (await c.query("SELECT 1 FROM calendar_participant WHERE calendar_event_id = $1 AND user_id = $2", [ID.meeting, who[key].user_id])).rows[0];
    if (!there)
      await c.query(
        "INSERT INTO calendar_participant (calendar_event_id, user_id, is_organiser, response_status) VALUES ($1, $2, $3, 'ACCEPTED')",
        [ID.meeting, who[key].user_id, key === "nadege"],
      );
  }
  return { start, end };
}

const clock = (d) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Douala", hour: "2-digit", minute: "2-digit" }).format(d);
const dayOf = (d) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Douala", day: "2-digit", month: "short", year: "numeric" }).format(d);

/** The meeting's note as the scene writes it, up to `upTo`: "met", then "spoken" (the dictated lines), then "task". */
function meetingContent({ start, end }, who, upTo, task) {
  const said = upTo === "met" ? [] : [p(SPOKEN.meeting)];
  return [
    p(`${dayOf(start)}, ${clock(start)} to ${clock(end)} · ${MEETING.location}`),
    p(`With ${who.nadege.full_name}, ${who.carine.full_name}, ${who.serge.full_name}`),
    p(WRITTEN.bl),
    p(WRITTEN.starred, { starred: true }),
    ...said,
    h("To do"),
    todo([[WRITTEN.todos[0], false, task ? { task } : undefined], [WRITTEN.todos[1]], [WRITTEN.todos[2], true]]),
  ];
}

async function writeNote(c, userId, n) {
  const doc = myNote.cleanDoc({ type: "doc", content: n.content });
  const d = myNote.digest({ title: n.title, doc });
  await c.query(
    `INSERT INTO user_note (note_id, user_id, title, doc, label, snippet, body_text, starred_lines, todo_total, todo_done, is_starred, created_at, updated_at, links, remind_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, $13, $14)`,
    [n.id, userId, n.title, JSON.stringify(doc), d.label, d.snippet, d.text, JSON.stringify(d.starred_lines), d.todo_total, d.todo_done, Boolean(n.starred), n.at,
      JSON.stringify(n.links || []), n.remindAt || null],
  );
}

/** Take away what a take did: its task, its messages, its alerts, its conversation with Praxis AI. */
async function forgetTakes(c, who) {
  const { rows: made } = await c.query("SELECT task_id FROM task WHERE title = $1", [TASK_TITLE]);
  for (const t of made) {
    await c.query("DELETE FROM notification WHERE entity_ref = $1", [`task:${t.task_id}`]);
    await c.query("DELETE FROM task WHERE task_id = $1", [t.task_id]);
  }
  await c.query("DELETE FROM notification WHERE entity_ref LIKE 'note:%'");
  await c.query("DELETE FROM comms_message WHERE body LIKE $1 OR body LIKE $2", [`%${WRITTEN.starred}%`, `%${TASK_TITLE}%`]);
  // The message that told Carine about her task goes with it.
  await c.query("DELETE FROM comms_message WHERE sender_user_id = $1 AND body LIKE '%please take care of this task%'", [who.brice.user_id]);
  await c.query("DELETE FROM ai_conversation WHERE user_id = $1", [who.brice.user_id]);
}

/**
 * Brice's notebook at one point of the story:
 *   "blank"    the older notes only, and no meeting: opening My Notes from any screen
 *   "meeting"  the same, with the meeting going on
 *   "met"      the meeting's note as he typed it
 *   "spoken"   and with what he dictated in it
 *   "task"     and its first thing to do given to Carine (`status`: how far she is). Every stage after it keeps that
 *              task, in progress: it is the same note
 *   "file"     the note about the client's file
 *   "rung"     the meeting's note has just rung
 *   "own"      a list for himself
 */
async function lay(stage, { status = stage === "task" ? "TO_DO" : "IN_PROGRESS" } = {}) {
  return with_(async (c) => {
    const who = await people(c);
    const me = who.brice.user_id;
    await clockIn(c, who);
    await forgetTakes(c, who);
    await c.query("DELETE FROM user_note WHERE user_id = $1", [me]);
    await c.query("UPDATE calendar_event SET is_deleted = true WHERE calendar_event_id = $1", [ID.meeting]);
    const ago = (days, minutes = 0) => new Date(Date.now() - days * 86400_000 - minutes * 60_000).toISOString();
    for (const n of OLDER) await writeNote(c, me, { ...n, id: `5a3c1f00-0000-4000-8000-00000000002${n.n}`, at: ago(n.daysAgo, 35) });
    if (stage === "blank") return;

    const when = await layMeeting(c, who);
    if (stage === "meeting") return;
    const upTo = ["met", "spoken"].includes(stage) ? stage : "task";
    const task = upTo === "task" ? await layTask(c, who, status) : null;
    await writeNote(c, me, {
      id: ID.meetingNote, title: MEETING.title, at: ago(0, 2), content: meetingContent(when, who, upTo, task),
      links: [{ ref: `calendar_event:${ID.meeting}`, label: MEETING.title }],
      ...(stage === "rung" ? { remindAt: ago(0, 1) } : {}),
    });
    // The meeting is over for every stage after it: a blank note does not offer it again.
    if (stage !== "met") await c.query("UPDATE calendar_event SET is_deleted = true WHERE calendar_event_id = $1", [ID.meeting]);
    if (stage === "file") {
      const file = await ensureFile(c, who);
      await writeNote(c, me, { id: ID.fileNote, title: "", at: ago(1, 20), content: [p(WRITTEN.file)], links: [{ ref: `dossier:${file.dossier_id}`, label: file.ref }] });
    }
    if (stage === "rung") await ring(c);
    if (stage === "own") {
      await writeNote(c, me, {
        id: ID.ownNote, title: "This week, for me", at: ago(0, 1),
        content: [todo([["Renew my driving licence", true], ["Book the dentist", true], ["Buy a birthday card for Mum", true]])],
      });
    }
  });
}

/** Carine's task, made from the note's line as Make a Task makes it. Returns its id, for the line to carry. */
async function layTask(c, who, status) {
  const row = await require("../../src/modules/dashboard/workspace/tasks.service").createTask(c, ctxOf(who.brice), {
    title: TASK_TITLE, status, priority: "NORMAL", assigned_to: who.carine.user_id,
  });
  return row.task_id;
}

/** The reminder rings, by the product's own sweep: the bell shows it, and no email is sent from a filming copy. */
async function ring(c) {
  const { notify } = require("../../src/modules/notification/notification.service");
  await require("../../src/modules/dashboard/notes/notes.service").ringDue(c, { notify });
}

/** The meeting's note as Send in Chat put it in the Kribi group a moment ago, for the shot on the other side. */
const laySent = () => with_(async (c) => {
  const who = await people(c);
  const { rows } = await c.query("SELECT start_at, end_at FROM calendar_event WHERE calendar_event_id = $1", [ID.meeting]);
  const words = meetingContent({ start: new Date(rows[0].start_at), end: new Date(rows[0].end_at) }, who, "spoken");
  const said = [];
  for (const n of words) {
    if (n.type === "taskList") for (const i of n.content) said.push(`${i.attrs.checked ? "☑" : "☐"} ${i.content[0].content[0].text}`);
    else said.push(...(n.type === "heading" ? [""] : []), n.content[0].text);
  }
  await c.query(
    `INSERT INTO comms_message (group_id, sender_user_id, body, created_at, delivery)
     SELECT group_id, $1, $2, now() - interval '20 seconds', 'READ' FROM comms_group WHERE name = 'Kribi Imports'`,
    [who.brice.user_id, `${MEETING.title}\n\n${said.join("\n")}`],
  );
});

/** Brice's note `title`, changed on another of his devices: one line more, and one version further. */
const changeElsewhere = (title) => with_(async (c) => {
  const { rows } = await c.query(
    `SELECT n.note_id, n.title, n.doc FROM user_note n JOIN app_user u USING (user_id)
      WHERE lower(u.email::text) = lower($1) AND n.title = $2 ORDER BY n.updated_at DESC LIMIT 1`,
    [emailOf("brice"), title],
  );
  if (!rows[0]) throw new Error(`No note "${title}" was saved before the connection went.`);
  const doc = myNote.cleanDoc({ type: "doc", content: [...rows[0].doc.content, p("Contact on site: the warehouse manager")] });
  const d = myNote.digest({ title, doc });
  await c.query(
    "UPDATE user_note SET doc = $2, label = $3, snippet = $4, body_text = $5, rev = rev + 1, updated_at = now() WHERE note_id = $1",
    [rows[0].note_id, JSON.stringify(doc), d.label, d.snippet, d.text],
  );
});

/** The file's page, for a shot that starts on it. */
const filePath = () => with_(async (c) => `/operations/files/${(await ensureFile(c, await people(c))).dossier_id}`);

/** Brice writes emails too: Operations does not by itself, so he has it as his own extra access, as a person would. */
async function ensureMailFor(c, person) {
  const code = `PERSONAL_${person.user_id.replace(/-/g, "").slice(0, 16).toUpperCase()}`;
  await c.query(
    `INSERT INTO role (code, name, description, is_system, personal_user_id)
     SELECT $1, $2, 'Access given to this one person on top of their roles.', false, $3
      WHERE NOT EXISTS (SELECT 1 FROM role WHERE personal_user_id = $3)`,
    [code, `Own access: ${person.full_name}`, person.user_id],
  );
  const { rows } = await c.query("SELECT role_id FROM role WHERE personal_user_id = $1", [person.user_id]);
  await c.query("INSERT INTO user_role (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [person.user_id, rows[0].role_id]);
  await c.query(
    `INSERT INTO permission (role_id, module_key, can_read, can_create) VALUES ($1, 'MOD-72', true, true)
     ON CONFLICT (role_id, module_key) DO UPDATE SET can_read = true, can_create = true`,
    [rows[0].role_id],
  );
}

/**
 * The people of the story are at work: clocked in some three hours before each shot, so the bar at the top reads the
 * hours of one day. The sample's own shifts of 1 December are still open, and would read weeks; they end that evening.
 */
const ON_SHIFT = Object.freeze({ nadege: 212, brice: 199, carine: 187 });
async function clockIn(c, who) {
  await c.query("UPDATE attendance_log SET clock_out_at = date_trunc('day', clock_in_at) + interval '16 hours' WHERE clock_out_at IS NULL AND clock_in_at < now() - interval '16 hours'");
  for (const [key, minutes] of Object.entries(ON_SHIFT)) {
    const { rows: [me] } = await c.query("SELECT employee_id FROM app_user WHERE user_id = $1", [who[key].user_id]);
    const since = new Date(Date.now() - minutes * 60_000).toISOString();
    const { rowCount } = await c.query("UPDATE attendance_log SET clock_in_at = $2 WHERE employee_id = $1 AND clock_out_at IS NULL", [me.employee_id, since]);
    if (!rowCount) await c.query("INSERT INTO attendance_log (employee_id, clock_in_at, within_geofence, geo_label, location_source, received_at) VALUES ($1, $2, true, 'Head Office', 'gps', $2)", [me.employee_id, since]);
  }
}

async function ensureNotesVideoData(log = console.warn) {
  await ground.ensureEntity(log);
  await ground.ensureCommsData(log, { anchor: new Date(Date.now() - 12 * 60_000) });
  await with_(async (c) => {
    const who = await people(c);
    const file = await ensureFile(c, who);
    await ensureWork(c, who);
    await ensureMailFor(c, who.brice);
    log(`My Notes video: ${file.ref} for ${CLIENT}, ${WORK.length} tasks`);
  });
  await lay("blank");
}

module.exports = { ensureNotesVideoData, lay, laySent, changeElsewhere, filePath, ID, MEETING, CLIENT, FILE_TITLE, WRITTEN, TASK_TITLE, liveClient, with_, people, clockIn };
