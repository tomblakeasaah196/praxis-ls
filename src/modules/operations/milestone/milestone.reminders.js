/**
 * "The empty container is due back": told before the shipping line charges
 * (owner, 26/12/2026: "2 days before and the day before and today. Automatic.").
 *
 * Runs with the twice-daily scan, once the scan has dated every file. The person in
 * charge of the file is told; a file nobody is in charge of goes to whoever may
 * change the files. One message to a person a day, whatever number of containers.
 *
 * Only a last free day somebody can count to is told: the days were typed and the
 * container has left the port. Each company sets the days, or none.
 */
"use strict";

const repo = require("./milestone.repo");
const events = require("./milestone.events");
const cal = require("./milestone.calendar");
const { DEFAULT_POLICY } = require("./milestone.schedule");
const { getSetting } = require("../../../shared/config/settings");
const { atomically } = require("../../../shared/db/tx");
const { kit } = require("../../../shared/notifications/mail/format");
const { timezoneOf } = require("../../dashboard/workspace/workspace.time");
const notificationRepo = require("../../notification/notification.repo");

const FILES = "MOD-29";
const LISTED = 12;

/** "today", "tomorrow", "in 2 days", in English and in French. */
const whenOf = (n) => (n === 0 ? ["today", "aujourd'hui"] : n === 1 ? ["tomorrow", "demain"] : [`in ${n} days`, `dans ${n} jours`]);

const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

/** What one person is told, in both languages: the bell, the phone and the email's facts. */
function telling(items, { opens, en, fr }) {
  const say = (lang) => {
    const pick = (pair) => pair[lang === "fr" ? 1 : 0];
    if (items.length === 1) {
      const [i] = items;
      const on = pick([en.day(i.last_day), fr.day(i.last_day)]);
      return {
        title: pick([`Empty container due back ${whenOf(i.left)[0]}, file ${i.ref}`, `Conteneur vide à rendre ${whenOf(i.left)[1]}, dossier ${i.ref}`]),
        body: pick([`${on} is the last free day. After it, the shipping line charges for each day.`, `Le ${on} est le dernier jour gratuit. Ensuite, la compagnie maritime facture chaque jour.`]),
      };
    }
    return {
      title: pick([`${items.length} empty containers are due back`, `${items.length} conteneurs vides sont à rendre`]),
      body: items.slice(0, 3).map((i) => pick([`File ${i.ref}: ${whenOf(i.left)[0]}.`, `Dossier ${i.ref}\u00a0: ${whenOf(i.left)[1]}.`])).join(" "),
    };
  };
  const [first] = items;
  const alone = items.length === 1;
  return {
    ...say("en"),
    fr: say("fr"),
    entityRef: alone && opens ? `dossier:${first.dossier_id}` : null,
    url: !opens ? null : alone ? `/operations/files/${first.dossier_id}?tab=milestones` : "/operations/files",
    about: alone
      ? { ref: `dossier:${first.dossier_id}`, file: first.ref, client: first.client_name || null, on: first.last_day, state: whenOf(first.left) }
      : {
        variant: "many", count: items.length,
        items: items.slice(0, LISTED).map((i) => {
          const who = [i.ref, i.client_name].filter(Boolean).join(", ");
          return [`${who}: ${en.day(i.last_day)}, ${whenOf(i.left)[0]}`, `${who}\u00a0: ${fr.day(i.last_day)}, ${whenOf(i.left)[1]}`];
        }),
      },
  };
}

/** @returns {{ reminded: number }}  how many people were told */
async function remind(client, { ctx = {}, now = new Date() } = {}) {
  const policy = { ...DEFAULT_POLICY, ...(await getSetting(client, "operations", "milestone_policy", null)) };
  const before = (Array.isArray(policy.emptyReminders) ? policy.emptyReminders : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0);
  if (!before.length) return { reminded: 0 };
  return atomically(client, async () => {
    const tz = await timezoneOf(client);
    const today = cal.localDate({ tz }, now);
    const due = (await repo.returnsDue(client, { today, before })).map((r) => ({ ...r, left: daysBetween(today, r.last_day) }));
    if (!due.length) return { reminded: 0 };

    const orphans = due.some((r) => !r.in_charge);
    const editors = orphans ? await notificationRepo.recipientsWithPermission(client, FILES, "edit") : [];
    const readers = new Set(await notificationRepo.recipientsWithPermission(client, FILES, "view"));
    const people = new Map();
    for (const item of due) for (const userId of item.in_charge ? [item.in_charge] : editors) people.set(userId, [...(people.get(userId) || []), item]);

    const { notify } = require("../../notification/notification.service");
    const [en, fr] = [kit("en", tz, now), kit("fr", tz, now)];
    const heard = new Set();
    for (const [userId, items] of people) {
      await notify(client, {
        userId,
        eventTypeKey: events.EMPTY_DUE,
        category: "files",
        priority: "HIGH",
        confirmCommitted: true,
        ctx,
        ...telling(items, { opens: readers.has(userId), en, fr }),
      });
      items.forEach((i) => heard.add(i.milestone_instance_id));
    }
    await repo.markReminded(client, { stages: [...heard], today });
    return { reminded: people.size };
  });
}

module.exports = { remind, telling };
