/**
 * My Notes: nothing typed is lost, and nothing is overwritten.
 *
 * The engine is driven as the window drives it, against a stand-in for the
 * server that refuses a stale version as the real one does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NoteDoc } from "@shared";
import { ApiError } from "@/lib/api-client";
import { queryClient } from "@/lib/query-client";

const api = vi.hoisted(() => ({ saveNote: vi.fn(), getNote: vi.fn(), starNote: vi.fn(), removeNote: vi.fn(), remindMe: vi.fn(), tidyNote: vi.fn(), keepTidied: vi.fn(), undoTidy: vi.fn() }));
vi.mock("@/lib/notes-api", () => api);
vi.mock("@/lib/fault-capture", () => ({ reportFailure: vi.fn() }));

import * as S from "./note-sessions";

const doc = (text: string): NoteDoc => ({ type: "doc", content: [{ type: "paragraph", content: text ? [{ type: "text", text }] : [] }] }) as NoteDoc;
const textOf = (d: unknown) => JSON.stringify(d).match(/"text":"([^"]*)"/)?.[1] ?? "";
const KEPT = "praxis.notes.unsaved.me";
const kept = () => Object.values(JSON.parse(localStorage.getItem(KEPT) || "{}")) as { title: string; doc: NoteDoc }[];
const offline = () => new ApiError("NETWORK", "No connection", 0);

/** The server's notes, by id. */
const server = new Map<string, { rev: number; title: string; doc: NoteDoc; is_starred: boolean }>();
const row = (id: string) => ({ note_id: id, label: "", snippet: "", starred_count: 0, todo_total: 0, todo_done: 0, created_at: "", updated_at: "2026-12-25T08:00:00Z", deleted_at: null, ...server.get(id)! });

let stop: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  server.clear();
  api.saveNote.mockImplementation(async (id: string, b: { title: string; doc: NoteDoc; base_rev: number }) => {
    const has = server.get(id);
    if ((has?.rev ?? 0) !== b.base_rev) throw new ApiError("NOTE_CHANGED", "Changed", 409);
    server.set(id, { rev: b.base_rev + 1, title: b.title, doc: b.doc, is_starred: has?.is_starred ?? false });
    return row(id);
  });
  api.getNote.mockImplementation(async (id: string) => {
    if (!server.has(id)) throw new ApiError("NOTE_NOT_FOUND", "Gone", 404);
    return row(id);
  });
  api.starNote.mockImplementation(async (id: string, on: boolean) => {
    server.get(id)!.is_starred = on;
    return row(id);
  });
  api.removeNote.mockImplementation(async (id: string) => {
    const r = row(id);
    server.delete(id);
    return r;
  });
  stop = S.startNotes("me");
});
afterEach(() => {
  stop();
  queryClient.clear();
  vi.useRealTimers();
  vi.clearAllMocks();
});
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("saving by itself", () => {
  it("saves once, a moment after the last key", async () => {
    const k = S.startNote();
    for (const t of ["C", "Ca", "Call"]) {
      S.write(k, { doc: doc(t) });
      await pass(200);
    }
    expect(api.saveNote).not.toHaveBeenCalled();
    await pass(800);
    expect(api.saveNote).toHaveBeenCalledTimes(1);
    expect(S.sessionOf(k)).toMatchObject({ rev: 1, save: "saved" });
    expect(localStorage.getItem(KEPT)).toBeNull();
  });

  it("does not wait for somebody who never pauses", async () => {
    const k = S.startNote();
    for (let i = 0; i < 30; i++) {
      S.write(k, { doc: doc("x".repeat(i + 1)) });
      await pass(200);
    }
    expect(api.saveNote).toHaveBeenCalled();
  });

  it("never saves a blank note", async () => {
    const k = S.startNote();
    S.write(k, { doc: doc("   ") });
    await pass(6000);
    S.leave(k);
    await pass(1000);
    expect(api.saveNote).not.toHaveBeenCalled();
    expect(S.sessionOf(k)).toBeNull();
  });

  it("goes on from what was saved when more is typed meanwhile", async () => {
    let land = () => {};
    const k = S.startNote();
    const real = api.saveNote.getMockImplementation()!;
    api.saveNote.mockImplementationOnce(async (...a) => {
      await new Promise<void>((r) => { land = r; });
      return real(...a);
    });
    S.write(k, { doc: doc("one") });
    await pass(700);
    S.write(k, { doc: doc("one two") });
    land();
    await pass(1500);
    expect(api.saveNote).toHaveBeenCalledTimes(2);
    expect(textOf(server.get(S.sessionOf(k)!.id)!.doc)).toBe("one two");
    expect(S.sessionOf(k)).toMatchObject({ rev: 2, save: "saved" });
  });
});

describe("without a connection", () => {
  it("keeps the words on the device, says so, and sends them when it can", async () => {
    api.saveNote.mockRejectedValueOnce(offline());
    const k = S.startNote();
    S.write(k, { title: "Port visit", doc: doc("Gate 4") });
    await pass(800);
    expect(S.sessionOf(k)!.save).toBe("waiting");
    expect(kept()).toHaveLength(1);
    await pass(3000);
    expect(S.sessionOf(k)!.save).toBe("saved");
    expect(kept()).toHaveLength(0);
  });

  it("sends up on the next visit what this one could not", async () => {
    api.saveNote.mockRejectedValue(offline());
    const k = S.startNote();
    S.write(k, { doc: doc("Before the battery died") });
    await pass(800);
    const { id } = S.sessionOf(k)!;
    stop();
    expect(S.sessionOf(k)).toBeNull();
    api.saveNote.mockImplementation(async (at: string, b: { title: string; doc: NoteDoc }) => {
      server.set(at, { rev: 1, title: b.title, doc: b.doc, is_starred: false });
      return row(at);
    });
    stop = S.startNotes("me");
    await pass(100);
    expect(textOf(server.get(id)!.doc)).toBe("Before the battery died");
    expect(kept()).toHaveLength(0);
  });

  it("never shows one person's kept words to the next on the same device", async () => {
    api.saveNote.mockRejectedValue(offline());
    S.write(S.startNote(), { doc: doc("Mine") });
    await pass(800);
    api.saveNote.mockClear();
    stop();
    stop = S.startNotes("somebody-else");
    await pass(5000);
    expect(api.saveNote).not.toHaveBeenCalled();
  });

  it("tells the sign-out how many notes would be lost", async () => {
    api.saveNote.mockRejectedValue(offline());
    S.write(S.startNote(), { doc: doc("Not yet") });
    const left = S.saveEverything(1000);
    await pass(1100);
    expect(await left).toBe(1);
    api.saveNote.mockResolvedValue({ rev: 1, note_id: "x" });
    const again = S.saveEverything(1000);
    await pass(1100);
    expect(await again).toBe(0);
  });
});

describe("two devices", () => {
  it("keeps both versions, and the editor it is typed in", async () => {
    const told = vi.fn();
    const off = S.onNoteEvent(told);
    const k = S.startNote();
    S.write(k, { doc: doc("Start") });
    await pass(800);
    const first = S.sessionOf(k)!;
    server.set(first.id, { rev: 2, title: "", doc: doc("From the phone"), is_starred: false });
    S.write(k, { doc: doc("From the desk") });
    await pass(800);
    const now = S.sessionOf(k)!;
    expect(now.id).not.toBe(first.id);
    expect(now.epoch).toBe(first.epoch);
    expect(textOf(server.get(first.id)!.doc)).toBe("From the phone");
    expect(textOf(server.get(now.id)!.doc)).toBe("From the desk");
    expect(told).toHaveBeenCalledTimes(1);
    off();
  });

  it("shows what the other device wrote, when nothing here is unsaved", async () => {
    const k = S.startNote();
    S.write(k, { doc: doc("Start") });
    await pass(800);
    const { id, epoch } = S.sessionOf(k)!;
    server.set(id, { rev: 2, title: "", doc: doc("Newer"), is_starred: false });
    await S.refresh(k);
    expect(textOf(S.sessionOf(k)!.doc)).toBe("Newer");
    expect(S.sessionOf(k)!.epoch).toBe(epoch + 1);
    // Typed since: it stays as it is on screen.
    S.write(k, { doc: doc("Typing") });
    server.set(id, { rev: 3, title: "", doc: doc("Newer still"), is_starred: false });
    await S.refresh(k);
    expect(textOf(S.sessionOf(k)!.doc)).toBe("Typing");
  });
});

describe("stars, leaving and deleting", () => {
  it("saves a new note before starring it, and takes the star back when refused", async () => {
    const k = S.startNote();
    S.write(k, { doc: doc("Budget") });
    await S.star(k, true);
    expect(server.get(S.sessionOf(k)!.id)!.is_starred).toBe(true);
    api.starNote.mockRejectedValueOnce(offline());
    await expect(S.star(k, false)).rejects.toThrow();
    expect(S.sessionOf(k)!.starred).toBe(true);
  });

  it("saves at once when a note is left, and bins one emptied of everything", async () => {
    const k = S.startNote();
    S.write(k, { doc: doc("Keep me") });
    S.leave(k);
    await pass(0);
    expect(api.saveNote).toHaveBeenCalledTimes(1);
    const { id } = S.sessionOf(k)!;
    S.write(k, { doc: doc("") });
    S.leave(k);
    await pass(100);
    expect(api.removeNote).toHaveBeenCalledWith(id);
  });

  it("deletes what was typed last with the note, so Undo brings all of it back", async () => {
    const k = S.startNote();
    S.write(k, { doc: doc("Last words") });
    const id = await S.remove(k);
    expect(textOf(api.saveNote.mock.calls[0][1].doc)).toBe("Last words");
    expect(api.removeNote).toHaveBeenCalledWith(id);
    expect(S.sessionOf(k)).toBeNull();
  });

  it("opens a blank note in place of one that has gone, only when the app chose it", async () => {
    const asked = S.openSession("11111111-1111-4111-8111-111111111111");
    const chosen = S.openSession("22222222-2222-4222-8222-222222222222", { orNew: true });
    await pass(10);
    expect(S.sessionOf(asked)!.load).toBe("missing");
    expect(S.isBlankNote(chosen)).toBe(true);
  });
});

describe("what a note is about", () => {
  it("is saved with the note, and with the words kept when there is no connection", async () => {
    const k = S.startNote();
    S.link(k, { ref: "dossier:1", label: "SL-2026-0014" });
    await pass(1000);
    // A blank note is not kept for having been linked.
    expect(api.saveNote).not.toHaveBeenCalled();
    api.saveNote.mockRejectedValueOnce(offline());
    S.write(k, { title: "Customs hold" });
    await pass(1000);
    expect(kept()[0]).toMatchObject({ links: [{ ref: "dossier:1", label: "SL-2026-0014" }] });
    await pass(4000);
    expect(api.saveNote.mock.lastCall![1]).toMatchObject({ links: [{ ref: "dossier:1", label: "SL-2026-0014" }] });
    S.link(k, { ref: "dossier:1", label: "SL-2026-0014" });
    S.unlink(k, "dossier:1");
    await pass(1000);
    expect(api.saveNote.mock.lastCall![1]).toMatchObject({ links: [] });
  });

  it("adds words that arrive once the note is no longer on screen, under the rest", async () => {
    const k = S.startNote();
    S.write(k, { doc: doc("Before") });
    const { epoch } = S.sessionOf(k)!;
    S.addLines(k, ["Said while leaving"]);
    expect(S.sessionOf(k)!.epoch).toBe(epoch + 1);
    await pass(1000);
    expect(JSON.stringify(api.saveNote.mock.lastCall![1].doc)).toMatch(/Before.*Said while leaving/);
  });
});

describe("Tidy Up", () => {
  const tidied = (id: string, rev: number, more = {}) => ({ ...row(id), rev, title: "Port visit", doc: doc("Call the transporter"), links: [], remind_at: null, tidy: { at: "2026-12-25T08:00:00Z", kept: false }, ...more });
  const written = () => {
    const k = S.startNote();
    S.write(k, { doc: doc("cal transportr") });
    return k;
  };

  it("sends every word typed first, holds the note meanwhile, and puts the answer in its place", async () => {
    const k = written();
    let answer: (v: unknown) => void = () => undefined;
    api.tidyNote.mockReturnValue(new Promise((r) => { answer = r; }));
    const done = S.tidyUp(k);
    await pass(0);
    const s = S.sessionOf(k)!;
    expect(api.tidyNote).toHaveBeenCalledWith(s.id, 1);
    expect(s.tidying).toBe(true);
    S.write(k, { title: "typed meanwhile" });
    answer({ changed: true, note: tidied(s.id, 2) });
    expect(await done).toBe(true);
    expect(S.sessionOf(k)).toMatchObject({ tidying: false, rev: 2, title: "Port visit", tidy: { kept: false }, epoch: s.epoch + 1 });
    // It came from the server: there is nothing to save.
    await pass(2000);
    expect(api.saveNote).toHaveBeenCalledTimes(1);
  });

  it("leaves the note as it was when there is nothing to put right, and when it fails", async () => {
    const k = written();
    api.tidyNote.mockResolvedValueOnce({ changed: false, note: {} });
    expect(await S.tidyUp(k)).toBe(false);
    api.tidyNote.mockRejectedValueOnce(new ApiError("AI_UNAVAILABLE", "Not now", 503));
    await expect(S.tidyUp(k)).rejects.toThrow("Not now");
    expect(S.sessionOf(k)).toMatchObject({ tidying: false, tidy: null });
    expect(textOf(S.sessionOf(k)!.doc)).toBe("cal transportr");
  });

  it("does not ask for words the server does not have", async () => {
    const k = written();
    api.saveNote.mockRejectedValueOnce(offline());
    await expect(S.tidyUp(k)).rejects.toMatchObject({ code: "NOTE_NOT_SAVED" });
    expect(api.tidyNote).not.toHaveBeenCalled();
  });

  it("keeps the tidied words, or puts back what was typed and says what became of the rest", async () => {
    const k = written();
    await S.save(k);
    const { id } = S.sessionOf(k)!;
    api.tidyNote.mockResolvedValue({ changed: true, note: tidied(id, 2) });
    await S.tidyUp(k);
    api.keepTidied.mockRejectedValueOnce(offline());
    await expect(S.keepTidied(k)).rejects.toThrow();
    expect(S.sessionOf(k)!.tidy).toMatchObject({ kept: false });
    await S.keepTidied(k);
    expect(S.sessionOf(k)!.tidy).toMatchObject({ kept: true });
    api.undoTidy.mockResolvedValue({ copy_id: "n2", note: tidied(id, 3, { doc: doc("cal transportr"), tidy: null }) });
    expect(await S.putMineBack(k)).toBe(true);
    expect(S.sessionOf(k)).toMatchObject({ rev: 3, tidy: null });
    expect(textOf(S.sessionOf(k)!.doc)).toBe("cal transportr");
  });
});

it("sets a reminder on the note the server has, and shows it", async () => {
  const k = S.startNote();
  S.write(k, { title: "Call the bank" });
  api.remindMe.mockImplementation(async (id: string, at: string | null) => ({ ...row(id), remind_at: at }));
  expect(await S.remind(k, "2026-12-28T08:00")).toBe("2026-12-28T08:00");
  expect(api.saveNote).toHaveBeenCalledTimes(1);
  expect(S.sessionOf(k)!.remindAt).toBe("2026-12-28T08:00");
});

describe("a sentence taken from a document", () => {
  const from = { name: "Customs Code", page: 46 };
  const lines = (k: string) => (S.sessionOf(k)!.doc.content as { attrs?: unknown; content?: { text: string }[] }[]).map((l) => [l.content?.[0]?.text ?? "", l.attrs ? "from" : ""]);

  it("starts a note named after the document, and goes under the words of one already written", async () => {
    const k = S.startNote();
    expect(await S.addQuote(k, { text: "One", from })).toBe(true);
    expect(S.sessionOf(k)!.title).toBe("Customs Code");
    expect(lines(k)).toEqual([["One", "from"], ["", ""]]);
    S.write(k, { title: "Mine" });
    await S.addQuote(k, { text: "Two", from });
    expect(S.sessionOf(k)!.title).toBe("Mine");
    expect(lines(k)).toEqual([["One", "from"], ["Two", "from"], ["", ""]]);
  });

  it("waits for a note that is still opening, and says when it cannot be written in", async () => {
    server.set("n1", { rev: 1, title: "", doc: doc("Left earlier"), is_starred: false });
    const k = S.openSession("n1");
    expect(await S.addQuote(k, { text: "One", from })).toBe(true);
    expect(lines(k).map((l) => l[0])).toEqual(["Left earlier", "One", ""]);
    expect(await S.addQuote(S.openSession("gone"), { text: "One", from })).toBe(false);
  });
});
