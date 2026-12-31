/**
 * AI action manifest (AI_ARCHITECTURE §2) for Q tickets (MOD-31).
 *
 * A Q ticket is a client query raised against an operations file, usually
 * against one milestone stage. "What is the client asking about on this file"
 * and "reply to that query" are the two things staff do with them all day, and
 * neither was reachable by the assistant.
 *
 * `reply` is a staff reply by construction: `fromClient` is set by the PORTAL
 * route, never from a body, and this manifest runs on a staff caller's
 * connection — so it is not passed here at all.
 */
"use strict";

const service = require("./q_ticket.service");
const validator = require("./q_ticket.validator");
const { withLists } = require("../../../services/ai/read-facts");

const MOD = "MOD-31";

module.exports = {
  entity: "q_ticket",
  module_key: MOD,
  screens: [],

  reads: [
    { key: "list_q_tickets", service: service.list, permission: { module: MOD, action: "view" }, describe: "List client query tickets (filter by dossier, milestone or status)." },
    { key: "get_q_ticket", service: (c, p) => service.detail(c, { ticketId: p.q_ticket_id || p.id || p }), permission: { module: MOD, action: "view" }, describe: "Get one query ticket by id, with its reply thread." },
    { key: "read_stage_questions", service: (c, p) => service.stageThread(c, { dossierId: p.dossier_id, milestoneId: p.milestone_instance_id }), schema: withLists(validator.schemas.aiStage, { dossier_id: "list_dossiers", milestone_instance_id: "dossier_milestones" }), permission: { module: MOD, action: "view" }, describe: "Read what a client asked about one stage of a file from the portal, with our answers. Rows of list_q_tickets without a q_ticket_id are these." },
  ],

  writes: [
    {
      key: "raise_q_ticket",
      service: (c, p, actor) => service.raise(c, { dossierId: p.dossier_id, milestoneInstanceId: p.milestone_instance_id, subject: p.subject, body: p.body, raisedBy: p.raised_by, actor }),
      schema: validator.schemas.raise,
      permission: { module: MOD, action: "create" },
      confirm: true,
      describe: "Raise a query ticket on an operations file, optionally against one milestone stage.",
    },
    {
      key: "reply_q_ticket",
      service: (c, p, actor) => service.reply(c, { ticketId: p.q_ticket_id, body: p.body, internal: p.internal, evidenceVaultId: p.evidence_vault_id, actor }),
      schema: validator.schemas.aiReply,
      permission: { module: MOD, action: "edit" },
      confirm: true,
      describe: "Reply to a query ticket by id. `internal` keeps the note off the client's portal thread.",
    },
    {
      key: "answer_stage_question",
      service: (c, p, actor) => service.stageReply(c, { dossierId: p.dossier_id, milestoneId: p.milestone_instance_id, body: p.body, actor }),
      schema: validator.schemas.aiStageReply,
      permission: { module: MOD, action: "edit" },
      confirm: true,
      describe: "Answer what a client asked about one stage from the portal. The client reads the answer in the shipment's conversation.",
    },
    {
      key: "resolve_q_ticket",
      service: (c, p, actor) => service.resolve(c, { ticketId: p.q_ticket_id, actor }),
      schema: validator.schemas.aiResolve,
      permission: { module: MOD, action: "edit" },
      confirm: true,
      describe: "Close a query ticket by id once it has been answered.",
    },
  ],
};
