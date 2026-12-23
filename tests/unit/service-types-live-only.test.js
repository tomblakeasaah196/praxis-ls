"use strict";

/**
 * Service types, their file forms and their milestone chains are changed on LIVE
 * only (OPS-01). TEST takes them from LIVE, so an edit made there would be undone
 * without a word: every service that writes one refuses it instead, whoever asks
 * (a screen, the assistant or a script).
 */

const serviceTypes = require("../../src/modules/operations/service_type/service_type.service");
const fields = require("../../src/modules/operations/service_type_field/service_type_field.service");
const milestones = require("../../src/modules/operations/milestone/milestone.service");

const ID = "11111111-1111-4111-8111-111111111111";
const stages = ["A", "B", "C"].map((code) => ({ code, label_fr: code }));

const WRITES = {
  "service type: create": (c) => serviceTypes.create(c, { data: { key: "X", name_fr: "X" } }),
  "service type: update": (c) => serviceTypes.update(c, { id: ID, patch: { name_fr: "X" } }),
  "service type: archive": (c) => serviceTypes.archive(c, { id: ID }),
  "form: new version": (c) => fields.createVersion(c, { serviceTypeId: ID }),
  "form: publish": (c) => fields.publish(c, { serviceTypeId: ID, fieldSetId: ID }),
  "form: add a field": (c) => fields.addField(c, { serviceTypeId: ID, fieldSetId: ID, data: { key: "x", label_fr: "X" } }),
  "form: change a field": (c) => fields.updateField(c, { serviceTypeId: ID, fieldSetId: ID, fieldId: ID, patch: { label_fr: "X" } }),
  "form: remove a field": (c) => fields.removeField(c, { serviceTypeId: ID, fieldSetId: ID, fieldId: ID }),
  "containers: configure": (c) => fields.configureContainers(c, { serviceTypeId: ID, capturesContainers: true }),
  "chain: publish": (c) => milestones.publishTemplate(c, { serviceTypeId: ID, stages }),
  "chain: go back to a version": (c) => milestones.activateTemplate(c, { id: ID }),
  "chain: rename a stage": (c) => milestones.renameStage(c, { stageId: ID, labelFr: "X" }),
  "chain: assumptions": (c) => milestones.saveAssumptions(c, { serviceTypeId: ID, assumptions: [] }),
};

/** A connection in `schema` that remembers everything it was asked. */
const connection = (schema) => {
  const asked = [];
  return {
    asked,
    async query(sql) {
      asked.push(String(sql));
      if (/current_schema\(\)/.test(sql)) return { rows: [{ schema, s: schema }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  };
};

describe("in TEST", () => {
  test.each(Object.entries(WRITES))("%s is refused, and nothing is touched", async (_name, write) => {
    const c = connection("sandbox");
    await expect(write(c)).rejects.toMatchObject({ code: "SERVICE_TYPES_LIVE_ONLY", status: 409, message: expect.stringContaining("Switch to Live") });
    expect(c.asked).toEqual([expect.stringMatching(/current_schema/)]);
  });

  test("a costing line and its level stay TEST's own", async () => {
    // Not refused for being in TEST: this service simply does not exist here.
    await expect(serviceTypes.setDictionaryTier(connection("sandbox"), { id: ID, dictionaryItemId: ID, tier: "BASIC" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("in LIVE", () => {
  test.each(Object.entries(WRITES))("%s goes ahead", async (_name, write) => {
    const c = connection("live");
    const err = await write(c).then(() => null, (e) => e);
    // It got past the question: whatever stopped it is about the record itself.
    if (err) expect(err.code).not.toBe("SERVICE_TYPES_LIVE_ONLY");
    expect(c.asked.length).toBeGreaterThan(1);
  });
});
