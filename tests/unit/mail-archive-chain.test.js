"use strict";
const { append, verify, chainHash, contentHash } = require("../../src/modules/mail/triage/archive-chain");

/** Seals in the order given; `after` is the place of the seal each one names. */
const archive = (...after) => {
  const rows = [];
  after.forEach((place, i) => {
    rows.push({ seq: String(i + 1), ...append(place === null ? null : rows[place], { body: `email ${i}`, headers: { from: "a" } }) });
  });
  return rows;
};
/** One row changed, the others as they were. */
const change = (rows, i, patch) => rows.map((r, at) => (at === i ? { ...r, ...patch } : r));

describe("archive chain", () => {
  test("one seal after the other is sound", () => {
    expect(verify(archive(null, 0, 1, 2))).toEqual({ ok: true, count: 4, side_by_side: 0 });
    expect(verify([])).toEqual({ ok: true, count: 0, side_by_side: 0 });
  });

  test("two emails filed at the same instant, both after the same seal, are counted and not called broken", () => {
    expect(verify(archive(null, 0, 0, 2, 3))).toEqual({ ok: true, count: 5, side_by_side: 1 });
    // The next one may have been sealed after the first of the two.
    expect(verify(archive(null, 0, 0, 1))).toEqual({ ok: true, count: 4, side_by_side: 2 });
  });

  describe.each([
    ["one after the other", [null, 0, 1, 2, 3]],
    ["with two side by side", [null, 0, 1, 1, 3]],
  ])("seals %s: what was done to them is found", (_name, order) => {
    const rows = archive(...order);
    const forged = contentHash({ body: "another text", headers: { from: "a" } });

    test.each([0, 1, 2, 3, 4])("the content of seal %i", (i) => {
      expect(verify(change(rows, i, { content_hash: forged }))).toEqual({ ok: false, broken_at: i, seq: rows[i].seq });
    });

    test("a text and its own seal, both rewritten: the seal after it names one that is gone", () => {
      const patch = { content_hash: forged, chain_hash: chainHash(rows[1].prev_hash, forged) };
      expect(verify(change(rows, 1, patch))).toEqual({ ok: false, broken_at: 2, seq: rows[2].seq });
    });

    test("a seal taken out, the first one included", () => {
      expect(verify(rows.filter((_r, i) => i !== 1))).toMatchObject({ ok: false, broken_at: 1 });
      expect(verify(rows.slice(1))).toMatchObject({ ok: false, broken_at: 0 });
    });

    test("a seal moved before the one it follows", () => {
      expect(verify([rows[0], rows[4], rows[1], rows[2], rows[3]])).toMatchObject({ ok: false, broken_at: 1 });
    });

    test("a seal that names another one before it, one that does not exist, or none", () => {
      for (const prev_hash of [rows[0].chain_hash, "deadbeef", null]) {
        expect(verify(change(rows, 4, { prev_hash }))).toMatchObject({ ok: false, broken_at: 4 });
      }
      const alone = append(null, { body: "a second beginning", headers: {} });
      expect(verify([...rows, { seq: "6", ...alone }])).toEqual({ ok: false, broken_at: 5, seq: "6" });
    });
  });
});
