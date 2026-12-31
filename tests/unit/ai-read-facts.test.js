"use strict";
/**
 * What a look-up of the assistant is asked with (services/ai/read-facts.js), and
 * what it says when it is not told enough, or told something it does not take.
 *
 * The owner, 31/12/2026: "Ask me which one". So a look-up that needs a record is
 * not run without it, and says where the record is to be found; and nothing that
 * was said is dropped in silence.
 */
const { z } = require("zod");
const facts = require("../../src/services/ai/read-facts");
const { buildExecutorMap, buildCatalogue, listsBehind } = require("../../src/services/ai/action-registrar");

const { asks, idFrom, withLists, ids, day, word, amount, flag, oneOf } = facts;
const ONE = "11111111-1111-4111-8111-111111111111";
const TWO = "22222222-2222-4222-8222-222222222222";

/** A module's manifest with these reads, through the real registrar: `run(key, payload)` is what a turn runs. */
function assistantWith(...reads) {
  const manifests = [{ manifest: { entity: "box", module_key: "MOD-01", writes: [], reads: reads.map((r) => ({ permission: { module: "MOD-01", action: "view" }, ...r })) } }];
  const map = buildExecutorMap(manifests);
  const told = Object.fromEntries(buildCatalogue(manifests).map((a) => [a.action_key, a.payload_schema]));
  const run = (key, payload, user = { user_id: "me" }) => map[key]({ client: "db", user, payload });
  const refusal = async (key, payload) => {
    try { await run(key, payload); } catch (err) { return err; }
    throw new Error(`${key} answered`);
  };
  return { run, refusal, told, lists: listsBehind(manifests) };
}

describe("a look-up that says what it takes", () => {
  const items = jest.fn(async (_c, p) => [p]);
  const boxes = { key: "list_boxes", service: async (_c, p) => (p.status === "none" ? [] : [{ box_id: ONE }]) };
  const boxItems = {
    key: "list_box_items", service: items,
    schema: asks({ box_id: idFrom("list_boxes"), from: day("The first day").optional(), sealed: flag("Only the sealed ones").optional(), over: amount("Worth more than").optional(), size: oneOf(["6", "SMALL"], "One size only").optional() }),
  };
  const { run, refusal, told, lists } = assistantWith(boxes, boxItems);
  beforeEach(() => items.mockClear());

  it("the model is told each fact, its shape, and the list an id comes from", () => {
    expect(told.list_box_items).toMatchObject({
      required: ["box_id"],
      properties: {
        box_id: { type: "string", format: "uuid", description: "The id list_boxes gives for it, never a name or a number." },
        from: { type: "string", description: "The first day, YYYY-MM-DD." },
        sealed: { type: "boolean" }, over: { type: "number" }, size: { enum: ["6", "SMALL"] },
      },
    });
    expect(lists.get("list_box_items")).toEqual(["list_boxes"]);
  });

  it("is handed all of it, in the types it declares, and who asks", async () => {
    await run("list_box_items", { box_id: ONE, from: "2026-12-01", sealed: "false", over: "1000", size: "small", limit: 200, offset: 0 });
    expect(items).toHaveBeenCalledWith("db", { box_id: ONE, from: "2026-12-01", sealed: false, over: 1000, size: "SMALL", limit: 200, offset: 0 }, expect.objectContaining({ user_id: "me", is_ceo: false }));
    await run("list_box_items", { id: ONE, size: 6 });
    expect(items.mock.calls[1][1]).toEqual({ box_id: ONE, size: "6" });
  });

  it("not told which, it asks: where to look, one answers at once, several are named", async () => {
    for (const payload of [{}, { box_id: "" }, { box_id: "the blue one" }, { from: "2026-12-01" }, null, undefined]) {
      const err = await refusal("list_box_items", payload);
      expect(err).toMatchObject({ code: "WHICH_ONE", status: 422 });
      expect(err.message).toBe(
        "Nothing was read: this read needs box_id, and was not told which box. Read list_boxes first. " +
        "If only one fits the question, call this again with it and answer. " +
        "If several fit, do not choose and do not answer for all: name them to the user and ask which one they mean.",
      );
    }
    expect(items).not.toHaveBeenCalled();
  });

  it("told something it does not take, or what a fact cannot be, it says so and what it does take", async () => {
    const unknown = await refusal("list_box_items", { box_id: ONE, colour: "red" });
    expect(unknown).toMatchObject({ code: "NOT_TAKEN", status: 422 });
    expect(unknown.message).toMatch(/does not take colour\. It can be asked with box_id, from, sealed, over, size\./);
    expect(unknown.message).toMatch(/Never give its answer as if it had been narrowed\./);
    for (const [wrong, says] of [
      [{ from: "last week" }, /'from'/], [{ from: "2026-02-30" }, /'from'/], [{ sealed: "perhaps" }, /'sealed'/], [{ over: "a lot" }, /'over'/], [{ size: "HUGE" }, /'size'/],
    ]) {
      const err = await refusal("list_box_items", { box_id: ONE, ...wrong });
      expect(err).toMatchObject({ code: "NOT_TAKEN", status: 422 });
      expect(err.message).toMatch(says);
    }
    expect(items).not.toHaveBeenCalled();
  });

  it("two records are both asked for, and `id` then says neither", async () => {
    const two = assistantWith(boxes, { key: "compare_boxes", service: items, schema: asks({ first_box_id: idFrom("list_boxes"), second_box_id: idFrom("list_boxes") }) });
    expect((await two.refusal("compare_boxes", {})).message).toMatch(/needs first_box_id and second_box_id, and was not told which first box and which second box/);
    expect((await two.refusal("compare_boxes", { id: ONE })).code).toBe("NOT_TAKEN");
  });

  it("something other than a record is asked for in words", async () => {
    const search = assistantWith({ key: "find_box", service: items, schema: asks({ q: word("Words of the label") }) });
    const err = await search.refusal("find_box", {});
    expect(err).toMatchObject({ code: "NOT_SAID", status: 422 });
    expect(err.message).toBe("Nothing was read: this read needs q (Words of the label). Take it from what the user said, or ask them for it.");
  });

  it("one bad id among several is not sent to the database", async () => {
    const several = assistantWith(boxes, { key: "read_boxes", service: items, schema: asks({ ids: ids("The boxes") }) });
    await several.run("read_boxes", { ids: [ONE, TWO] });
    expect((await several.refusal("read_boxes", { ids: [ONE, "blue"] })).code).toBe("NOT_TAKEN");
    expect(items).toHaveBeenCalledTimes(1);
  });

  it("a word that has a shape is held to it", async () => {
    const thread = assistantWith({ key: "read_talk", service: items, schema: asks({ thread: word("\"general\", or a box", { like: /^(general|[0-9a-f-]{36})$/ }) }) });
    await thread.run("read_talk", { thread: "general" });
    await thread.run("read_talk", { thread: ONE });
    expect((await thread.refusal("read_talk", { thread: "the blue box" })).code).toBe("NOT_TAKEN");
  });

  it("a page's own rules, with the list each of its ids comes from", () => {
    const page = z.object({ box_id: z.string().guid(), shelf_id: z.string().guid().optional(), status: z.enum(["OPEN"]).optional() });
    const rules = withLists(page, { box_id: "list_boxes", shelf_id: "list_shelves" });
    expect(facts.sourcesOf(rules)).toEqual({ box_id: "list_boxes", shelf_id: "list_shelves" });
    expect(rules.safeParse({ box_id: ONE }).success).toBe(true);
    expect(rules.safeParse({ shelf_id: ONE }).success).toBe(false);
  });
});

describe("a look-up that opens one record", () => {
  const get = jest.fn(async (_c, id) => ({ box_id: id }));
  const { run, refusal, told } = assistantWith(
    { key: "list_boxes", service: async () => [] },
    { key: "get_box", service: get }, { key: "get_box_history", service: get }, { key: "get_box_settings", service: async (_c) => ({ lid: "on" }) },
  );
  beforeEach(() => get.mockClear());

  it("takes its id, under the name it had where the model read it", async () => {
    await run("get_box", { id: ONE });
    await run("get_box", { box_ref_id: ONE });
    await run("get_box_history", { id: ONE, box_id: ONE });
    expect(get.mock.calls.map((c) => c[1])).toEqual([ONE, ONE, ONE]);
    expect(told.get_box_history).toMatchObject({ required: ["id"], properties: { id: { description: expect.stringContaining("list_boxes") } } });
  });

  it("asks which one, and takes nothing else", async () => {
    expect((await refusal("get_box", {})).message).toMatch(/not told which one\. Read list_boxes first\./);
    expect((await refusal("get_box", { id: "the blue one" })).code).toBe("WHICH_ONE");
    expect((await refusal("get_box", { id: ONE, from: "2026-12-01" })).message).toMatch(/does not take from\. It can be asked with id\./);
    expect(get).not.toHaveBeenCalled();
  });

  it("a page with nothing to ask is asked nothing", async () => {
    expect(told.get_box_settings).toEqual({ type: "object", properties: {} });
    expect(await run("get_box_settings", {})).toEqual({ data: { lid: "on" } });
    expect(await run("get_box_settings", { id: ONE })).toMatchObject({ unused: ["id"], takes: [] });
  });
});

describe("a list that does not say what it takes", () => {
  const { run } = assistantWith(
    { key: "list_boxes", service: async (_c, q) => (q.status && "q" in q ? [1] : [2]) },
    { key: "list_copied", service: async (_c, q) => [{ ...q }] },
  );

  it("is watched: what it never looked at is handed back beside its answer", async () => {
    expect(await run("list_boxes", { status: "OPEN", q: "blue", limit: 200, offset: 0 })).toEqual({ data: [1] });
    expect(await run("list_boxes", { client: "Ada", status: "" })).toEqual({ data: [2], unused: ["client"], takes: ["status"] });
  });

  it("one that copies what it is asked with cannot be followed", async () => {
    expect(await run("list_copied", { colour: "red" })).toEqual({ data: [{ colour: "red" }] });
  });
});

describe("a look-up whose facts depend on one of them", () => {
  it("refuses what this one has no use for", () => {
    expect(facts.only({ report_key: "ageing", client_id: ONE, limit: 5 }, ["report_key", "client_id"])).toEqual({ report_key: "ageing", client_id: ONE, limit: 5 });
    expect(() => facts.only({ report_key: "ageing", entity_id: ONE }, ["report_key", "client_id"])).toThrow(/does not take entity_id\. It can be asked with report_key, client_id/);
  });
});
