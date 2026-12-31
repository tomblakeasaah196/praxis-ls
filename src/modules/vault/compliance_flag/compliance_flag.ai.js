"use strict";
const service = require("./compliance_flag.service");
const requests = require("./compliance_request.service");
const validator = require("./compliance_flag.validator");
const labels = require("./compliance_flag.labels");
const { asks, word, oneOf } = require("../../../services/ai/read-facts");
const { z } = require("zod");

const id = z.object({ id: z.string().guid() });

module.exports = {
  entity: "compliance_flag", module_key: "MOD-65", screens: [],
  reads: [
    { key: "list_compliance_flags", service: (c, p) => service.list(c, p), permission: { module: "MOD-65", action: "view" }, describe: "Open compliance flags (missing proofs, unmatched procurement, aged régie, débours tax, party documents)." },
    { key: "compliance_board", service: (c, p) => service.board(c, p, { canSeeStaff: false }), schema: asks({ area: oneOf(labels.AREAS.filter((a) => a !== "staff"), "One kind of flag only").optional(), severity: oneOf(Object.keys(labels.SEVERITY_RANK), "Flags of this gravity only").optional(), q: word("Part of the client's, supplier's or record's name").optional() }), permission: { module: "MOD-65", action: "view" }, describe: "Open compliance flags grouped by the client, supplier or record they are about, in plain words, with what was requested and what came back. Filters: area (documents, parties, finance, signatures), severity, q. Employees' papers are not listed here: read them with employee_papers, which Employees access gates." },
    { key: "compliance_rules", service: () => service.catalogue(), permission: { module: "MOD-65", action: "view" }, describe: "The compliance rule catalogue + severities." },
    { key: "compliance_waivers", service: (c, p) => service.waivers(c, p), permission: { module: "MOD-65", action: "view" }, describe: "Flags waived by a person, with who waived them and why." },
  ],
  writes: [
    { key: "run_compliance_check", service: (c, p, actor) => service.run(c, { rules: p.rules || null, actor }), schema: validator.schemas.run, permission: { module: "MOD-65", action: "edit" }, confirm: true, describe: "Run the compliance checker. With no rules named it runs them all and also rechecks every client, supplier and employee; naming rules runs only those." },
    { key: "waive_compliance_flag", service: (c, p, actor) => service.waive(c, { id: p.id, reason: p.reason, actor }), schema: validator.schemas.waive.extend({ id: z.string().guid() }), permission: { module: "MOD-65", action: "edit" }, confirm: true, describe: "Waive a compliance flag with a written reason. The waiver keeps it closed until revoked." },
    { key: "revoke_compliance_waiver", service: (c, p, actor) => service.revokeWaiver(c, { id: p.id, actor }), schema: id, permission: { module: "MOD-65", action: "edit" }, confirm: true, describe: "Revoke a waiver, so the flag it covered is raised again." },
    { key: "approve_received_document", service: (c, p, actor) => requests.approve(c, { receivedId: p.id, input: { document_type_id: p.document_type_id, document: p.document || null }, actor }), schema: validator.schemas.approveReceived.extend({ id: z.string().guid() }), permission: { module: "MOD-65", action: "edit" }, confirm: true, describe: "File a document a client or supplier sent back by email as their verified document of the type given." },
  ],
};
