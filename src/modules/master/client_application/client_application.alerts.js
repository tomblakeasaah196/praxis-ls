/**
 * Who is told about an Account Opening Form application, and when (15750;
 * owner, 23/12/2026: "push, in-app and email notifications").
 *
 * The approver was always told: the chain's own alert, again after a day, and
 * the CEO after two. What was missing is everybody else. Each company's form
 * now names colleagues (Clients › Account Opening Form › Settings), and they
 * are told when an application is
 *
 *   signed      a new application is with the approver
 *   decided     approved, sent back or declined
 *   unsigned    started a day ago and never signed. The applicant gets one
 *               reminder with their link; the colleagues can pick up the phone
 *   undecided   signed two days ago and nobody has decided
 *
 * In the app, on the phone and by email: the category is Client Activity,
 * whose email is on until a person turns it off, and each person's own
 * preferences are respected. Nobody is told what they just did, nor twice:
 * whoever holds the approval already has its alert.
 *
 * ONLY PEOPLE WHO CAN OPEN IT: a colleague without access to Clients would get
 * a button to a page that refuses them.
 *
 * Best-effort, behind a savepoint: an alert that cannot be sent never costs the
 * application, and never breaks the transaction it is announced from.
 */
"use strict";

const repo = require("./client_application.repo");
const rules = require("./client_application.rules");
const events = require("./client_application.events");
const { guarded } = require("../../../shared/notifications/record-label");
const { logger } = require("../../../config/logger");

/** A day: the applicant is reminded and the colleagues told. */
const UNSIGNED_AFTER_HOURS = 24;
/** Older than this is over, not unfinished: nobody is written to about it. */
const UNSIGNED_MAX_DAYS = 7;
/** Two days: the wait the owner asked to hear about. */
const UNDECIDED_AFTER_HOURS = 48;
const CLAIM_LIMIT = 50;

const notificationRepo = () => require("../../notification/notification.repo");
const key = (id) => String(id);

/** The colleagues a company's form names, that can be told and can open an application. */
async function colleagues(client, entityId, { orSetUpBy = false } = {}) {
  const form = await repo.form(client, entityId);
  if (!form) return [];
  let ids = (form.notify_user_ids || []).map(key);
  if (!ids.length && orSetUpBy && form.updated_by) ids = [key(form.updated_by)];
  if (!ids.length) return [];
  const may = new Set([
    ...(await notificationRepo().recipientsWithPermission(client, events.MODULE, "view")),
    ...(await notificationRepo().roleCodeRecipients(client, ["CEO"])),
  ].map(key));
  return ids.filter((id) => may.has(id));
}

/** Who holds the approval now: the chain tells them itself. */
async function deciders(client, app) {
  const task = await repo.pendingTask(client, rules.entityRef(app.client_application_id));
  return task ? (await require("../../../services/workflow/approval-reminders").decidersOf(client, task)).map(key) : [];
}

async function tell(client, app, people, { eventTypeKey, title, body, priority = "NORMAL", except = [], about = {} }) {
  const skip = new Set(except.filter(Boolean).map(key));
  const to = [...new Set(people.map(key))].filter((id) => !skip.has(id));
  if (!to.length) return 0;
  const { notifyMany } = require("../../notification/notification.service");
  return notifyMany(client, to, {
    eventTypeKey, title, body, priority, category: "clients",
    entityRef: rules.entityRef(app.client_application_id),
    url: `/master/clients?application=${app.client_application_id}`,
    about: { client: app.company_name, ...about },
    // Announced from inside the change: the push and the email wait for its commit.
    confirmCommitted: true,
  });
}

/** Run an alert so that its failure is its own. */
const safely = async (client, what, fn) => (await guarded(client, async () => {
  try {
    return await fn();
  } catch (err) {
    logger.warn({ err: err && err.message, what }, "[account-opening] colleagues were not told");
    throw err;
  }
})) || 0;

/** Signed: a new application, or a corrected one, is with the approver. */
function onSigned(client, app) {
  if (app.status !== "SUBMITTED") return Promise.resolve(0);
  return safely(client, "signed", async () => {
    const again = Number(app.revision) > 1;
    return tell(client, app, await colleagues(client, app.entity_id), {
      eventTypeKey: events.SUBMITTED,
      title: again ? `${app.company_name} signed again` : `${app.company_name} wants to open an account`,
      body: `Account opening ${app.ref}, signed by ${app.signatory_name}. It is with the approver.`,
      except: await deciders(client, app),
      about: { ...(again ? { variant: "again" } : {}) },
    });
  });
}

const DECIDED = {
  APPROVED: { eventTypeKey: events.APPROVED, title: (a) => `${a.company_name} is now a client`, body: (a) => `Account opening ${a.ref} was approved.` },
  REJECTED: { eventTypeKey: events.REJECTED, title: (a) => `${a.company_name}: account opening declined`, body: (a, note) => `Account opening ${a.ref} was declined${note ? `: ${note}` : "."}` },
  RETURNED: { eventTypeKey: events.RETURNED, title: (a) => `${a.company_name}: sent back to correct`, body: (a, note) => `Account opening ${a.ref} is back with ${a.signatory_name}${note ? `: ${note}` : "."}` },
};

/** Approved, declined or sent back. `collect` is what the client still owes us once approved. */
function onDecided(client, app, { actorId = null, note = null, collect = [] } = {}) {
  const d = DECIDED[app.status];
  if (!d) return Promise.resolve(0);
  return safely(client, "decided", async () => tell(client, app, await colleagues(client, app.entity_id), {
    eventTypeKey: d.eventTypeKey, title: d.title(app), body: d.body(app, note ? String(note).slice(0, 200) : ""),
    except: [actorId],
    about: {
      ...(note ? { note: String(note).slice(0, 900) } : {}),
      ...(actorId ? { actorUserId: actorId } : {}),
      ...(collect.length ? { items: collect.map((x) => [x.name, x.name]) } : {}),
    },
  }));
}

/**
 * The quarter-hourly sweep (jobs/handlers/approval-reminder.js, beside the
 * approvals' own reminders). Each application is claimed before anybody is
 * told, so a sweep that dies loses an alert rather than sending it twice.
 */
async function sweep(client) {
  const out = { unsigned: 0, undecided: 0, notified: 0 };

  const left = await repo.claimUnsigned(client, { afterHours: UNSIGNED_AFTER_HOURS, maxDays: UNSIGNED_MAX_DAYS, limit: CLAIM_LIMIT });
  out.unsigned = left.length;
  for (const app of left) {
    // The applicant's own reminder leaves with the application's other emails.
    require("./client_application.service").queueMail(client, app.client_application_id);
    out.notified += await safely(client, "unsigned", async () => tell(client, app, await colleagues(client, app.entity_id, { orSetUpBy: true }), {
      eventTypeKey: events.UNSIGNED,
      title: `${app.company_name} has not signed yet`,
      body: `${app.signatory_name} started account opening ${app.ref} and has not signed it. We sent them a reminder with their link.`,
      about: { person: app.signatory_name },
    }));
  }

  const waiting = await repo.claimUndecided(client, { afterHours: UNDECIDED_AFTER_HOURS, limit: CLAIM_LIMIT });
  out.undecided = waiting.length;
  if (waiting.length) {
    // The CEO has the approval's own two-day alert already.
    const ceos = await notificationRepo().roleCodeRecipients(client, ["CEO"]);
    for (const app of waiting) {
      out.notified += await safely(client, "undecided", async () => tell(
        client, app, [...(await deciders(client, app)), ...(await colleagues(client, app.entity_id))], {
          eventTypeKey: events.UNDECIDED,
          title: `${app.company_name} is still waiting for a decision`,
          body: `Account opening ${app.ref} was signed two days ago and nobody has decided yet.`,
          priority: "HIGH",
          except: ceos,
        },
      ));
    }
  }
  return out;
}

module.exports = { onSigned, onDecided, sweep, colleagues, UNSIGNED_AFTER_HOURS, UNSIGNED_MAX_DAYS, UNDECIDED_AFTER_HOURS };
