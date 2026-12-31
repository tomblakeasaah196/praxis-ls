"use strict";
const service = require("./compliance_flag.service");
const requests = require("./compliance_request.service");
const emailPapers = require("./compliance_email_papers.service");
const validator = require("./compliance_flag.validator");
const labels = require("./compliance_flag.labels");
const { asks, idFrom, word, oneOf } = require("../../../services/ai/read-facts");
const { z } = require("zod");

const id = z.object({ id: z.string().guid() });

module.exports = {
  entity: "compliance_flag", module_key: "MOD-65", screens: [],
  reads: [
    { key: "list_compliance_flags", service: (c, p) => service.list(c, p), permission: { module: "MOD-65", action: "view" }, describe: "Open compliance flags (missing proofs, unmatched procurement, aged régie, débours tax, party documents)." },
    { key: "compliance_board", service: (c, p) => service.board(c, p, { canSeeStaff: false }), schema: asks({ area: oneOf(labels.AREAS.filter((a) => a !== "staff"), "One kind of flag only").optional(), severity: oneOf(Object.keys(labels.SEVERITY_RANK), "Flags of this gravity only").optional(), q: word("Part of the client's, supplier's or record's name").optional() }), permission: { module: "MOD-65", action: "view" }, describe: "Open compliance flags grouped by the client, supplier or record they are about, in plain words, with what was requested and what came back. Filters: area (documents, parties, finance, signatures), severity, q. Employees' papers are not listed here: read them with employee_papers, which Employees access gates." },
    { key: "compliance_rules", service: () => service.catalogue(), permission: { module: "MOD-65", action: "view" }, describe: "The compliance rule catalogue + severities." },
    { key: "compliance_waivers", service: (c, p) => service.waivers(c, p), permission: { module: "MOD-65", action: "view" }, describe: "Flags waived by a person, with who waived them and why." },
    { key: "client_papers_by_email", service: (c, p) => emailPapers.list(c, { clientId: p.client_id }), schema: asks({ client_id: idFrom("list_clients") }), permission: { module: "MOD-03", action: "view" }, describe: "Files a client sent by email that are not yet matched to one of its documents, with the document type each most likely is: what answered a request and what came to a shared mailbox. One in a person's own mailbox is only on the client's page, for that person. The emails themselves are not read here." },
  ],
  writes: [
    { key: "run_compliance_check", service: (c, p, actor) => service.run(c, { rules: p.rules || null, actor }), schema: validator.schemas.run, permission: { module: "MOD-65", action: "edit" }, confirm: true, describe: "Run the compliance checker. With no rules named it runs them all and also rechecks every client, supplier and employee; naming rules runs only those." },
    { key: "waive_compliance_flag", service: (c, p, actor) => service.waive(c, { id: p.id, reason: p.reason, actor }), schema: validator.schemas.waive.extend({ id: z.string().guid() }), permission: { module: "MOD-65", action: "edit" }, confirm: true, describe: "Waive a compliance flag with a written reason. The waiver keeps it closed until revoked." },
    { key: "revoke_compliance_waiver", service: (c, p, actor) => service.revokeWaiver(c, { id: p.id, actor }), schema: id, permission: { module: "MOD-65", action: "edit" }, confirm: true, describe: "Revoke a waiver, so the flag it covered is raised again." },
    { key: "approve_received_document", service: (c, p, actor) => requests.approve(c, { receivedId: p.id, input: { document_type_id: p.document_type_id, document: p.document || null }, actor }), schema: validator.schemas.approveReceived.extend({ id: z.string().guid() }), permission: { module: "MOD-65", action: "edit" }, confirm: true, describe: "File a document a client or supplier sent back by email as their verified document of the type given." },
    { key: "match_client_paper_by_email", service: (c, p, actor) => emailPapers.match(c, { clientId: p.client_id, attachmentId: p.email_attachment_id, input: { document_type_id: p.document_type_id, issued_on: p.issued_on, expires_on: p.expires_on, physical_ref: p.physical_ref }, actor }), schema: validator.schemas.matchEmailPaper.extend({ client_id: z.string().guid(), email_attachment_id: z.string().guid() }), permission: { module: "MOD-03", action: "edit" }, confirm: true, describe: "Make a file a client sent by email (from client_papers_by_email) the client's document of the type given. The dates are optional, and the document still has to be verified." },
    { key: "dismiss_client_paper_by_email", service: (c, p, actor) => emailPapers.dismiss(c, { clientId: p.client_id, attachmentId: p.email_attachment_id, actor }), schema: z.object({ client_id: z.string().guid(), email_attachment_id: z.string().guid() }), permission: { module: "MOD-03", action: "edit" }, confirm: true, describe: "Say that a file a client sent by email is not one of its documents, so it is not proposed again. The email keeps it." },
  ],
};
