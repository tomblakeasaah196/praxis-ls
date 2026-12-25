/**
 * A company that wrote in has been written to: its task closes by itself
 * (LED-09, owner decision 23/12/2026).
 *
 * A call, a visit, a meeting and a quotation are said to the lead as they
 * happen. An email is not: it may leave from the app, from a phone or from
 * Outlook, and reach the mailbox here a few minutes later. So the minute's
 * sweep looks, for each lead still waiting for its first answer, whether
 * somebody has written to it since it wrote in (`thread.repo firstWrittenTo`).
 * The note on the task says who and when, as the email itself says it.
 *
 * Mail lives in LIVE only, so this is never run on TEST.
 *
 * It also catches up the leads answered before any of this existed: 15790 made
 * their open "Answer ... request" steps tasks of this kind.
 */
"use strict";

const repo = require("../../dashboard/workspace/team-task.repo");
const teamTasks = require("../../dashboard/workspace/team-task.service");
const leads = require("./lead.service");
const leadMail = require("./lead.mail");
const threads = require("../../mail/mail/thread.repo");
const { atomically } = require("../../../shared/db/tx");
const { logger } = require("../../../config/logger");

/** Close the tasks of every lead that has been written to. How many leads that was. */
async function sweepMail(client, { limit = 200 } = {}) {
  let found = 0;
  for (const { lead_id: leadId, since } of await repo.leadsWaiting(client, { limit })) {
    try {
      const mail = await threads.firstWrittenTo(client, await leadMail.scope(client, leadId), { since });
      if (!mail) continue;
      await atomically(client, () => leads.answered(client, {
        leadId, how: "EMAILED", by: mail.user_id, byName: mail.from_name, at: mail.at, before: mail.at,
      }));
      found += 1;
    } catch (err) {
      // One lead that cannot be read must not leave the others waiting.
      logger.warn({ err, leadId }, "[lead] could not tell whether this lead was written to; it is asked again in a minute");
    }
  }
  return found + (await sweepMessages(client, { limit }));
}

/** The same for a message from the website answered straight from a mailbox rather than from its page. */
async function sweepMessages(client, { limit }) {
  let found = 0;
  for (const { contact_enquiry_id: id, email, since } of await repo.messagesWaiting(client, { limit })) {
    try {
      const mail = await threads.firstWrittenTo(client, { refs: [`contact_enquiry:${id}`], files: [], addresses: [email] }, { since });
      if (!mail) continue;
      await teamTasks.closeFor(client, {
        kind: "ENQUIRY", entityType: "contact_enquiry", entityId: id, how: "EMAILED",
        actor: { user_id: mail.user_id }, byName: mail.from_name, at: mail.at,
      });
      found += 1;
    } catch (err) {
      logger.warn({ err, enquiryId: id }, "[enquiry] could not tell whether this message was answered; it is asked again in a minute");
    }
  }
  return found;
}

module.exports = { sweepMail };
