/**
 * Telling people that work is late (owner, 24/12/2026). Runs after the
 * twice-daily scan has looked at every file (jobs/handlers/milestone-sla).
 *
 * WHO
 *   the person in charge   every late milestone of their files
 *   the roles in Also Tell every late milestone of every file. Each company
 *                          ticks its own (packages/shared, late-milestones.js)
 *   the CEO                only a promise: a date the client was given that can
 *                          no longer be met, or that the policy moved
 * Work nobody of these would hear of goes to whoever may change the files, then
 * to the CEO: late work with no reader is why this exists.
 *
 * ONCE. Every save and every step rewrites a milestone's health, so what the scan
 * finds changed is not what is new to people: a milestone that turned late when
 * somebody saved its file was never told at all. What was told is kept beside it
 * (`told_health`), and forgotten once it is no longer late. A file that misses its
 * promise is told as one thing, not as the ten milestones left on it.
 *
 * TOGETHER. One message to a person per scan, whatever became late: a bad morning
 * is one email with a list, never twenty.
 */
"use strict";

const { lateMilestones } = require("@praxis/shared");
const repo = require("./milestone.repo");
const events = require("./milestone.events");
const cal = require("./milestone.calendar");
const { HEALTH } = require("./milestone.schedule");
const { emitEvent } = require("../../../shared/events/emit");
const { getSetting } = require("../../../shared/config/settings");
const { atomically } = require("../../../shared/db/tx");
const { kit } = require("../../../shared/notifications/mail/format");
const { appLanguage } = require("../../../shared/notifications/mail/language");
const { timezoneOf } = require("../../dashboard/workspace/workspace.time");
const notificationRepo = require("../../notification/notification.repo");

const FILES = "MOD-29";
/** How many lines one message lists. The files screen has them all. */
const LISTED = 12;

const nameOf = (s) => [s.label_en || s.label, s.label || s.label_en];
/** In a sentence for the bell: the rest is English and said in French by the screen, a milestone's two names are data. */
const nameIn = (s, lang) => nameOf(s)[lang === "fr" ? 1 : 0];
const fileOf = (r) => ({
  dossier_id: r.dossier_id, ref: r.ref, client: r.client_name || null, inChargeName: r.in_charge_name || null,
  inCharge: r.in_charge_active ? r.owner_ops_id : null,
});

/**
 * What nobody has been told: `[{ kind, file, stages, releases, ... }]`.
 *
 *   late    one milestone past its day
 *   missed  a file whose work left no longer fits before the promised date
 *   moved   the same, on a service whose policy moves the date by itself
 *
 * `today` is the company's day: a forecast already behind us is said by nobody.
 */
function newsOf(stages, releases, today) {
  const files = new Map();
  const at = (r) => {
    if (!files.has(r.dossier_id)) files.set(r.dossier_id, { file: fileOf(r), stages: [], releases: [] });
    return files.get(r.dossier_id);
  };
  for (const r of releases) at(r).releases.push(r);
  for (const s of stages) at(s).stages.push(s);

  const news = [];
  const known = [];
  for (const f of files.values()) {
    const missed = f.stages.filter((s) => s.health === HEALTH.BREACH);
    const ids = missed.map((s) => s.milestone_instance_id);
    if (f.releases.length) {
      news.push({
        kind: "moved", file: f.file, stages: ids, releases: f.releases.map((r) => r.milestone_rebaseline_log_id),
        from: f.releases[0].old_due, to: f.releases[f.releases.length - 1].new_due,
      });
    } else if (missed.length && !missed.some((s) => s.told_health === HEALTH.BREACH)) {
      const promise = missed.find((s) => s.is_target_lock) || missed[missed.length - 1];
      const { planned_due: from, forecast_due: to } = promise;
      news.push({ kind: "missed", file: f.file, stages: ids, releases: [], from, to: to > from && to >= today ? to : null });
    } else {
      known.push(...ids);
    }
    for (const s of f.stages.filter((x) => x.health === HEALTH.DELAYED)) {
      // Told of the promise first, and now of this milestone: the same bad news.
      if (s.told_health) known.push(s.milestone_instance_id);
      else news.push({ kind: "late", file: f.file, stages: [s.milestone_instance_id], releases: [], stage: s, from: s.planned_due });
    }
  }
  return { news, known };
}

/** One line of a list, in English and in French. */
function line(item, en, fr) {
  const who = [item.file.ref, item.file.client].filter(Boolean).join(", ");
  const day = (d) => [en.day(d), fr.day(d)];
  const [from, to] = [day(item.from), day(item.to)];
  if (item.kind === "late") {
    const [name, nom] = nameOf(item.stage);
    return from[0] ? [`${who}: ${name}, due ${from[0]}`, `${who}\u00a0: ${nom}, prévu le ${from[1]}`] : [`${who}: ${name}`, `${who}\u00a0: ${nom}`];
  }
  if (item.kind === "moved") return [`${who}: the promised date moved from ${from[0]} to ${to[0]}`, `${who}\u00a0: la date promise passe du ${from[1]} au ${to[1]}`];
  return item.to
    ? [`${who}: promised for ${from[0]}, now expected on ${to[0]}`, `${who}\u00a0: promis pour le ${from[1]}, attendu le ${to[1]}`]
    : [`${who}: promised for ${from[0]}`, `${who}\u00a0: promis pour le ${from[1]}`];
}

/** The same news as a sentence, for the bell: it says it in the reader's language (client/src/lib/server-words.ts). */
function sentence(item, en, lang) {
  const file = [item.file.ref, item.file.client].filter(Boolean).join(", ");
  const from = en.day(item.from);
  if (item.kind === "late") return `${nameIn(item.stage, lang)} is late on file ${file}${from ? `, due on ${from}` : ""}.`;
  if (item.kind === "moved") return `The promised date of file ${file} moved from ${from} to ${en.day(item.to)}.`;
  return `File ${file} was promised for ${from}${item.to ? ` and is now expected on ${en.day(item.to)}` : ""}.`;
}

const files = (n) => (n === 1 ? "1 file" : `${n} files`);
const milestones = (n) => (n === 1 ? "1 milestone is late" : `${n} milestones are late`);
/** Beside promises, in the email: its heading counts those. */
const lateToo = (n) =>
  n === 1 ? ["1 milestone is late too", "1 jalon est aussi en retard"] : [`${n} milestones are late too`, `${n} jalons sont aussi en retard`];

/** The bell's two lines and the email's facts, for one person's news. `lang` is the language they have the app in. */
function telling(items, { userId, opens, en, fr, lang = "en" }) {
  if (items.length === 1) {
    const [item] = items;
    const { file, kind } = item;
    const mine = file.inCharge === userId;
    const holder = mine ? "" : file.inChargeName;
    const who = mine ? "" : file.inChargeName ? ` In charge: ${file.inChargeName}.` : " Nobody is in charge of the file.";
    const words = {
      late: () => ({ title: `${nameIn(item.stage, lang)} is late on file ${file.ref}`, body: `It was due on ${en.day(item.from)}.${who}` }),
      missed: () => ({
        title: `File ${file.ref} will miss the promised date`,
        body: `It was promised for ${en.day(item.from)}${item.to ? ` and is now expected on ${en.day(item.to)}` : ""}.${who}`,
      }),
      moved: () => ({ title: `The promised date moved on file ${file.ref}`, body: `It was ${en.day(item.from)} and is now ${en.day(item.to)}.${who}` }),
    }[kind]();
    return {
      ...words,
      entityRef: opens ? `dossier:${file.dossier_id}` : null,
      url: opens ? `/operations/files/${file.dossier_id}?tab=milestones` : null,
      about: {
        ref: `dossier:${file.dossier_id}`, file: file.ref, client: file.client, holder, on: item.from, due: item.to || null,
        ...(kind === "late" ? { state: nameOf(item.stage) } : {}),
        variant: kind === "moved" ? "moved" : mine ? null : "watching",
      },
    };
  }
  const promises = items.filter((i) => i.kind !== "late").length;
  const late = items.length - promises;
  const lines = items.map((i) => line(i, en, fr));
  const more = lines.length - LISTED;
  return {
    title: !promises ? milestones(late) : `${files(promises)} will miss the promised date${late ? `, and ${milestones(late)}` : ""}`,
    body: [...items.slice(0, 3).map((i) => sentence(i, en, lang)), lines.length > 3 ? `And ${lines.length - 3} more.` : null].filter(Boolean).join(" "),
    entityRef: null,
    url: opens ? "/operations/files?late=1" : null,
    about: {
      variant: "many", count: promises || late,
      ...(promises && late ? { state: lateToo(late) } : {}),
      items: [...lines.slice(0, LISTED), ...(more > 0 ? [[`And ${more} more`, `Et ${more} de plus`]] : [])],
    },
  };
}

/** Who hears each piece of news: `Map(userId, [item])`, promises first, then the
 *  reader's own files, then the oldest. */
async function audience(client, news) {
  const setting = await getSetting(client, "operations", "milestone_policy", null);
  const also = await notificationRepo.roleCodeRecipients(client, lateMilestones.alsoTold(setting));
  const ceo = await notificationRepo.roleCodeRecipients(client, ["CEO"]);
  const orphans = news.filter((i) => !i.file.inCharge && !also.length && (i.kind === "late" || !ceo.length));
  const editors = orphans.length ? await notificationRepo.recipientsWithPermission(client, FILES, "edit") : [];

  const people = new Map();
  for (const item of news) {
    const who = new Set([item.file.inCharge, ...also, ...(item.kind === "late" ? [] : ceo)].filter(Boolean));
    if (!who.size) (editors.length ? editors : ceo).forEach((u) => who.add(u));
    for (const userId of who) people.set(userId, [...(people.get(userId) || []), item]);
  }
  for (const [userId, items] of people) {
    const rank = (i) => (i.kind === "late" ? 2 : 0) + (i.file.inCharge === userId ? 0 : 1);
    items.sort((a, b) => rank(a) - rank(b) || String(a.from).localeCompare(String(b.from)));
  }
  const readers = new Set([...ceo, ...(people.size ? await notificationRepo.recipientsWithPermission(client, FILES, "view") : [])]);
  return { people, readers };
}

/**
 * Tell people what became late since they were last told.
 *
 * In one transaction with what was told, and each push and email waits for it
 * (`confirmCommitted`): a scan that fails half-way tells nobody, and the next one
 * tells everybody.
 *
 * @param {object} [ctx]  `{ tenantMeta, env }`, so the emails go through the queue
 * @returns {{ news: number, told: number }}  pieces of news, and people told
 */
async function tell(client, { ctx = {}, now = new Date() } = {}) {
  return atomically(client, async () => {
    const tz = await timezoneOf(client);
    const [en, fr] = [kit("en", tz, now), kit("fr", tz, now)];
    await repo.forgetTold(client);
    const { news, known } = newsOf(await repo.lateStages(client), await repo.untoldReleases(client), cal.localDate({ tz }, now));
    const { people, readers } = news.length ? await audience(client, news) : { people: new Map(), readers: new Set() };

    const heard = new Set();
    const { notify } = require("../../notification/notification.service");
    for (const [userId, items] of people) {
      const promise = items.some((i) => i.kind !== "late");
      await notify(client, {
        userId,
        eventTypeKey: promise ? events.SLA_BREACH_FORECAST : events.OVERDUE,
        category: "files",
        priority: promise ? "HIGH" : "NORMAL",
        confirmCommitted: true,
        ctx,
        ...telling(items, { userId, opens: readers.has(userId), en, fr, lang: await appLanguage(client, userId) }),
      });
      items.forEach((i) => heard.add(i));
    }

    const said = news.filter((i) => heard.has(i));
    await repo.markTold(client, { stages: [...known, ...said.flatMap((i) => i.stages)], releases: said.flatMap((i) => i.releases) });
    for (const { stage, file } of said.filter((i) => i.kind === "late")) {
      await emitEvent(client, {
        eventTypeKey: events.OVERDUE, moduleKey: events.MODULE, entityRef: `dossier:${file.dossier_id}`, actorUserId: null,
        payload: { milestone_instance_id: stage.milestone_instance_id, code: stage.code, health: stage.health, planned_due: stage.planned_due, forecast_due: stage.forecast_due, owner_tier: stage.owner_tier },
      });
    }
    return { news: said.length, told: people.size };
  });
}

module.exports = { tell, newsOf, telling };
