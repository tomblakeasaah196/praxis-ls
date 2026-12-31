/**
 * Mail AI action catalogue (MOD-72, the Mail tab of Smart Comms). Declares which mail operations the copilot
 * may invoke; synced into ai_action_catalogue (scripts/ai/sync-actions.js) and
 * surfaced only when AI is enabled for the tenant (EMV gate). Drafting and
 * summarizing are the copilot composing over these reads/writes: it reads a
 * thread or client timeline, drafts, then calls reply_mail/send_mail (confirmed).
 */
"use strict";
const service = require("./mail.service");
const validator = require("./mail.validator");
const { asks, idFrom } = require("../../../services/ai/read-facts");

module.exports = {
  entity: "email_message",
  module_key: "MOD-72",
  screens: [],
  reads: [
    // Scoped to the person asking, exactly as GET /mail/connections is. A
    // person may have several PERSONAL mailboxes (14780), each private to them,
    // and the bare `service.listConnections` with no owner is the unscoped
    // internal listing: it handed the copilot every mailbox in the company.
    // No caller, no list.
    {
      key: "list_mail_connections",
      service: (c, p, actor) => (actor && actor.user_id
        ? service.listConnections(c, { limit: p.limit, offset: p.offset, ownerUserId: actor.user_id })
        : Promise.resolve([])),
      permission: { module: "MOD-72", action: "view" },
      describe: "List the caller's own connected mailboxes (a person may have several; is_default marks the one mail is sent from by default) and their sync status.",
    },
    // Whose mail is never the question's to say: the service takes it from the
    // caller (`actor`), whatever `user_id` the model writes.
    { key: "list_mail_thread", service: service.listThread, schema: asks({ connection_id: idFrom("list_mail_connections").optional() }), permission: { module: "MOD-72", action: "view" }, describe: "List recent email (optionally filtered by connection_id) for reading or summarizing a thread." },
    { key: "client_mail_timeline", service: service.clientTimeline, schema: asks({ client_id: idFrom("list_clients") }), permission: { module: "MOD-72", action: "view" }, describe: "All email to/from a client (client_id) — the CRM mail timeline." },
  ],
  writes: [
    {
      key: "send_mail", service: (c, p, actor) => service.send(c, { ...p, actor }), schema: validator.schemas.send,
      // H-4. This declared MOD-64 create while the HTTP send path requires
      // MOD-72 create, and the orchestrator enforces exactly what is declared —
      // so the two send paths checked DIFFERENT MODULES. A chat-permitted user
      // who was not a mail user could send mail through the copilot, and a mail
      // user without chat create could not. §3.4 is explicit: "Mail is MOD-72 …
      // They are separate rights and must stay separate." The reads below were
      // already MOD-72; only the writes had drifted.
      permission: { module: "MOD-72", action: "create" }, confirm: true,
      describe: "Send an email from a connected mailbox (connectionId, to, subject, html/text).",
    },
    {
      key: "reply_mail", service: (c, p, actor) => service.reply(c, { ...p, actor }), schema: validator.schemas.aiReply,
      permission: { module: "MOD-72", action: "create" }, confirm: true,
      describe: "Reply in-thread to a received message (connectionId, inboundId, html/text) — keeps provider threading.",
    },
  ],
};
