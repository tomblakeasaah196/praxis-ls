"use strict";
/**
 * What Praxis AI does to a note (Tidy Up, and speech into text): who may, what
 * is held while a model works, what is paid for, and what is never lost.
 */
const mockChat = jest.fn();
const mockGate = jest.fn();
const mockUsage = jest.fn();
const mockRecord = jest.fn();
const mockTranscribe = jest.fn();
const mockCapture = jest.fn();
jest.mock("../../src/services/ai/llm.service", () => ({ chat: (...a) => mockChat(...a) }));
jest.mock("../../src/modules/ai/governance/governance.service", () => ({ canUseFeature: (...a) => mockGate(...a), recordUsage: (...a) => mockRecord(...a) }));
jest.mock("../../src/services/ai/orchestrator.service", () => ({ recordUsage: (...a) => mockUsage(...a) }));
jest.mock("../../src/services/ai/transcription.service", () => ({ transcribe: (...a) => mockTranscribe(...a) }));
jest.mock("../../src/shared/observability/capture", () => ({ capture: (...a) => mockCapture(...a), captureIfOurs: jest.fn() }));
jest.mock("../../src/modules/dashboard/notes/notes.repo");

const repo = require("../../src/modules/dashboard/notes/notes.repo");
const assist = require("../../src/modules/dashboard/notes/notes.assist");

const actor = { user_id: "11111111-1111-4111-8111-111111111111" };
const NOTE = "22222222-2222-4222-8222-222222222222";
const p = (text) => ({ type: "paragraph", content: [{ type: "text", text }] });
const row = (over = {}) => ({ note_id: NOTE, title: "", doc: { type: "doc", content: [p("call the transpoter"), p("pay")] }, rev: 3, deleted_at: null, has_original: false, ...over });
const said = (lines, over = {}) => ({ provider: "anthropic", finishReason: "stop", usage: {}, text: JSON.stringify({ title: "", sections: [{ heading: "", lines }] }), ...over });
const GOOD = [{ n: 1, kind: "todo", text: "Call the transporter" }, { n: 2, kind: "todo", text: "Pay" }];

/** How many connections are out, and whether the request's own was given back. */
function connections() {
  const state = { open: 0, released: false };
  return {
    state,
    db: async (fn) => {
      state.open += 1;
      try {
        return await fn({});
      } finally {
        state.open -= 1;
      }
    },
    release: () => { state.released = true; },
  };
}
const tidy = (over = {}) => {
  const conn = connections();
  return { conn, done: assist.tidyUp({ noteId: NOTE, baseRev: 3, actor, db: conn.db, release: conn.release, ...over }) };
};

beforeEach(() => {
  jest.resetAllMocks();
  mockGate.mockResolvedValue({ allowed: true });
  repo.get.mockResolvedValue(row());
  repo.tidy.mockResolvedValue(true);
  mockChat.mockResolvedValue(said(GOOD));
});

describe("Tidy Up", () => {
  test("no connection is held while the model works, and the words are written with the ones they replace", async () => {
    let seen;
    const { conn, done } = tidy();
    mockChat.mockImplementation(async () => { seen = { ...conn.state }; return said(GOOD); });
    await expect(done).resolves.toMatchObject({ changed: true });
    expect(seen).toEqual({ open: 0, released: true });
    const [, user, id, words, rev] = repo.tidy.mock.calls[0];
    expect([user, id, rev]).toEqual([actor.user_id, NOTE, 3]);
    expect(words).toMatchObject({ label: "Call the transporter", todo_total: 2 });
  });

  test("a note that moved on is not touched: before the model is asked, or after", async () => {
    await expect(tidy({ baseRev: 2 }).done).rejects.toMatchObject({ code: "NOTE_CHANGED" });
    expect(mockChat).not.toHaveBeenCalled();
    repo.tidy.mockResolvedValue(false);
    await expect(tidy().done).rejects.toMatchObject({ code: "NOTE_CHANGED" });
  });

  test("a note already in order is left as it is, with nothing to put back", async () => {
    repo.get.mockResolvedValue(row({ doc: { type: "doc", content: [p("Pay")] } }));
    mockChat.mockResolvedValue(said([{ n: 1, kind: "text", text: "Pay" }]));
    await expect(tidy().done).resolves.toMatchObject({ changed: false });
    expect(repo.tidy).not.toHaveBeenCalled();
  });

  test("an answer that cannot be used is asked of the other model, and both are paid for", async () => {
    mockChat.mockResolvedValueOnce(said(GOOD, { finishReason: "length" })).mockResolvedValueOnce(said(GOOD, { provider: "gemini" }));
    await expect(tidy().done).resolves.toMatchObject({ changed: true });
    expect(mockChat.mock.calls[1][0]).toMatchObject({ singleVendor: true });
    expect(mockUsage).toHaveBeenCalledTimes(2);
    expect(mockUsage.mock.calls[0][1]).toMatchObject({ feature: "my_notes", callType: "note_tidy" });
  });

  test("when neither can, the note is as it was, and it says so", async () => {
    mockChat.mockResolvedValue(said([], { text: "I cannot" }));
    await expect(tidy().done).rejects.toMatchObject({ code: "TIDY_UP_FAILED", message: expect.stringContaining("as you wrote it") });
    expect(repo.tidy).not.toHaveBeenCalled();
    expect(mockUsage).toHaveBeenCalledTimes(2);
  });

  test("the company's switch and its budget decide, and the model is not asked", async () => {
    mockGate.mockResolvedValue({ allowed: false });
    await expect(tidy().done).rejects.toMatchObject({ code: "AI_UNAVAILABLE", status: 403 });
    mockGate.mockResolvedValue({ allowed: false, budget_used_up: true });
    await expect(tidy().done).rejects.toMatchObject({ code: "AI_BUDGET_USED_UP" });
    expect(mockChat).not.toHaveBeenCalled();
  });

  test("a blank note and a very long one are said so, for nothing", async () => {
    repo.get.mockResolvedValue(row({ doc: { type: "doc", content: [p(" ")] } }));
    await expect(tidy().done).rejects.toMatchObject({ code: "NOTE_BLANK" });
    repo.get.mockResolvedValue(row({ doc: { type: "doc", content: [p("a".repeat(9000))] } }));
    await expect(tidy().done).rejects.toMatchObject({ code: "NOTE_TOO_LONG" });
    expect(mockChat).not.toHaveBeenCalled();
  });

  test("a ledger that fails does not cost the person their note, and is reported", async () => {
    mockUsage.mockRejectedValue(new Error("ledger"));
    await expect(tidy().done).resolves.toMatchObject({ changed: true });
    expect(mockCapture).toHaveBeenCalled();
  });
});

describe("Speak", () => {
  const audio = `data:audio/webm;base64,${Buffer.from("sound").toString("base64")}`;
  const speak = (audioDataUrl = audio) => {
    const conn = connections();
    return { conn, done: assist.transcribe({ audioDataUrl, actor, db: conn.db, release: conn.release }) };
  };

  test("the words come back, no connection is held, and the call is in the ledger without them", async () => {
    let seen;
    const { conn, done } = speak();
    mockTranscribe.mockImplementation(async () => { seen = { ...conn.state }; return { text: " Appeler Kribi " }; });
    await expect(done).resolves.toEqual({ text: "Appeler Kribi" });
    expect(seen).toEqual({ open: 0, released: true });
    expect(mockRecord.mock.calls[0][1]).toMatchObject({ featureKey: "my_notes", callType: "voice.transcribe", wasSuccessful: true });
    expect(JSON.stringify(mockRecord.mock.calls[0][1])).not.toContain("Kribi");
  });

  test("something that is not a recording, or is empty, is refused before anything is asked", async () => {
    await expect(speak("data:image/png;base64,AAAA").done).rejects.toMatchObject({ code: "BAD_AUDIO" });
    expect(mockTranscribe).not.toHaveBeenCalled();
  });

  test("a service that is down says to type instead", async () => {
    mockTranscribe.mockRejectedValue(new Error("boom"));
    await expect(speak().done).rejects.toMatchObject({ code: "TRANSCRIPTION_UNAVAILABLE", message: expect.stringContaining("type instead") });
    expect(mockRecord.mock.calls[0][1]).toMatchObject({ wasSuccessful: false });
  });
});
