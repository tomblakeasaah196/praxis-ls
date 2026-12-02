/**
 * An edit can CLEAR a field, not only replace it: clients, suppliers, leads
 * and quote requests.
 *
 * The edit forms send `null` for a box the operator emptied (an absent key is
 * "leave it alone" to a PATCH, so a deleted email or NIU came back on the next
 * open). These update schemas used to refuse `null` (client and supplier
 * masters, quote requests) or quietly turn it into an absent key (leads), so
 * the form had no way to say "empty it". `""` still means "not given".
 */
"use strict";

const { schemas: client } = require("../../src/modules/master/client_master/client_master.validator");
const { schemas: supplier } = require("../../src/modules/master/supplier_master/supplier_master.validator");
const { schemas: lead } = require("../../src/modules/sales/lead/lead.validator");
const { schemas: quoteRequest } = require("../../src/modules/sales/quote_request/quote_request.validator");
const { schemas: dict } = require("../../src/modules/master/financial_dictionary/financial_dictionary.validator");
const { schemas: margin } = require("../../src/modules/commercial/margin_simulation/margin_simulation.validator");

const cases = [
  ["client master", client.update, ["entity_id", "trading_name", "niu", "rccm", "email", "payment_terms_days", "credit_limit"]],
  ["supplier master", supplier.update, ["entity_id", "trading_name", "supplier_type_id", "niu", "rccm", "email", "rating"]],
  ["lead (Edit Company)", lead.update, ["contact_name", "email", "phone", "country", "address", "niu", "rccm", "service_interest"]],
  ["quote request", quoteRequest.update, [
    "requester_name", "requester_company", "requester_email", "requester_phone",
    "origin_location", "destination_location", "collection_location", "delivery_location",
    "warehouse_location", "warehouse_duration", "estimated_weight", "cargo_description", "title",
  ]],
  ["dictionary item", dict.update, ["label_en", "description", "subcategory", "unit_of_measure", "provider_kind", "proof_source"]],
];

describe.each(cases)("%s update accepts null for a field the operator emptied", (_name, schema, fields) => {
  test.each(fields)("%s: null stays null", (field) => {
    const p = schema.safeParse({ [field]: null });
    expect(p.success).toBe(true);
    expect(p.data[field]).toBeNull();
  });
});

describe("chart of accounts (Edit Account)", () => {
  const { schemas: coa } = require("../../src/modules/master/chart_of_accounts/chart_of_accounts.validator");

  test.each(["label_en", "parent_code"])("%s: null stays null", (field) => {
    const p = coa.update.safeParse({ [field]: null });
    expect(p.success).toBe(true);
    expect(p.data[field]).toBeNull();
  });

  test("a blank parent is a clear, never \"\" (which would hit the parent_code foreign key)", () => {
    expect(coa.update.parse({ parent_code: "", label_en: "  " })).toEqual({ parent_code: null, label_en: null });
  });

  test("an untouched field stays out of the PATCH, and the French label stays required", () => {
    expect(coa.update.parse({})).toEqual({});
    expect(coa.update.safeParse({ label_fr: null }).success).toBe(false);
  });
});

test("a margin simulation can be unlinked from its file and costing", () => {
  const p = margin.update.safeParse({ id: "00000000-0000-4000-8000-000000000001", dossier_id: null, costing_id: null });
  expect(p.success).toBe(true);
  expect(p.data).toMatchObject({ dossier_id: null, costing_id: null });
});

describe("a blank is still 'not given', and required fields stay required", () => {
  test("client: \"\" leaves the email out of the PATCH", () => {
    expect(client.update.parse({ email: "" }).email).toBeUndefined();
  });

  test("lead: \"\" leaves the email out of the PATCH", () => {
    expect(lead.update.parse({ email: "" }).email).toBeUndefined();
  });

  test.each([
    ["client", client.update, { name: null }],
    ["supplier", supplier.update, { name: null }],
    ["lead", lead.update, { company_name: null }],
    ["quote request", quoteRequest.update, { incoterm: null }],
  ])("%s refuses to clear its required field", (_n, schema, body) => {
    expect(schema.safeParse(body).success).toBe(false);
  });

  test("create schemas are unchanged: null is not a value there", () => {
    expect(client.create.safeParse({ name: "Acme", email: null }).success).toBe(false);
    expect(quoteRequest.create.safeParse({ incoterm: "FOB", requester_phone: null }).success).toBe(false);
  });

  test("the lead capture still reads null as 'not given'", () => {
    const p = lead.create.safeParse({
      company_name: "Acme", email: null, phone: "+237690000000",
      next_step: { action: "Call back", due_at: "2026-12-03" },
    });
    expect(p.success).toBe(true);
    expect(p.data.email).toBeUndefined();
  });
});
