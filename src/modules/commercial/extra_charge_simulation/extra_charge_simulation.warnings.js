/**
 * Telling people that a sea import is about to cost extra, and that it has
 * started to (owner, 26/12/2026). Runs every morning (jobs/handlers/
 * extra-charge-warnings), on LIVE only.
 *
 * WHAT
 *   SOON   the free time at the port ends within three days
 *   PAID   it has ended: every day a container stays is charged
 *
 * Both are read from the estimate the file itself shows (`estimateFile`), so a
 * warning and the Extra Charges tab cannot say two things. Only the days in the
 * port: the empty that is not back is told by the file's milestones.
 *
 * WHO
 *   the person in charge   both
 *   the roles in Also Tell and the CEO   the day it starts to cost. Also Tell is
 *                          the company's own list, kept with its Scheduling Policy
 *                          (packages/shared, late-milestones.js)
 * A warning nobody of these would hear goes to whoever may change the files, then
 * to the CEO.
 *
 * ONCE, TOGETHER. What was told is kept with the file (`told_step`) and forgotten
 * when it is no longer true, so a ship that comes later is news again. One
 * message to a person per morning, whatever it is about.
 */
"use strict";

const { lateMilestones } = require("@praxis/shared");
const repo = require("./extra_charge_simulation.repo");
const events = require("./extra_charge_simulation.events");
const rules = require("./extra_charge_simulation.rules");
const service = require("./extra_charge_simulation.service");
const { getSetting } = require("../../../shared/config/settings");
const { atomically } = require("../../../shared/db/tx");
const { kit } = require("../../../shared/notifications/mail/format");
const { todayOf, timezoneOf } = require("../../dashboard/workspace/workspace.time");
const { bestEffort } = require("../../hr/attendance/attendance.best-effort");
const notificationRepo = require("../../notification/notification.repo");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

const FILES = "MOD-29";
const SOON_DAYS = 3;
const STEP = Object.freeze({ SOON: "SOON", PAID: "PAID" });
/** How many lines one message lists. */
const LISTED = 12;

/** Where a file stands today, or null when there is nothing to say. Pure. */
function stepOf(result, today) {
  if (!result || !result.boxes_in_port || !result.free_until) return null;
  const left = rules.daysBetween(today, result.free_until);
  if (left < 0) return STEP.PAID;
  return left <= SOON_DAYS ? STEP.SOON : null;
}

/** Where one file stands, and what to say about it when people do not know yet. */
async function look(client, row, today) {
  const { result } = await service.estimateFile(client, row.dossier_id);
  const step = stepOf(result, today);
  if (!step || step === row.told_step) return { row, step, news: null };
  const paid = step === STEP.PAID;
  // The price of a day: today's, or the first one that is not free.
  const priced = paid ? result.today : (await service.estimateFile(client, row.dossier_id, { leave_on: result.free_until })).result;
  return {
    row,
    step,
    news: {
      paid, file: row, on: result.free_until, perDay: priced.per_day, due: paid ? result.today.total : 0,
      currency: result.currency, boxes: result.boxes_in_port, line: result.line.name, port: result.port.name,
      // The one word the screen says too, when a rate or a date is not certain.
      said: result.is_estimate ? ["before VAT, estimate", "hors TVA, estimation"] : ["before VAT", "hors TVA"],
    },
  };
}

/* ── The words ────────────────────────────────────────────────────────────── */

const CONTAINERS = [["container", "containers"], ["conteneur", "conteneurs"]];
const FILE_WORDS = [["file", "files"], ["dossier", "dossiers"]];
const running = (n) => [`Extra charges are running on ${n[0]}`, `Des charges additionnelles courent sur ${n[1]}`];
const ending = (n) => [`Free time ends soon on ${n[0]}`, `La franchise au port se termine bientôt pour ${n[1]}`];
const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);

/** "59,180 XAF (before VAT, estimate)" in both languages, or null when a day adds nothing. */
const priceOf = (i, en, fr) => (i.perDay > 0 ? [`${en.money(i.perDay, i.currency)} (${i.said[0]})`, `${fr.money(i.perDay, i.currency)} (${i.said[1]})`] : null);

/** One line of a list, in English and in French. */
function line(i, en, fr) {
  const who = [i.file.ref, i.file.client_name].filter(Boolean).join(", ");
  const price = priceOf(i, en, fr);
  if (i.paid) {
    return [
      `${who}: free time ended on ${en.day(i.on)}${price ? `, each extra day costs ${price[0]}` : ""}`,
      `${who}\u00a0: franchise terminée le ${fr.day(i.on)}${price ? `, chaque jour de plus coûte ${price[1]}` : ""}`,
    ];
  }
  return [
    `${who}: free until ${en.day(i.on)}${price ? `, then each extra day costs ${price[0]}` : ""}`,
    `${who}\u00a0: franchise jusqu'au ${fr.day(i.on)}${price ? `, puis chaque jour de plus coûte ${price[1]}` : ""}`,
  ];
}

/** The title and the text of one file's warning, in English and in French. */
function sentence(i, en, fr, mine) {
  const price = priceOf(i, en, fr);
  const still = [`Still in the port: ${en.count(i.boxes, ...CONTAINERS)}.`, `Encore au port\u00a0: ${fr.count(i.boxes, ...CONTAINERS)}.`];
  const holder = i.file.in_charge_name;
  const who = mine ? ["", ""]
    : holder ? [` In charge: ${holder}.`, ` Responsable du dossier\u00a0: ${holder}.`]
      : [" Nobody is in charge of the file.", " Personne n'est responsable du dossier."];
  const [title, body] = i.paid
    ? [
      [`Extra charges have started on file ${i.file.ref}`, `Les charges additionnelles ont commencé, dossier ${i.file.ref}`],
      [
        `Free time ended on ${en.day(i.on)}. ${still[0]}${price ? ` Each extra day now costs ${price[0]}.` : ""}`,
        `La franchise au port s'est terminée le ${fr.day(i.on)}. ${still[1]}${price ? ` Chaque jour de plus coûte maintenant ${price[1]}.` : ""}`,
      ],
    ]
    : [
      [`Free time ends on ${en.day(i.on)}, file ${i.file.ref}`, `La franchise au port se termine le ${fr.day(i.on)}, dossier ${i.file.ref}`],
      [
        `${still[0]}${price ? ` After that day, each extra day costs ${price[0]}.` : ""}`,
        `${still[1]}${price ? ` Après ce jour, chaque jour de plus coûte ${price[1]}.` : ""}`,
      ],
    ];
  return { title: title[0], body: body[0] + who[0], fr: { title: title[1], body: body[1] + who[1] } };
}

/** The bell and the phone, and the facts of the email, for one person's files. */
function telling(items, { userId, opens, en, fr }) {
  if (items.length === 1) {
    const [i] = items;
    const mine = i.file.owner_ops_id === userId && i.file.in_charge_active;
    return {
      ...sentence(i, en, fr, mine),
      entityRef: opens ? `dossier:${i.file.dossier_id}` : null,
      url: opens ? `/operations/files/${i.file.dossier_id}?tab=extra-charges` : null,
      about: {
        ref: `dossier:${i.file.dossier_id}`, file: i.file.ref, client: i.file.client_name, holder: mine ? "" : i.file.in_charge_name || "",
        on: i.on, count: i.boxes, amount: i.perDay, currency: i.currency, state: i.said, variant: mine ? null : "watching",
        facts: [
          [["Shipping Line", "Compagnie maritime"], i.line],
          [["Port", "Port"], i.port],
          [["Due Today, Before VAT", "Dû à ce jour, hors TVA"], { money: i.due, currency: i.currency }],
        ],
      },
    };
  }
  const paid = items.filter((i) => i.paid).length;
  const soon = items.length - paid;
  const files = (n) => [en.count(n, ...FILE_WORDS), fr.count(n, ...FILE_WORDS)];
  const heads = [paid && running(files(paid)), soon && ending(files(soon))].filter(Boolean);
  const lines = items.map((i) => line(i, en, fr));
  const rest = (n) => (lines.length > n ? [`And ${lines.length - n} more`, `Et ${lines.length - n} de plus`] : null);
  const text = (at) => ({
    title: heads.map((h, i) => (i ? lower(h[at]) : h[at])).join([", and ", ", et "][at]),
    body: [...lines.slice(0, 3), rest(3)].filter(Boolean).map((l) => `${l[at]}.`).join(" "),
  });
  return {
    ...text(0),
    fr: text(1),
    entityRef: null,
    url: opens ? "/operations/files" : null,
    about: {
      variant: "many", count: paid || soon, ...(paid && soon ? { state: ending(files(soon)) } : {}),
      items: [...lines.slice(0, LISTED), rest(LISTED)].filter(Boolean),
    },
  };
}

/* ── Who, and once ────────────────────────────────────────────────────────── */

/** Who hears each warning: `Map(userId, [item])`, what costs already first, then the reader's own, then the oldest. */
async function audience(client, news) {
  const inCharge = (i) => (i.file.in_charge_active ? i.file.owner_ops_id : null);
  const ceo = await notificationRepo.roleCodeRecipients(client, ["CEO"]);
  const also = await notificationRepo.roleCodeRecipients(
    client, lateMilestones.alsoTold(await getSetting(client, "operations", "milestone_policy", null)),
  );
  const heard = news.map((i) => ({ item: i, who: new Set([inCharge(i), ...(i.paid ? [...also, ...ceo] : [])].filter(Boolean)) }));
  if (heard.some((h) => !h.who.size)) {
    const editors = await notificationRepo.recipientsWithPermission(client, FILES, "edit");
    for (const h of heard) if (!h.who.size) (editors.length ? editors : ceo).forEach((u) => h.who.add(u));
  }
  const people = new Map();
  for (const { item, who } of heard) for (const userId of who) people.set(userId, [...(people.get(userId) || []), item]);
  for (const [userId, items] of people) {
    const rank = (i) => (i.paid ? 0 : 2) + (inCharge(i) === userId ? 0 : 1);
    items.sort((a, b) => rank(a) - rank(b) || String(a.on).localeCompare(String(b.on)));
  }
  const readers = new Set([...ceo, ...(people.size ? await notificationRepo.recipientsWithPermission(client, FILES, "view") : [])]);
  return { people, readers };
}

/**
 * Look at every open sea import and tell people what they do not know yet.
 *
 * The messages and what was told go together, and each push and email waits for
 * them (`confirmCommitted`): a run that fails half-way tells nobody, and the next
 * morning tells everybody.
 *
 * @param {object} [ctx]  `{ tenantMeta, env }`, so the emails go through the queue
 * @returns {{ looked: number, failed: number, news: number, told: number }}
 */
async function tell(client, { ctx = {}, now = new Date() } = {}) {
  const today = await todayOf(client);
  const tz = await timezoneOf(client);
  const seen = [];
  let failed = 0;
  for (const row of (await repo.openFiles(client)).filter(rules.appliesTo)) {
    try {
      // On its own savepoint: where the whole run is one transaction, a query that
      // fails on this file would otherwise refuse every query after it.
      seen.push(await bestEffort(client, "extra_charge_look", () => look(client, row, today)));
    } catch (err) {
      // One file that cannot be priced does not keep the others from being told.
      failed += 1;
      const say = err instanceof AppError ? "warn" : "error";
      logger[say]({ err, dossierId: row.dossier_id }, "[extra_charges] a file could not be looked at this morning");
    }
  }
  return atomically(client, async () => {
    const [en, fr] = [kit("en", tz, now), kit("fr", tz, now)];
    const news = seen.map((s) => s.news).filter(Boolean);
    const { people, readers } = news.length ? await audience(client, news) : { people: new Map(), readers: new Set() };
    const heard = new Set();
    const { notify } = require("../../notification/notification.service");
    for (const [userId, items] of people) {
      const paid = items.some((i) => i.paid);
      await notify(client, {
        userId,
        eventTypeKey: paid ? events.STARTED : events.FREE_TIME_ENDING,
        category: "files",
        priority: paid ? "HIGH" : "NORMAL",
        confirmCommitted: true,
        ctx,
        ...telling(items, { userId, opens: readers.has(userId), en, fr }),
      });
      items.forEach((i) => heard.add(i));
    }
    // Kept once somebody heard it. What is no longer true is forgotten.
    for (const { row, step, news: item } of seen) {
      if (item ? heard.has(item) : !step && row.told_step) await repo.markTold(client, row.dossier_id, step);
    }
    return { looked: seen.length, failed, news: heard.size, told: people.size };
  });
}

module.exports = { tell, stepOf, telling, SOON_DAYS };
