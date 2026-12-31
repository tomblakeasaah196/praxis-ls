"use strict";
/**
 * The lists of transit orders and delivery notes are searched, narrowed and
 * paged by the database. What is typed always travels as a parameter.
 */
const PAPERS = [
  ["transit orders", require("../../src/modules/operations/transit_order/transit_order.repo"), "ot_number",
    "t.created_at DESC, t.transit_order_id"],
  // By the day it is planned for, which is the date on its row.
  ["delivery notes", require("../../src/modules/operations/delivery_note/delivery_note.repo"), "doc_number",
    "COALESCE(dn.delivery_date, dn.created_at::date) DESC, dn.created_at DESC, dn.delivery_note_id"],
];

const asked = async (repo, q) => {
  const client = { query: jest.fn(async () => ({ rows: [{ total_count: 60 }] })) };
  const out = await repo.listPaged(client, q);
  const [sql, params] = client.query.mock.calls[0];
  return { sql: sql.replace(/\s+/g, " "), params, out };
};

describe.each(PAPERS)("%s", (_name, repo, number, order) => {
  test("are searched by their number, their file and the people on them", async () => {
    const { sql, params } = await asked(repo, { q: " acme' OR 1=1 " });
    expect(params).toContain("%acme' OR 1=1%");
    expect(sql).not.toContain("acme");
    expect(sql).toMatch(new RegExp(`${number} ILIKE \\$\\d+ OR d\\.ref ILIKE`));
  });

  test("are narrowed by status, one or several, however it is typed", async () => {
    const { sql, params } = await asked(repo, { status: "issued, Draft" });
    expect(params).toContainEqual(["ISSUED", "DRAFT"]);
    expect(sql).toMatch(/status = ANY\(\$\d+\)/);
  });

  test("answer one page at a time, newest first, with the whole count", async () => {
    const { sql, params } = await asked(repo, { limit: 25, offset: 50 });
    expect(params.slice(0, 2)).toEqual([25, 50]);
    // Its id settles a tie, so no paper is on two pages or on none.
    expect(sql).toContain(`ORDER BY ${order} LIMIT $1 OFFSET $2`);
    expect((await asked(repo, { limit: 9999 })).params[0]).toBe(200);
  });
});
