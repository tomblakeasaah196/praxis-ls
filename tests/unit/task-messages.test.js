"use strict";
/**
 * LED-09: what a task's direct message says in each language, that a reader is
 * shown it in theirs, and that a message waits for the task it is about to be
 * saved. The flow against a real database is
 * tests/integration/task-messages.test.js.
 */
const words = require("../../src/modules/dashboard/workspace/task-notice.words");
const { mapSteps, hasStep } = require("../../src/middleware/reader-steps");
const { atomically, afterCommit, runAfterCommit, dropAfterCommit } = require("../../src/shared/db/tx");
const { workspaceTask } = require("@praxis/shared");

const due = { day: "24/12/2026", time: "18:00" };

describe("the words of a task's message", () => {
  const FACTS = {
    ASSIGNED: { name: "Alice", from: "Marie Boss", due },
    DONE: { name: "Marie", from: "Alice Doer", note: "Called at 10:40." },
    CHANGED: { name: "Alice", from: "Marie Boss", due, priority: "HIGH" },
    MOVED: { name: "Alice", from: "Marie Boss", other: "Bruno Next" },
    OVERDUE: { name: "Alice", from: "Marie Boss", due },
    OFFERED: { name: "Alice", from: "First Chief", due },
    REMINDER: { name: "Alice", from: "First Chief", due },
    WAITING: { name: "First", company: "Towers Import", other: "Bruno Next", due },
  };

  it.each(Object.keys(words.KINDS))("%s is said in both languages, with nothing left unfilled", (kind) => {
    for (const facts of [FACTS[kind], kind === "OVERDUE" ? { due } : {}]) {
      // A change names what changed; one that names nothing is never written.
      if (kind === "CHANGED" && !Object.keys(facts).length) continue;
      const en = words.say({ kind, facts }, "en");
      const fr = words.say({ kind, facts }, "fr");
      // The head of the company is told a lead waits by a bell, with no message.
      if (kind === "WAITING") expect([en, fr]).toEqual([null, null]);
      else {
        expect(en).toMatch(/^Hello/);
        expect(fr).toMatch(/^Bonjour/);
      }
      for (const text of [...(kind === "WAITING" ? [] : [en, fr]), words.ring({ kind, facts }, "en").title, words.ring({ kind, facts }, "fr").title]) {
        expect(text).toBeTruthy();
        expect(text).not.toMatch(/[{}]|undefined|null|—|--/);
      }
    }
  });

  it("asks properly, and leaves the date to the card", () => {
    expect(words.say({ kind: "ASSIGNED", facts: FACTS.ASSIGNED }, "en")).toBe("Hello Alice, please take care of this task. Thank you.");
    expect(words.ring({ kind: "ASSIGNED", facts: FACTS.ASSIGNED }, "en")).toEqual({ title: "Marie Boss gave you a task", under: "Due 24/12/2026 at 18:00" });
    expect(words.ring({ kind: "ASSIGNED", facts: { ...FACTS.ASSIGNED, due: null } }, "en").under).toBeNull();
  });

  it.each([
    [{ due, priority: "HIGH" }, "Hello Alice, this task is now due 24/12/2026 at 18:00 and its priority is High. Thank you."],
    [{ due }, "Hello Alice, this task is now due 24/12/2026 at 18:00. Thank you."],
    [{ priority: "LOW" }, "Hello Alice, the priority of this task is now Low. Thank you."],
    [{ undated: true }, "Hello Alice, this task has no due date any more. Thank you."],
    [{ undated: true, priority: "LOW" }, "Hello Alice, this task has no due date any more and its priority is Low. Thank you."],
  ])("says exactly what changed: %j", (facts, said) => {
    expect(words.say({ kind: "CHANGED", facts: { name: "Alice", ...facts } }, "en")).toBe(said);
  });

  it("greets somebody with no name without one", () => {
    expect(words.say({ kind: "ASSIGNED", facts: {} }, "en")).toBe("Hello, please take care of this task. Thank you.");
    expect(words.say({ kind: "ASSIGNED", facts: {} }, "fr")).toBe("Bonjour, merci de vous occuper de cette tâche.");
  });
});

describe("each reads their own", () => {
  const thread = {
    data: {
      messages: [
        { message_id: "m1", body: "Bonjour Alice, merci de vous occuper de cette tâche.", auto: { kind: "ASSIGNED", facts: { name: "Alice" } } },
        { message_id: "m2", body: "See you at noon", auto: null },
        { message_id: "m3", body: "Kept as sent", auto: { kind: "A_LATER_ONE", facts: {} } },
      ],
    },
  };
  const read = (lang) => mapSteps(thread, (text, w) => w.say(text, lang)).data.messages.map((m) => m.body);

  it("says an automatic message in the reader's language and leaves a person's alone", () => {
    expect(hasStep(thread)).toBe(true);
    expect(read("en")).toEqual(["Hello Alice, please take care of this task. Thank you.", "See you at noon", "Kept as sent"]);
    expect(read("fr")[0]).toBe("Bonjour Alice, merci de vous occuper de cette tâche.");
  });
});

describe("what waits for the save", () => {
  /** A connection that knows whether a transaction is open, as Postgres does. */
  function connection() {
    let open = false;
    const said = [];
    return {
      said,
      query: async (sql) => {
        said.push(sql);
        if (/^SAVEPOINT/.test(sql) && !open) throw new Error("25P01");
        if (sql === "BEGIN") open = true;
        if (sql === "COMMIT" || sql === "ROLLBACK") open = false;
        return { rows: [] };
      },
    };
  }

  it("goes after the outermost COMMIT, in order, and at once with nothing open", async () => {
    const c = connection();
    const done = [];
    await atomically(c, async () => {
      await atomically(c, () => afterCommit(c, () => done.push("first")));
      await afterCommit(c, () => done.push("second"));
      expect(done).toEqual([]);
    });
    expect(done).toEqual(["first", "second"]);
    await afterCommit(c, () => done.push("third"));
    expect(done).toEqual(["first", "second", "third"]);
  });

  it("never goes when nothing was saved, and a failure in it loses nothing", async () => {
    const c = connection();
    const done = [];
    await expect(atomically(c, async () => {
      await afterCommit(c, () => done.push("lost"));
      throw new Error("no");
    })).rejects.toThrow("no");
    await runAfterCommit(c);
    expect(done).toEqual([]);
    await expect(atomically(c, async () => {
      await afterCommit(c, () => { throw new Error("the chat is down"); });
      await afterCommit(c, () => done.push("still goes"));
      return "saved";
    })).resolves.toBe("saved");
    expect(done).toEqual(["still goes"]);
  });

  it("waits for a BEGIN this file did not write, and is dropped with its connection", async () => {
    const c = connection();
    const done = [];
    await c.query("BEGIN");
    await afterCommit(c, () => done.push("waited"));
    await runAfterCommit(c);
    expect(done).toEqual([]);
    await c.query("COMMIT");
    await runAfterCommit(c);
    expect(done).toEqual(["waited"]);
    await c.query("BEGIN");
    await afterCommit(c, () => done.push("dropped"));
    dropAfterCommit(c);
    await c.query("COMMIT");
    await runAfterCommit(c);
    expect(done).toEqual(["waited"]);
  });
});

describe("Task Settings and a note, as the API takes them", () => {
  const id = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
  it("takes up to three people, each once, and nobody", () => {
    expect(workspaceTask.settings.parse({ senders: [id(1), id(1), id(2)] }).senders).toEqual([id(1), id(2)]);
    expect(workspaceTask.settings.parse({ senders: [] }).senders).toEqual([]);
    expect(workspaceTask.settings.safeParse({ senders: [1, 2, 3, 4].map(id) }).success).toBe(false);
    expect(workspaceTask.settings.safeParse({}).success).toBe(false);
  });
  it("a note says something, and one sent with Done may be empty", () => {
    expect(workspaceTask.note.safeParse({ body: "   " }).success).toBe(false);
    expect(workspaceTask.statusChange.parse({ status: "DONE", note: "  " }).note).toBeNull();
    expect(workspaceTask.statusChange.parse({ status: "DONE" })).toEqual({ status: "DONE" });
  });
});
