/**
 * Control audit R-03 (15/12/2026): only a field the server masks can be hidden.
 * Hiding `quotation.margin` used to save a row and protect nothing.
 */
"use strict";
jest.mock("../../src/shared/cache/identity-cache", () => ({ invalidateGrants: jest.fn() }));
const service = require("../../src/modules/security/field_visibility/field_visibility.service");

describe("field visibility keys (R-03)", () => {
  it("refuses a field nothing masks, before anything is written", async () => {
    const client = { query: jest.fn() };
    await expect(service.create(client, { data: { role_id: "r1", field_key: "quotation.margin", visibility: "masked" }, actor: {} }))
      .rejects.toMatchObject({ code: "UNKNOWN_FIELD", status: 422 });
    await expect(service.update(client, { id: "x", patch: { field_key: "invoice.cost_price" }, actor: {} }))
      .rejects.toMatchObject({ code: "UNKNOWN_FIELD" });
    expect(client.query).not.toHaveBeenCalled();
  });

  it("lets every masked field through", () => {
    for (const k of ["employee.salary", "employee.personal", "dossier.margin", "supplier.cost_rate", "gl.account"]) {
      expect(() => service.assertKnownField(k)).not.toThrow();
    }
    expect(() => service.assertKnownField(undefined)).not.toThrow();
  });
});

describe("the rules of one role", () => {
  const repo = require("../../src/modules/security/field_visibility/field_visibility.repo");
  it("are all answered, however many rules the other roles have", async () => {
    const client = { query: jest.fn(async () => ({ rows: [{ field_key: "employee.salary", visibility: "masked" }] })) };
    expect(await repo.list(client, { role_id: "r1" })).toHaveLength(1);
    const [sql, params] = client.query.mock.calls[0];
    expect(sql).toMatch(/WHERE role_id::text = \$1/);
    expect(sql).not.toMatch(/LIMIT/i);
    expect(params).toEqual(["r1"]);
  });
  it("and any other filter is still refused by name", async () => {
    await expect(repo.list({ query: jest.fn() }, { role: "r1" })).rejects.toMatchObject({ code: "UNKNOWN_FILTER" });
  });
});

describe("the screen's list of fields is the server's (R-03)", () => {
  it("FIELD_LABEL in client/src/lib/rbac.ts names exactly FIELD_MAP's keys", () => {
    const fs = require("fs");
    const path = require("path");
    const { FIELD_MAP } = require("../../src/shared/rbac/field-mask");
    const src = fs.readFileSync(path.join(__dirname, "../../client/src/lib/rbac.ts"), "utf8");
    const block = src.slice(src.indexOf("export const FIELD_LABEL"));
    const body = block.slice(0, block.indexOf("};"));
    const keys = [...body.matchAll(/^\s*"([a-z_.]+)":/gm)].map((m) => m[1]);
    expect(keys.sort()).toEqual(Object.keys(FIELD_MAP).sort());
  });
});
