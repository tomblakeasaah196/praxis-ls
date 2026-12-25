"use strict";
/** My Notes: saving from two devices, the list, ⌘K and the nightly job. */
const mockRepo = {
  list: jest.fn(), starredNotes: jest.fn(async () => []), starredLines: jest.fn(), get: jest.fn(), insert: jest.fn(), update: jest.fn(),
  same: jest.fn(async () => null), setStarred: jest.fn(), setDeleted: jest.fn(), erase: jest.fn(), count: jest.fn(async () => 0),
  syncClosures: jest.fn(), purge: jest.fn(),
};
jest.mock("../../src/modules/dashboard/notes/notes.repo", () => mockRepo);
const mockRegistry = { listActiveTenants: jest.fn(), withTenantConnection: jest.fn() };
jest.mock("../../src/services/tenant/registry.service", () => mockRegistry);
const mockCapture = jest.fn();
jest.mock("../../src/shared/observability/capture", () => ({ captureIfOurs: mockCapture }));

const service = require("../../src/modules/dashboard/notes/notes.service");
const provider = require("../../src/modules/dashboard/notes/notes.search");
const nightly = require("../../src/jobs/handlers/notes-retention");

const C = {};
const doc = (text) => ({ type: "doc", content: [{ type: "paragraph", content: text ? [{ type: "text", text }] : [] }] });
const row = (over = {}) => ({ note_id: "n1", label: "A", snippet: "", is_starred: false, starred_count: 0, todo_total: 0, todo_done: 0, rev: 1, cursor: "c-n1", ...over });
const save = (over = {}) => service.save(C, { userId: "u1", noteId: "n1", title: "", doc: doc("Hello"), baseRev: 0, ...over });

beforeEach(() => jest.clearAllMocks());

describe("saving", () => {
  test("a new note is inserted with what the list needs beside it", async () => {
    mockRepo.insert.mockResolvedValueOnce(row({ body_text: "Hello" }));
    const out = await save();
    expect(mockRepo.insert).toHaveBeenCalledWith(C, "u1", "n1", expect.objectContaining({ label: "Hello", text: "Hello" }));
    expect(out).toMatchObject({ note_id: "n1", rev: 1 });
    expect(out).not.toHaveProperty("body_text");
  });

  test("a save whose answer was lost is answered again, not refused", async () => {
    mockRepo.update.mockResolvedValueOnce(null);
    mockRepo.same.mockResolvedValueOnce(row({ rev: 4 }));
    await expect(save({ baseRev: 3 })).resolves.toMatchObject({ rev: 4 });
  });

  test.each([0, 3])("over another device's words it writes nothing and says so (base_rev %i)", async (baseRev) => {
    mockRepo[baseRev ? "update" : "insert"].mockResolvedValueOnce(null);
    await expect(save({ baseRev })).rejects.toMatchObject({ code: "NOTE_CHANGED", status: 409 });
  });

  test("a blank note is never kept", async () => {
    await expect(save({ title: "  ", doc: doc("") })).rejects.toMatchObject({ code: "NOTE_BLANK", status: 422 });
    expect(mockRepo.insert).not.toHaveBeenCalled();
  });

  test("a full notebook refuses a new note and still saves the old ones", async () => {
    mockRepo.count.mockResolvedValueOnce(service.MAX_NOTES);
    await expect(save()).rejects.toMatchObject({ code: "NOTE_LIMIT" });
    mockRepo.update.mockResolvedValueOnce(row({ rev: 2 }));
    await expect(save({ baseRev: 1 })).resolves.toMatchObject({ rev: 2 });
  });
});

describe("the list", () => {
  test("says where the next page starts only when there is one, and brings the starred with the first", async () => {
    mockRepo.list.mockResolvedValueOnce([row(), row({ note_id: "n2", cursor: "c-n2" }), row({ note_id: "n3" })]);
    mockRepo.starredNotes.mockResolvedValueOnce([row({ note_id: "old", is_starred: true })]);
    const first = await service.list(C, { userId: "u1", view: "notes", limit: 2 });
    expect(first.notes.map((n) => n.note_id)).toEqual(["n1", "n2"]);
    expect(first.next).toBe("c-n2");
    expect(first.starred.map((n) => n.note_id)).toEqual(["old"]);

    mockRepo.list.mockResolvedValueOnce([row()]);
    const second = await service.list(C, { userId: "u1", view: "notes", limit: 2, before: "c-n2" });
    expect(second).toMatchObject({ next: null, starred: [] });
  });

  test("a search shows the line that holds the words", async () => {
    mockRepo.list.mockResolvedValueOnce([row({ body_text: "Agenda\nAppeler l'hôtel demain" })]);
    const { notes } = await service.list(C, { userId: "u1", view: "notes", q: "HOTEL", limit: 5 });
    expect(notes[0].snippet).toBe("Appeler l'hôtel demain");
  });

  test("somebody else's note reads as one that does not exist", async () => {
    mockRepo.get.mockResolvedValueOnce(null);
    await expect(service.get(C, { userId: "u1", noteId: "x" })).rejects.toMatchObject({ code: "NOTE_NOT_FOUND", status: 404 });
  });
});

describe("⌘K", () => {
  test("answers for the person asking, and for nobody when there is none", async () => {
    expect(await provider.gate(C, null)).toBeNull();
    expect(await provider.search(C, { term: "x", limit: 5 })).toEqual([]);
    expect(mockRepo.list).not.toHaveBeenCalled();
    mockRepo.list.mockResolvedValueOnce([row({ body_text: "x" })]);
    const items = await provider.search(C, { term: "x", limit: 5, context: await provider.gate(C, { user_id: "u1" }) });
    expect(mockRepo.list).toHaveBeenCalledWith(C, "u1", expect.objectContaining({ table: "user_note" }));
    expect(items[0]).toMatchObject({ type: "my_note", title: "A", url: "/workspace/notes?note=n1" });
  });

  test("reads the live notes when the TEST data is on screen", async () => {
    const sandbox = { [Symbol.for("praxis.conn.env")]: "sandbox" };
    mockRepo.list.mockResolvedValueOnce([]);
    await provider.search(sandbox, { term: "x", limit: 5, context: { userId: "u1" } });
    expect(mockRepo.list).toHaveBeenCalledWith(sandbox, "u1", expect.objectContaining({ table: "live.user_note" }));
  });
});

describe("the nightly job", () => {
  test("walks every tenant's live schema, and one that fails does not stop the rest", async () => {
    mockRegistry.listActiveTenants.mockResolvedValue([{ slug: "a" }, { slug: "b" }]);
    mockRegistry.withTenantConnection.mockImplementation(async (meta, env, fn) => {
      if (meta.slug === "a") throw new Error("down");
      return fn({ query: jest.fn(async () => ({ rows: [], rowCount: 0 })) });
    });
    mockRepo.purge.mockResolvedValueOnce({ trash: 2, left: 1 });
    await expect(nightly()).resolves.toEqual({ tenants: 2, trash: 2, left: 1, failed: 1 });
    expect(mockRegistry.withTenantConnection.mock.calls.map((x) => x[1])).toEqual(["live", "live"]);
    expect(mockCapture).toHaveBeenCalledTimes(1);
  });
});
