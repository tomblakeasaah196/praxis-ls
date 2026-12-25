"use strict";
/**
 * My Notes against a REAL tenant database: two people, two devices, the search,
 * the pages, what a note is about, its reminder, Tidy Up and the way back, and
 * what the nightly job erases.
 *
 * One transaction for the suite, rolled back at the end. Runs only with
 * DATABASE_URL and TEST_ENTITY_ID; self-skips otherwise.
 */
const { randomUUID } = require("node:crypto");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

const doc = (...lines) => ({
  type: "doc",
  content: lines.map((l) => {
    const starred = l.startsWith("*");
    return { type: "paragraph", ...(starred ? { attrs: { starred: true } } : {}), content: [{ type: "text", text: starred ? l.slice(1) : l }] };
  }),
});

d("My Notes (real Postgres)", () => {
  let pool;
  let c;
  let service;
  const me = {};
  const other = {};

  const save = (userId, noteId, lines, over = {}) =>
    service.save(c, { userId, noteId, title: "", doc: doc(...lines), baseRev: 0, ...over });
  const list = (userId, over = {}) => service.list(c, { userId, view: "notes", limit: 50, ...over });
  const ids = (page) => page.notes.map((n) => n.note_id);

  async function person(name, extra = {}) {
    const { rows } = await c.query(
      "INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, $2, 'x') RETURNING user_id",
      [`notes-${name}-${Date.now()}-${Math.random()}@example.test`, name],
    );
    for (const [k, v] of Object.entries(extra)) await c.query(`UPDATE app_user SET ${k} = $2 WHERE user_id = $1`, [rows[0].user_id, v]);
    return rows[0].user_id;
  }

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    c = await pool.connect();
    await c.query("BEGIN");
    service = require("../../src/modules/dashboard/notes/notes.service");
    me.id = await person("me");
    other.id = await person("other");
  });

  afterAll(async () => {
    if (c) {
      await c.query("ROLLBACK");
      c.release();
    }
    if (pool) await pool.end();
  });

  test("another person can do nothing at all to a note, knowing its id", async () => {
    const id = randomUUID();
    await save(me.id, id, ["Salary review"]);
    const theirs = { userId: other.id, noteId: id };
    await expect(service.get(c, theirs)).rejects.toMatchObject({ code: "NOTE_NOT_FOUND" });
    await expect(service.star(c, { ...theirs, starred: true })).rejects.toMatchObject({ code: "NOTE_NOT_FOUND" });
    await expect(service.setDeleted(c, { ...theirs, deleted: true })).rejects.toMatchObject({ code: "NOTE_NOT_FOUND" });
    await expect(service.erase(c, theirs)).rejects.toMatchObject({ code: "NOTE_NOT_FOUND" });
    await expect(save(other.id, id, ["Mine now"])).rejects.toMatchObject({ code: "NOTE_CHANGED" });
    await expect(save(other.id, id, ["Mine now"], { baseRev: 1 })).rejects.toMatchObject({ code: "NOTE_CHANGED" });
    // Even the very words of the note do not tell them it exists.
    await expect(save(other.id, id, ["Salary review"])).rejects.toMatchObject({ code: "NOTE_CHANGED" });
    expect(ids(await list(other.id))).toEqual([]);
    expect(ids(await list(other.id, { q: "salary" }))).toEqual([]);
    expect((await service.get(c, { userId: me.id, noteId: id })).doc).toEqual(doc("Salary review"));
  });

  test("two devices: the second is refused, a repeated save is not", async () => {
    const id = randomUUID();
    await save(me.id, id, ["one"]);
    await expect(save(me.id, id, ["one"])).resolves.toMatchObject({ rev: 1 });
    await expect(save(me.id, id, ["one", "two"], { baseRev: 1 })).resolves.toMatchObject({ rev: 2 });
    await expect(save(me.id, id, ["one", "two"], { baseRev: 1 })).resolves.toMatchObject({ rev: 2 });
    await expect(save(me.id, id, ["one", "three"], { baseRev: 1 })).rejects.toMatchObject({ code: "NOTE_CHANGED" });
    expect((await service.get(c, { userId: me.id, noteId: id })).doc).toEqual(doc("one", "two"));
  });

  test("search finds any word whatever its accents, and a percent sign is only a percent sign", async () => {
    const id = randomUUID();
    await save(me.id, id, ["Port", "Dédouanement à 40% demain"]);
    expect(ids(await list(me.id, { q: "DEDOUANEMENT" }))).toEqual([id]);
    expect(ids(await list(me.id, { q: "40%" }))).toEqual([id]);
    expect(ids(await list(me.id, { q: "4%n" }))).toEqual([]);
    expect((await list(me.id, { q: "dedouan" })).notes[0].snippet).toContain("Dédouanement");
  });

  test("pages neither repeat nor skip a note written in the same instant", async () => {
    const who = await person("pages");
    for (let i = 0; i < 7; i += 1) await save(who, randomUUID(), [`n${i}`]);
    const seen = [];
    let before;
    do {
      const page = await list(who, { limit: 3, before });
      seen.push(...ids(page));
      before = page.next;
    } while (before);
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
  });

  test("starred lines come with their note, and a star does not move the note in the list", async () => {
    const who = await person("stars");
    const [a, b] = [randomUUID(), randomUUID()];
    await save(who, a, ["Rates", "*Hold the price to 31 January"]);
    await c.query("UPDATE user_note SET updated_at = now() - interval '2 days' WHERE note_id = $1", [a]);
    await save(who, b, ["Later"]);
    await service.star(c, { userId: who, noteId: a, starred: true });
    const page = await list(who);
    expect(ids(page)).toEqual([b, a]);
    expect(page.starred.map((n) => n.note_id)).toEqual([a]);
    expect(await service.starredLines(c, { userId: who })).toMatchObject([
      { note_id: a, label: "Rates", starred_lines: [{ text: "Hold the price to 31 January" }] },
    ]);
  });

  test("deleted, brought back, and erased only from Recently Deleted", async () => {
    const who = await person("trash");
    const id = randomUUID();
    await save(who, id, ["*Old"]);
    await expect(service.erase(c, { userId: who, noteId: id })).rejects.toMatchObject({ code: "NOTE_NOT_FOUND" });
    await service.setDeleted(c, { userId: who, noteId: id, deleted: true });
    expect(ids(await list(who))).toEqual([]);
    expect(await service.starredLines(c, { userId: who })).toEqual([]);
    expect(ids(await list(who, { view: "trash" }))).toEqual([id]);
    await expect(save(who, id, ["written elsewhere"], { baseRev: 1 })).rejects.toMatchObject({ code: "NOTE_CHANGED" });
    await service.setDeleted(c, { userId: who, noteId: id, deleted: false });
    expect(ids(await list(who))).toEqual([id]);
    await service.setDeleted(c, { userId: who, noteId: id, deleted: true });
    await service.erase(c, { userId: who, noteId: id });
    expect(ids(await list(who, { view: "trash" }))).toEqual([]);
  });

  test("the nightly job gives a leaver 90 days from the closing, and the trash 30", async () => {
    const [left, suspended, back] = [
      await person("left", { status: "SUSPENDED", archived_at: new Date(0) }),
      await person("suspended", { status: "SUSPENDED" }),
      await person("back", { status: "SUSPENDED", archived_at: new Date(0) }),
    ];
    for (const who of [left, suspended, back]) await save(who, randomUUID(), ["kept"]);
    const kept = async (who) => (await list(who)).notes.length;
    const age = (who, days) => c.query("UPDATE user_note_closure SET closed_at = now() - make_interval(days => $2) WHERE user_id = $1", [who, days]);

    // An account archived long ago still gets its 90 days from tonight.
    await service.nightly(c);
    expect([await kept(left), await kept(suspended), await kept(back)]).toEqual([1, 1, 1]);
    await age(left, 89);
    await service.nightly(c);
    expect(await kept(left)).toBe(1);

    // One opened again starts over; one still closed is erased on the 91st.
    await age(left, 91);
    await age(back, 91);
    await c.query("UPDATE app_user SET status = 'ACTIVE', archived_at = NULL WHERE user_id = $1", [back]);
    await service.nightly(c);
    expect([await kept(left), await kept(suspended), await kept(back)]).toEqual([0, 1, 1]);

    const [old, recent] = [randomUUID(), randomUUID()];
    for (const [id, days] of [[old, 31], [recent, 29]]) {
      await save(back, id, ["x"]);
      await c.query("UPDATE user_note SET deleted_at = now() - make_interval(days => $2) WHERE note_id = $1", [id, days]);
    }
    await service.nightly(c);
    expect(ids(await list(back, { view: "trash" }))).toEqual([recent]);
  });

  /* ── the working tools (15830) ─────────────────────────────────────────── */

  const link = (type, label) => ({ ref: `${type}:${randomUUID()}`, label });

  test("a note is found by what it is about, by its writer only, and a save that says nothing of links keeps them", async () => {
    const id = randomUUID();
    const file = link("dossier", "SLAS-2026-0142");
    await save(me.id, id, ["Rates"], { links: [file] });
    await save(me.id, id, ["Rates agreed"], { baseRev: 1 });
    expect((await service.get(c, { userId: me.id, noteId: id })).links).toEqual([file]);
    expect(ids(await list(me.id, { q: "slas-2026-0142" }))).toEqual([id]);
    const repo = require("../../src/modules/dashboard/notes/notes.repo");
    expect((await repo.linkedTo(c, me.id, file.ref, 5)).map((n) => n.note_id)).toEqual([id]);
    expect(await repo.linkedTo(c, other.id, file.ref, 5)).toEqual([]);
    await save(me.id, id, ["Rates agreed"], { baseRev: 2, links: [] });
    expect((await service.get(c, { userId: me.id, noteId: id })).links).toEqual([]);
  });

  test("the meeting now is one they are in, did not decline, and that is not a whole day", async () => {
    const guest = await person("Carine Fokou");
    const event = async (title, over = {}) => {
      const e = { from: "-5 minutes", to: "55 minutes", all_day: false, by: guest, ...over };
      const { rows } = await c.query(
        `INSERT INTO calendar_event (title, start_at, end_at, all_day, created_by)
         VALUES ($1, now() + $2::interval, now() + $3::interval, $4, $5) RETURNING calendar_event_id`,
        [title, e.from, e.to, e.all_day, e.by],
      );
      return rows[0].calendar_event_id;
    };
    const invite = (id, who, status) =>
      c.query("INSERT INTO calendar_participant (calendar_event_id, user_id, response_status) VALUES ($1, $2, $3)", [id, who, status]);
    const now = async (over = {}) => (await service.around(c, { userId: me.id, ref: null, allow: new Set(), calendar: true, ...over })).meeting;

    await event("Somebody else's");
    expect(await now()).toBeNull();
    await invite(await event("Declined"), me.id, "DECLINED");
    await event("A holiday", { all_day: true, by: me.id });
    await event("In an hour", { from: "60 minutes", to: "120 minutes", by: me.id });
    await event("Over", { from: "-90 minutes", to: "-1 minutes", by: me.id });
    expect(await now()).toBeNull();
    const mine = await event("Weekly operations meeting");
    await invite(mine, me.id, "INVITED");
    await invite(mine, guest, "ACCEPTED");
    await c.query("INSERT INTO calendar_participant (calendar_event_id, external_name, response_status) VALUES ($1, 'Total Energies', 'INVITED')", [mine]);
    const note = randomUUID();
    await save(me.id, note, ["Agenda"], { links: [{ ref: `calendar_event:${mine}`, label: "Weekly operations meeting" }] });
    const found = await now();
    expect(found).toMatchObject({ ref: `calendar_event:${mine}`, label: "Weekly operations meeting" });
    expect([...found.people].sort()).toEqual(["Carine Fokou", "Total Energies"]);
    expect(found.notes.map((n) => n.note_id)).toEqual([note]);
    expect(await now({ calendar: false })).toBeNull();
  });

  test("a reminder rings once, for its writer, and says the note's name", async () => {
    const id = randomUUID();
    await save(me.id, id, ["Call the transporter"]);
    await expect(service.remind(c, { userId: me.id, noteId: id, at: "2020-01-01T08:00:00Z" })).rejects.toMatchObject({ code: "REMINDER_IN_THE_PAST" });
    await expect(service.remind(c, { userId: other.id, noteId: id, at: "2100-01-01T08:00:00Z" })).rejects.toMatchObject({ code: "NOTE_NOT_FOUND" });
    expect((await service.remind(c, { userId: me.id, noteId: id, at: "2100-01-01T08:00:00Z" })).remind_at).toBeTruthy();
    const told = [];
    const notify = async (_c, m) => told.push(m);
    await service.ringDue(c, { notify });
    expect(told).toEqual([]);
    await c.query("UPDATE user_note SET remind_at = now() - interval '1 minute' WHERE note_id = $1", [id]);
    await service.ringDue(c, { notify });
    await service.ringDue(c, { notify });
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ userId: me.id, body: "Call the transporter", fr: { title: "Rappel de Mes notes", body: "Call the transporter" }, url: `/workspace/notes?note=${id}` });
    expect((await list(me.id)).notes.find((n) => n.note_id === id).remind_at).toBeNull();
    // Put on again after it rang: it is a new one.
    expect((await service.remind(c, { userId: me.id, noteId: id, at: "2100-01-01T08:00:00Z" })).remind_at).toBeTruthy();
    expect((await service.remind(c, { userId: me.id, noteId: id, at: null })).remind_at).toBeNull();
  });

  test("a reminder on a deleted note, or of somebody who left, does not ring", async () => {
    const left = await person("left-reminder");
    const [gone, theirs] = [randomUUID(), randomUUID()];
    await save(me.id, gone, ["x"]);
    await save(left, theirs, ["y"]);
    await service.setDeleted(c, { userId: me.id, noteId: gone, deleted: true });
    await c.query("UPDATE user_note SET remind_at = now() - interval '1 minute' WHERE note_id = ANY($1)", [[gone, theirs]]);
    await c.query("UPDATE app_user SET status = 'SUSPENDED' WHERE user_id = $1", [left]);
    const told = [];
    await service.ringDue(c, { notify: async (_c, m) => told.push(m) });
    expect(told).toEqual([]);
  });

  test("Tidy Up replaces the words; Put Mine Back returns them and keeps what was written since", async () => {
    const assist = require("../../src/modules/dashboard/notes/notes.assist");
    const repo = require("../../src/modules/dashboard/notes/notes.repo");
    const { myNote } = require("@praxis/shared");
    const id = randomUUID();
    const typed = doc("*call the transpoter", "pay");
    const tidied = { title: "", doc: doc("*Call the transporter", "Pay") };
    const mine = { userId: me.id, noteId: id };
    const tidy = async () => {
      const { rev } = await service.get(c, mine);
      expect(await repo.tidy(c, me.id, id, { ...tidied, ...myNote.digest(tidied) }, rev)).toBe(true);
    };
    await service.save(c, { ...mine, title: "", doc: typed, baseRev: 0 });
    expect((await service.get(c, mine)).tidy).toBeNull();
    await tidy();
    let now = await service.get(c, mine);
    expect(now.doc).toEqual(tidied.doc);
    expect(now.tidy).toMatchObject({ kept: false });
    await assist.keepTidy(c, mine);
    expect((await service.get(c, mine)).tidy).toMatchObject({ kept: true });

    // Nobody else can put it back, and nothing was written since: no copy.
    await expect(assist.putBack(c, { userId: other.id, noteId: id })).rejects.toMatchObject({ code: "NOTE_ORIGINAL_GONE" });
    let back = await assist.putBack(c, mine);
    expect(back.copy_id).toBeNull();
    expect(back.note).toMatchObject({ doc: typed, tidy: null });
    await expect(assist.putBack(c, mine)).rejects.toMatchObject({ code: "NOTE_ORIGINAL_GONE" });

    await tidy();
    now = await service.get(c, mine);
    await service.save(c, { ...mine, title: "", doc: doc("*Call the transporter", "Pay", "He said yes"), baseRev: now.rev });
    back = await assist.putBack(c, mine);
    expect(back.note.doc).toEqual(typed);
    expect((await service.get(c, { userId: me.id, noteId: back.copy_id })).doc).toEqual(doc("*Call the transporter", "Pay", "He said yes"));

    // And the original is let go of after 30 days.
    await tidy();
    await c.query("UPDATE user_note SET tidied_at = now() - interval '31 days' WHERE note_id = $1", [id]);
    await service.nightly(c);
    now = await service.get(c, mine);
    expect(now).toMatchObject({ tidy: null, doc: tidied.doc });
  });

  test("Praxis AI finds the asker's notes by any of the words, the closest first, and nobody else's", async () => {
    const { searchMyNotes } = require("../../src/modules/dashboard/notes/notes.ai");
    const who = await person("asker");
    const [a, b] = [randomUUID(), randomUUID()];
    await save(who, a, ["Somdiaa", "They accept 45 days"]);
    await save(who, b, ["Transporteur", "Somdiaa: délai de livraison 3 jours"]);
    await save(other.id, randomUUID(), ["Somdiaa delivery secret"]);
    const found = await searchMyNotes(c, { words: "Somdiaa delai livraison" }, { user_id: who });
    expect(found.notes.map((n) => n.link)).toEqual([`/workspace/notes?note=${b}`, `/workspace/notes?note=${a}`]);
    expect(JSON.stringify(found)).not.toContain("secret");
    expect((await searchMyNotes(c, {}, { user_id: who })).notes).toHaveLength(2);
    expect((await searchMyNotes(c, { words: "douane" }, { user_id: who })).notes).toEqual([]);
    expect(await searchMyNotes(c, { words: "Somdiaa" }, null)).toEqual({ notes: [] });
  });

  test("the page prints on the company's letterhead, with what was typed escaped", async () => {
    const { noteHtml } = require("../../src/modules/documents/template/template.service");
    const note = { title: "Réunion <b>", doc: doc("*Prix < 45 000", "Suite"), links: [{ label: "SLAS-1" }], author: "Brice Mbarga", updated_at: new Date() };
    const html = await noteHtml(c, { note, lang: "fr" });
    expect(html).toContain("Prix &lt; 45 000");
    expect(html).toContain("Rédigé par");
    expect(html).not.toContain("Réunion <b>");
  });
});
