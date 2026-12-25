"use strict";

/** A charge retired from the Financial Dictionary goes on no new line (QUO-03). */
const { assertOffered } = require("../../src/shared/finance/retired-charges");

const OLD = { dictionary_item_id: "old", code: "#D081", label_en: "Ocean Freight", label_fr: "Fret Maritime", direction: "DISBURSEMENT" };
const SERVICE = { dictionary_item_id: "new", code: "#R021", label_en: "Ocean Freight", label_fr: "Fret Maritime", direction: "REVENUE" };
const OWN = { dictionary_item_id: "own", code: "#E040", label_en: "Ocean Freight (Own Cost)", label_fr: "Fret Maritime (charge propre)", direction: "EXPENSE" };

/** Answers with those of `retired` it was asked for. */
const db = (...retired) => ({
  asked: [],
  async query(sql, [ids]) {
    this.asked.push(ids);
    return { rows: retired.filter((r) => ids.includes(r.dictionary_item_id)) };
  },
});
const line = (id) => ({ dictionary_item_id: id, label: "Freight" });
const refusal = (...args) => assertOffered(...args).then(() => null, (e) => e);

describe("a retired charge", () => {
  it("is refused on a new line, naming the service that takes its place by its code", async () => {
    const e = await refusal(db({ ...OLD, offered: [OWN, SERVICE] }), [line("x"), line("old")]);
    expect(e).toMatchObject({ code: "CHARGE_RETIRED", status: 422 });
    expect(e.message).toBe("Ocean Freight (#D081) is no longer offered. Use Ocean Freight (#R021).");
    expect(e.details.lines).toEqual([{ line_no: 2, label: "Ocean Freight", label_fr: "Fret Maritime", code: "#D081", instead: SERVICE }]);
  });

  it("is refused without a replacement when none is offered, and each one is named once", async () => {
    const e = await refusal(db({ ...OLD, offered: null }, { ...OLD, dictionary_item_id: "b", code: "#D073", label_en: "Inland Freight" }), [line("old"), line("old"), line("b")]);
    expect(e.message).toBe("Ocean Freight (#D081) is no longer offered. Inland Freight (#D073) is no longer offered.");
  });

  it("an own cost is replaced by an own cost, never by something billed", async () => {
    const other = { ...OWN, dictionary_item_id: "own2", code: "#E041" };
    const e = await refusal(db({ ...OWN, offered: [SERVICE, other] }), [line("own")]);
    expect(e.details.lines[0].instead).toBe(other);
  });

  it("stays on a paper that has it, and is not even asked about", async () => {
    const client = db({ ...OLD, offered: [SERVICE] });
    await expect(assertOffered(client, [line("old"), { label: "typed by hand" }], { kept: [line("old")] })).resolves.toBeUndefined();
    expect(client.asked).toEqual([]);
    await expect(assertOffered(client, [line("old"), line("new")], { kept: [line("old")] })).resolves.toBeUndefined();
    expect(client.asked).toEqual([["new"]]);
  });
});
