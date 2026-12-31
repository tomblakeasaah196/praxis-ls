"use strict";
const service = require("./transit_order.service");
const sending = require("./transit_order.send");
const validator = require("./transit_order.validator");
const { asks, idFrom } = require("../../../services/ai/read-facts");

/**
 * MOD-30 tool catalogue for the function-calling assistant.
 *
 * ISSUE AND LODGE ARE EXPOSED; SIGN AND CANCEL ARE NOT — deliberately.
 *
 * `sign` asserts that a client physically stamped a piece of paper, on the
 * strength of a scan the assistant cannot see. `cancel` withdraws a numbered
 * customs instrument. Neither is a statement a language model should be able to
 * make on a user's behalf, however well it confirms first. Both stay
 * human-only, at the UI.
 *
 * Everything exposed is `confirm: true` and permission-gated on the same action
 * the HTTP route requires, so the gate cannot drift between the two surfaces.
 */
module.exports = {
  entity: "transit_order",
  module_key: "MOD-30",
  screens: [],
  reads: [
    { key: "list_transit_orders", service: service.list, permission: { module: "MOD-30", action: "view" }, describe: "List transit orders. Filter by dossier_id, entity_id, status (DRAFT|ISSUED|SIGNED|LODGED|CANCELLED), customs_regime, or q (searches OT number, file reference and declaration reference)." },
    { key: "get_transit_order", service: service.get, permission: { module: "MOD-30", action: "view" }, describe: "Get one transit order by id, with its cargo lines, value reconciliation and shipment details." },
    { key: "transit_order_summary", service: service.summary, schema: asks({ entity_id: idFrom("list_entities").optional() }), permission: { module: "MOD-30", action: "view" }, describe: "Count transit orders by lifecycle state, every one of them or one company's (entity_id)." },
  ],
  writes: [
    {
      key: "create_transit_order",
      service: (c, p, actor) => service.create(c, { entityId: p.entity_id, dossierId: p.dossier_id,
        customsRegime: p.customs_regime, customsRegimeOther: p.customs_regime_other,
        serviceDirection: p.service_direction, declaredValue: p.declared_value,
        // No declaredFxToXaf: the rate is derived from the currency master and
        // the schema refuses the field, so this only ever read `undefined`.
        declaredCurrency: p.declared_currency,
        insuranceType: p.insurance_type, surveyorParty: p.surveyor_party,
        departureDate: p.departure_date, instructions: p.instructions,
        submittedDocs: p.submitted_docs, lines: p.lines, actor }),
      schema: validator.schemas.aiCreate,
      permission: { module: "MOD-30", action: "create" },
      confirm: true,
      describe: "Draft the transit order of an operations file. A file has ONE: it is refused when the file has an order that is not cancelled, so open that one instead. customs_regime is a code of the company's own list; one that is not in it is refused with the list. Creates a DRAFT — no number is allocated and nothing is sent until it is issued.",
    },
    {
      key: "update_transit_order_docs",
      service: (c, p, actor) => service.updateDocs(c, { transitOrderId: p.transit_order_id, submittedDocs: p.submitted_docs, actor }),
      schema: validator.schemas.aiUpdate,
      permission: { module: "MOD-30", action: "edit" },
      confirm: true,
      describe: "Set the attached-documents checklist on a DRAFT transit order (an approved one is locked: unlock it first) (INVOICE, PACKING_LIST, BL_AWB, EXONERATION, CERTIFICATE_OF_ORIGIN, PHYTOSANITARY, INSURANCE_CERTIFICATE, OTHER). OTHER may be there several times, each with the name of the document in `note`.",
    },
    {
      key: "submit_transit_order_for_approval",
      service: (c, p, actor) => service.submitForApproval(c, { id: p.transit_order_id, actor }),
      schema: validator.schemas.aiApproval,
      permission: { module: "MOD-30", action: "create" },
      confirm: true,
      describe: "Send a DRAFT transit order for approval on its chain (Control, Approval Chains; the CEO first). It is locked while it waits. Its approval gives it its number and the last approver's signature, and then it can go to the client.",
    },
    {
      key: "withdraw_transit_order_approval",
      service: (c, p, actor) => service.withdrawApproval(c, { id: p.transit_order_id, actor }),
      schema: validator.schemas.aiApproval,
      permission: { module: "MOD-30", action: "create" },
      confirm: true,
      describe: "Take a transit order back from approval so it can be changed again. Its open approval task is closed.",
    },
    {
      key: "unlock_transit_order",
      service: (c, p, actor) => service.unlock(c, { id: p.transit_order_id, reason: p.reason, actor }),
      schema: validator.schemas.aiUnlock,
      permission: { module: "MOD-30", action: "edit" },
      confirm: true,
      describe: "Open an approved transit order again so it can be corrected, with a reason. It goes back to a draft and keeps its number; its approval, our signature and the client's signing link are withdrawn, so it is approved, signed and sent again. Refused once the client has signed.",
    },
    {
      key: "send_transit_order",
      service: (c, p, actor) => sending.send(c, { id: p.transit_order_id, input: { to: p.to, cc: p.cc, subject: p.subject, message: p.message, language: p.language }, actor, env: c && c[Symbol.for("praxis.conn.env")] === "sandbox" ? "sandbox" : "live" }),
      schema: validator.schemas.aiSend,
      permission: { module: "MOD-30", action: "create" },
      confirm: true,
      describe: "Email a transit order to the client: to, cc, subject, message, and the language (EN or FR) of the email and of the attached PDF. A draft that is not approved is refused, and so is an order our company has not signed yet. Sending it again sends the same order.",
    },
    {
      key: "issue_transit_order",
      service: (c, p, actor) => service.issue(c, { id: p.transit_order_id, date: p.date, actor }),
      schema: validator.schemas.aiIssue,
      permission: { module: "MOD-30", action: "create" },
      confirm: true,
      describe: "Issue a draft approved before its approval gave it a number: allocates its OT number and freezes the shipment details onto it. Any other order is issued by its approval.",
    },
    {
      key: "lodge_transit_order",
      service: (c, p, actor) => service.lodge(c, { id: p.transit_order_id, declarationRef: p.declaration_ref, actor }),
      schema: validator.schemas.aiLodge,
      permission: { module: "MOD-30", action: "edit" },
      confirm: true,
      describe: "Record that the customs declaration has been lodged against a SIGNED transit order, with its declaration reference. Refused if the client has not signed, online or on a copy attached to the order.",
    },
  ],
};
