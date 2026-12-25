"use strict";
/**
 * My Notes against a REAL tenant database: two people, two devices, the search,
 * the pages, and what the nightly job erases.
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
});
