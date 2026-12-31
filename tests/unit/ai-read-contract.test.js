"use strict";
/**
 * The AI read contract, held to every manifest as it is written
 * (services/ai/read-contract.js; its reason is at the head of read-facts.js).
 *
 * 39 of the 353 look-ups lost what they were asked with between the assistant
 * and the service, and the model was told of none of it (owner, 31/12/2026).
 * What a manifest can show of that is refused here. What the services do with
 * it is asked of them on a real database, in
 * tests/integration/ai-reads-answer.test.js.
 */
const { problems, isPerson, PEOPLE_ASKED_FOR } = require("../../src/services/ai/read-contract");
const { loadManifests, buildCatalogue } = require("../../src/services/ai/action-registrar");
const { asks, idFrom, day } = require("../../src/services/ai/read-facts");
const { z } = require("zod");
const { uuid } = require("@praxis/shared/schemas/common");

const manifests = loadManifests();

describe("every look-up of the assistant", () => {
  it("says what it is asked with, and where each id comes from", () => {
    expect(manifests.flatMap(({ manifest }) => manifest.reads || []).length).toBeGreaterThan(300);
    expect(problems(manifests)).toEqual([]);
  });

  it("tells the model each fact it cannot do without", () => {
    const told = Object.fromEntries(buildCatalogue(manifests).filter((a) => !a.is_write).map((a) => [a.action_key, a.payload_schema]));
    for (const [key, fact, list] of [
      ["list_applicants", "vacancy_id", "list_vacancies"],
      ["list_tax_codes", "jurisdiction_id", "list_tax_jurisdictions"],
      ["list_outbound_lines", "outbound_order_id", "list_outbound"],
      ["reconcile_dossier", "dossier_id", "list_dossiers"],
      ["get_vacancy", "id", "list_vacancies"],
      ["get_lead_360", "id", "list_leads"],
    ]) {
      expect(told[key].required).toEqual([fact]);
      expect(told[key].properties[fact]).toMatchObject({ type: "string", format: "uuid", description: expect.stringContaining(list) });
    }
  });

  it("each person asked for has its reason, and is still asked for", () => {
    const facts = new Set(manifests.flatMap(({ manifest }) => (manifest.reads || []).filter((r) => r.schema).flatMap((r) => Object.keys(r.schema.shape).map((f) => `${r.key}.${f}`))));
    for (const [fact, why] of Object.entries(PEOPLE_ASKED_FOR)) {
      expect(why.length).toBeGreaterThan(20);
      expect(facts).toContain(fact);
    }
  });
});

describe("the check finds each way of breaking it", () => {
  const service = (_c, _p) => null;
  const list = { key: "list_boxes", service: () => [], permission: { module: "MOD-01", action: "view" } };
  const found = (...reads) => problems([{ manifest: { entity: "box", module_key: "MOD-01", reads: [list, ...reads], writes: [] } }]);

  it("nothing to say of a read that follows it", () => {
    expect(found({ key: "get_box", service }, { key: "list_box_items", service, schema: asks({ box_id: idFrom("list_boxes"), from: day("The first day").optional() }) })).toEqual([]);
  });

  it("a record opened with no list to find it in", () => {
    expect(found({ key: "get_lorry", service })).toEqual([expect.stringContaining("get_lorry opens one record, and no list_ read gives its id")]);
  });

  it("an id from a read that is not there, or from none", () => {
    expect(found({ key: "list_box_items", service, schema: asks({ box_id: idFrom("list_crates") }) })).toEqual(["list_box_items takes box_id from list_crates, which is not a read"]);
    expect(found({ key: "list_box_items", service, schema: asks({ box_id: uuid }) })).toEqual([expect.stringContaining("takes box_id without saying which read gives it")]);
  });

  it("a name the model does not read in the rows", () => {
    expect(found({ key: "list_box_items", service, schema: asks({ boxId: idFrom("list_boxes") }) })).toEqual(["list_box_items is asked with boxId: a fact's name is snake_case"]);
  });

  it("whose things are read, taken from the question", () => {
    expect(found({ key: "my_boxes", service, schema: asks({ user_id: idFrom("list_boxes") }) })).toEqual([expect.stringContaining("my_boxes asks for a person (user_id)")]);
    expect(found({ key: "my_boxes", service, schema: z.object({ requested_by: z.string().optional() }) })).toEqual([expect.stringContaining("my_boxes asks for a person (requested_by)")]);
    for (const fact of ["user_id", "owner_user_id", "viewer_id", "assigned_to", "holder_user_id", "created_by"]) expect(isPerson(fact)).toBe(true);
    for (const fact of ["client_id", "employee_id", "entity_id", "from", "to", "status", "username_like"]) expect(isPerson(fact)).toBe(false);
  });
});
