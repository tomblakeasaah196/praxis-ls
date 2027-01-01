/**
 * Telling people about an appraisal round when it moves (owner, 5 Dec 2026).
 *
 * Five moments, each a bell and a phone push through the usual path:
 *
 *   OPENED     every person in the round: "Rate yourself on your KPIs".
 *   SCORING    each line manager with somebody to rate, once, with how many
 *              (owner, 23/12/2026: managers rate their own team).
 *   RELEASED   each person: "Your review is ready"; HR: how many were released.
 *   RESPONDED  HR and the manager who submitted it: the employee acknowledged
 *              the review, or disputed it and said why. A dispute is HIGH.
 *   ANSWERED   the employee: HR or the manager answered their disagreement.
 *
 * Best effort, like every notification: a failure here never fails the move it
 * describes. Each function returns how many people were told.
 */
"use strict";

const { logger } = require("../../../config/logger");
const { categoryFor } = require("../../../shared/notifications/categories");

const MODULE = "MOD-13";
const EVENTS = {
  OPENED: "appraisal.cycle_opened",
  RELEASED: "appraisal.cycle_released",
  RESPONDED: "appraisal.review_responded",
  ANSWERED: "appraisal.dispute_answered",
};

const MY_REVIEWS_URL = "/workspace/my-hr?tab=reviews";
const HR_URL = "/hr/appraisals";
const reviewUrl = (review) => `${HR_URL}/${review.appraisal_review_id}`;

const envCtx = (client) => ({
  // The queued delivery runs in THIS connection's environment: nothing from
  // TEST may push or email anyone (notify-events.js).
  env: client && client[Symbol.for("praxis.conn.env")] === "sandbox" ? "sandbox" : "live",
});

/** The line an employee reads when a round opens. Pure. */
function describeOpened({ cycleName }) {
  return `Rate yourself on your KPIs for ${cycleName || "this round"}. Your manager rates you afterwards.`;
}

/** The line a manager reads when their team is ready to be rated. Pure. */
function describeScoring({ cycleName, count }) {
  const round = cycleName || "this round";
  return count === 1
    ? `1 person in your team is waiting for your ratings for ${round}.`
    : `${count} people in your team are waiting for your ratings for ${round}.`;
}

/** The line an employee reads when their review is released. Pure. */
function describeReleased({ cycleName }) {
  return `Your review for ${cycleName || "this round"} is ready. Read it, then acknowledge it or say why you disagree.`;
}

/** The line HR and the manager read when an employee answers. Pure. */
function describeResponded({ employeeName, cycleName, agree, comment }) {
  const who = employeeName || "An employee";
  const round = cycleName || "this round";
  if (agree) return `${who} acknowledged their review for ${round}.`;
  const why = String(comment || "").trim();
  return `${who} disputed their review for ${round}.${why ? ` They said: ${why}` : ""}`;
}

/** The line an employee reads when their disagreement is answered. Pure. */
function describeAnswered({ cycleName, answer, changed = 0 }) {
  const what = changed ? " Your ratings were changed." : "";
  return `Your disagreement about your review for ${cycleName || "this round"} was answered.${what} The answer: ${String(answer || "").trim()}`;
}

/** Active user ids for a set of employees. */
async function usersOf(client, employeeIds) {
  if (!employeeIds.length) return [];
  const { rows } = await client.query(
    "SELECT user_id FROM app_user WHERE employee_id = ANY($1::uuid[]) AND status = 'ACTIVE'",
    [employeeIds],
  );
  return rows.map((r) => r.user_id);
}

/** Everyone who can approve appraisals (HR), as user ids. */
async function hrUsers(client) {
  const notifRepo = require("../../notification/notification.repo");
  return notifRepo.recipientsWithPermission(client, MODULE, "approve");
}

/** A round opened: tell every person in it. */
async function tellOpened(client, { cycle, employeeIds = [] }) {
  try {
    if (!cycle || !employeeIds.length) return 0;
    const notifService = require("../../notification/notification.service");
    const targets = await usersOf(client, employeeIds);
    if (!targets.length) return 0;
    return await notifService.notifyMany(client, targets, {
      eventTypeKey: EVENTS.OPENED,
      title: "Self-assessment is open",
      body: describeOpened({ cycleName: cycle.name }),
      entityRef: `appraisal_cycle:${cycle.appraisal_cycle_id}`,
      url: MY_REVIEWS_URL,
      about: { title: cycle.name },
      category: categoryFor(EVENTS.OPENED),
      priority: "NORMAL",
      ctx: envCtx(client),
    });
  } catch (err) {
    logger.warn({ err }, "[appraisal] could not tell people a round opened");
    return 0;
  }
}

/** Scoring started: each line manager who has a review to write, one notice each. */
async function tellScoring(client, { cycle, actor = {} }) {
  try {
    if (!cycle) return 0;
    const notifService = require("../../notification/notification.service");
    const { rows } = await client.query(
      `SELECT e.reports_to AS employee_id, count(*)::int AS n
         FROM appraisal_review r
         JOIN employee e ON e.employee_id = r.employee_id
        WHERE r.appraisal_cycle_id = $1 AND r.status = 'DRAFT'
          AND e.reports_to IS NOT NULL AND e.reports_to <> e.employee_id
        GROUP BY e.reports_to`,
      [cycle.appraisal_cycle_id],
    );
    let told = 0;
    for (const m of rows) {
      const users = (await usersOf(client, [m.employee_id])).filter((u) => u !== actor.user_id);
      if (!users.length) continue;
      told += await notifService.notifyMany(client, users, {
        eventTypeKey: EVENTS.OPENED,
        title: "Rate your team",
        body: describeScoring({ cycleName: cycle.name, count: m.n }),
        entityRef: `appraisal_cycle:${cycle.appraisal_cycle_id}`,
        url: MY_REVIEWS_URL,
        about: { variant: "manager", title: cycle.name, count: m.n },
        category: categoryFor(EVENTS.OPENED),
        priority: "NORMAL",
        ctx: envCtx(client),
      });
    }
    return told;
  } catch (err) {
    logger.warn({ err }, "[appraisal] could not tell managers their team is ready to rate");
    return 0;
  }
}

/** A round released: each person with a review, and HR. */
async function tellReleased(client, { cycle, actor = {} }) {
  try {
    if (!cycle) return 0;
    const notifService = require("../../notification/notification.service");
    const { rows } = await client.query(
      `SELECT employee_id FROM appraisal_review
        WHERE appraisal_cycle_id = $1 AND status <> 'DRAFT'`,
      [cycle.appraisal_cycle_id],
    );
    const own = await usersOf(client, rows.map((r) => r.employee_id));
    const entityRef = `appraisal_cycle:${cycle.appraisal_cycle_id}`;
    let told = 0;
    if (own.length) {
      told += await notifService.notifyMany(client, own, {
        eventTypeKey: EVENTS.RELEASED,
        title: "Your review is ready",
        body: describeReleased({ cycleName: cycle.name }),
        entityRef,
        url: MY_REVIEWS_URL,
        about: { title: cycle.name },
        category: categoryFor(EVENTS.RELEASED),
        priority: "NORMAL",
        ctx: envCtx(client),
      });
    }
    const hr = (await hrUsers(client)).filter((u) => u !== actor.user_id && !own.includes(u));
    if (hr.length) {
      told += await notifService.notifyMany(client, hr, {
        eventTypeKey: EVENTS.RELEASED,
        title: "Reviews released",
        body: `${rows.length} ${rows.length === 1 ? "review was" : "reviews were"} released for ${cycle.name}.`,
        entityRef,
        url: HR_URL,
        about: { variant: "hr", title: cycle.name, count: rows.length },
        category: categoryFor(EVENTS.RELEASED),
        priority: "NORMAL",
        ctx: envCtx(client),
      });
    }
    return told;
  } catch (err) {
    logger.warn({ err }, "[appraisal] could not tell people a round was released");
    return 0;
  }
}

/** An employee answered: HR and the manager who submitted it, not the employee. */
async function tellResponded(client, { review, agree, comment = null, actor = {} }) {
  try {
    if (!review) return 0;
    const notifService = require("../../notification/notification.service");
    const owner = await usersOf(client, [review.employee_id]);
    const others = (users) => users.filter((u) => u && u !== actor.user_id && !owner.includes(u));
    const told = others([...new Set([...(await hrUsers(client)), review.submitted_by])]);
    // Whoever reads Appraisals opens the review there, the top of the company
    // without a grant. A line manager rates with no right on it: their team's
    // reviews are in My HR, which lists nobody else.
    const notifRepo = require("../../notification/notification.repo");
    const readers = new Set([
      ...(await notifRepo.recipientsWithPermission(client, MODULE, "view")),
      ...(await notifRepo.roleCodeRecipients(client, ["CEO"])),
    ]);
    const tell = async (users, url) => (users.length ? await notifService.notifyMany(client, users, {
      eventTypeKey: EVENTS.RESPONDED,
      title: agree ? "Review acknowledged" : "Review disputed",
      body: describeResponded({
        employeeName: review.employee_name,
        cycleName: review.cycle_name,
        agree,
        comment,
      }),
      fr: { body: `${review.cycle_name ? `Son évaluation pour ${review.cycle_name}.` : "Son évaluation."}${!agree && String(comment || "").trim() ? ` Son commentaire\u00a0: ${String(comment).trim()}` : ""}` },
      entityRef: `appraisal_review:${review.appraisal_review_id}`,
      url,
      // What they wrote is about a person's work: it is read in Praxis, never in
      // the email (owner, 23/12/2026; mail/words.js `private`).
      about: { person: review.employee_name, variant: agree ? "agreed" : null },
      category: categoryFor(EVENTS.RESPONDED),
      priority: agree ? "NORMAL" : "HIGH",
      ctx: envCtx(client),
    }) : 0);
    return (
      (await tell(told.filter((u) => readers.has(u)), reviewUrl(review))) +
      (await tell(told.filter((u) => !readers.has(u)), MY_REVIEWS_URL))
    );
  } catch (err) {
    logger.warn({ err }, "[appraisal] could not tell anyone a review was answered");
    return 0;
  }
}

/** HR or the manager answered a disputed review: the employee reads it. */
async function tellAnswered(client, { review, answer, changed = 0, actor = {} }) {
  try {
    if (!review) return 0;
    const notifService = require("../../notification/notification.service");
    const own = (await usersOf(client, [review.employee_id])).filter((u) => u !== actor.user_id);
    if (!own.length) return 0;
    return await notifService.notifyMany(client, own, {
      eventTypeKey: EVENTS.ANSWERED,
      title: "Your disagreement was answered",
      body: describeAnswered({ cycleName: review.cycle_name, answer, changed }),
      fr: { body: `${review.cycle_name ? `Votre évaluation pour ${review.cycle_name}.` : "Votre évaluation."}${changed ? " Vos notes ont été modifiées." : ""} La réponse\u00a0: ${String(answer || "").trim()}` },
      entityRef: `appraisal_review:${review.appraisal_review_id}`,
      url: MY_REVIEWS_URL,
      about: { title: review.cycle_name },
      category: categoryFor(EVENTS.ANSWERED),
      priority: "HIGH",
      ctx: envCtx(client),
    });
  } catch (err) {
    logger.warn({ err }, "[appraisal] could not tell the employee their disagreement was answered");
    return 0;
  }
}

module.exports = {
  EVENTS,
  usersOf,
  describeOpened,
  describeReleased,
  describeResponded,
  describeAnswered,
  tellOpened,
  tellScoring,
  tellReleased,
  tellResponded,
  tellAnswered,
};
