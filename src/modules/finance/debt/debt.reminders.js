/**
 * The reminders of a loan, to the people picked for it (BIL-11).
 *
 * "This is very important so we dont default a payment due to our omission"
 * (owner, 28/12/2026). Whoever records a loan picks who is reminded and when:
 * days before each payment, on the day, every day while it is late, or on a
 * date of their own. It rings the bell and the phone and is emailed, whatever
 * each person switched off, because they were chosen by name for this loan.
 *
 * Each reminder is claimed once under a key that names what it is about
 * (`debt_reminder_sent`), so a job that runs twice sends once, and one that did
 * not run catches up with the nearest reminder rather than with all of them.
 */
"use strict";

const crypto = require("crypto");
const { loan: rules, financing } = require("@praxis/shared");
const repo = require("./debt.repo");
const events = require("./debt.events");
const tables = require("./debt.table");
const { cover } = require("./debt.cover");
const { ref } = require("./debt.entries");
const { moneyText } = require("../../../shared/text/figures");
const { bell } = require("../../../shared/notifications/mail/compose");

/** How long after its date a reminder of its own is still worth sending, when the job could not run that day. */
const DATE_GRACE_DAYS = 3;

const clean = (n) => Math.round(Number(n || 0) * 100) / 100;

/** Everyone picked for the loan (null) as soon as one of these reminders is for everyone. */
const whoOf = (rows) => (rows.some((r) => !r.user_ids || !r.user_ids.length) ? null : [...new Set(rows.flatMap((r) => r.user_ids))]);
const noteOf = (rows) => rows.map((r) => String(r.note || "").trim()).filter(Boolean).join(" ") || null;

/**
 * What must be said today about one loan. Pure.
 *
 * `targets`: [{ due_on, payment }], what is not paid yet. Before a payment only
 * the nearest reminder speaks: with three and seven days chosen, two days
 * before is the three days' turn, and the seven days' is over.
 */
function dueToday({ targets, reminders, today }) {
  const of = (timing) => reminders.filter((r) => r.timing === timing);
  const out = [];
  const say = (rows, key, more) => out.push({ key, user_ids: whoOf(rows), note: noteOf(rows), ...more });

  for (const t of targets) {
    const left = rules.daysBetween(today, t.due_on);
    if (left < 0) continue;
    if (left === 0 && of("ON").length) { say(of("ON"), `ON:${t.due_on}`, { kind: "today", days: 0, target: t }); continue; }
    const reached = of("BEFORE").filter((r) => Number(r.days_before) >= left);
    if (!reached.length) continue;
    const nearest = Math.min(...reached.map((r) => Number(r.days_before)));
    say(reached.filter((r) => Number(r.days_before) === nearest), `BEFORE:${t.due_on}:${nearest}`, { kind: left ? "before" : "today", days: left, target: t });
  }

  const late = targets.filter((t) => t.due_on < today);
  if (late.length && of("LATE").length) {
    const first = late[0];
    say(of("LATE"), `LATE:${today}`, {
      kind: "late", days: rules.daysBetween(first.due_on, today), count: late.length,
      target: { due_on: first.due_on, payment: late.some((t) => t.payment === null) ? null : clean(late.reduce((a, t) => a + t.payment, 0)) },
    });
  }

  for (const r of of("DATE")) {
    const since = rules.daysBetween(r.remind_on, today);
    if (since < 0 || since > DATE_GRACE_DAYS) continue;
    const mark = crypto.createHash("sha256").update(String(r.note || "")).digest("hex").slice(0, 8);
    say([r], `DATE:${r.remind_on}:${mark}`, { kind: "date", days: null, target: null });
  }
  return out;
}

/**
 * What a loan has to be reminded about: each payment of its table that is not
 * paid; without a table, the whole of it on its last day; a line, an overdraft
 * or a guarantee, the day it ends.
 */
async function targetsOf(client, loan, { today }) {
  if (loan.status !== "ACTIVE") return [];
  const end = rules.dayOf(loan.due_on);
  if (!financing.isMoney(loan)) return end ? [{ due_on: end, payment: null }] : [];
  const lines = tables.standing(await repo.lines(client, loan.debt_engagement_id), { loan, today });
  if (lines.length) return lines.filter((l) => l.status !== "PAID").map((l) => ({ due_on: l.due_on, payment: l.to_pay }));
  const owed = clean(Number(loan.principal) - Number(loan.principal_paid) + Number(loan.interest_charged) - Number(loan.interest_paid));
  return end && owed > 0 ? [{ due_on: end, payment: owed }] : [];
}

/** The next day somebody is reminded, after today: { on, kind, due_on }, or null. Pure. */
function nextReminder({ targets, reminders, today }) {
  const days = reminders.flatMap((r) => {
    if (r.timing === "DATE") return [{ on: r.remind_on, kind: "date", due_on: null }];
    if (r.timing === "LATE") return targets.length ? [{ on: rules.addDays(targets[0].due_on < today ? today : targets[0].due_on, 1), kind: "late", due_on: targets[0].due_on }] : [];
    return targets.map((t) => ({ on: r.timing === "ON" ? t.due_on : rules.addDays(t.due_on, -Number(r.days_before)), kind: r.timing === "ON" ? "today" : "before", due_on: t.due_on }));
  });
  return days.filter((x) => x.on > today).sort((a, b) => (a.on < b.on ? -1 : 1))[0] || null;
}

/** Which telling of the reminder: words.js names them the same way. */
function variantOf(loan, said) {
  if (said.kind === "date") return "date";
  if (!financing.isMoney(loan)) return said.kind === "late" ? "ended" : "ends";
  const own = said.kind === "late" && said.count > 1 ? "late_many" : said.kind;
  return loan.direction === "LENT" ? `lent_${own}` : own;
}

/** Who is told: the people picked who can still sign in; when none can, whoever may approve a loan. */
async function readers(client, loan, only) {
  const picked = (await repo.people(client, loan.debt_engagement_id)).filter((p) => p.active && (!only || only.includes(p.user_id))).map((p) => p.user_id);
  if (picked.length) return picked;
  const everyone = (await repo.people(client, loan.debt_engagement_id)).filter((p) => p.active).map((p) => p.user_id);
  if (everyone.length) return everyone;
  return require("../../notification/notification.repo").recipientsWithPermission(client, events.MODULE, "approve");
}

/** Say one thing once. The bell, in both languages, and the email all come from words.js and the same facts. */
async function tell(client, loan, { key, userIds, about, variant = null, eventTypeKey, urgent }) {
  if (!userIds.length || !(await repo.claimReminder(client, loan.debt_engagement_id, key, userIds.length))) return 0;
  const alert = {
    eventTypeKey, entityRef: ref(loan.debt_engagement_id),
    about: { person: loan.party_name, reference: loan.doc_number, ...(variant ? { variant } : {}), ...about },
  };
  // `bell` shows a name, an amount or a note only when the line it is given shows them.
  const shown = [loan.party_name, about.amount ? moneyText(about.amount, about.currency) : "", about.note].filter(Boolean).join(" ");
  const { title, body } = bell({ alert: { ...alert, title: shown }, lang: "en" });
  await require("../../notification/notification.service").notifyMany(client, userIds, {
    ...alert, title, body, priority: urgent ? "HIGH" : "NORMAL", force: true, confirmCommitted: true,
  });
  return userIds.length;
}

/** Send what is due today about one loan. Inside the caller's transaction, the loan's row held. */
async function remind(client, loan, { today }) {
  const reminders = await repo.reminders(client, loan.debt_engagement_id);
  if (!reminders.length) return 0;
  let sent = 0;
  for (const said of dueToday({ targets: await targetsOf(client, loan, { today }), reminders, today })) {
    const { target } = said;
    const short = target && target.payment !== null ? await cover(client, loan, { by: target.due_on < today ? today : target.due_on, today }) : null;
    const missing = short && short.short > 0 ? short : null;
    sent += (await tell(client, loan, {
      key: said.key, userIds: await readers(client, loan, said.user_ids),
      eventTypeKey: events.REMINDER, variant: variantOf(loan, said), urgent: Boolean(missing) || said.kind === "late" || (said.days !== null && said.days <= 1),
      about: {
        ...(target && target.payment !== null ? { amount: target.payment, currency: loan.currency } : {}),
        ...(target ? { due: target.due_on } : {}), ...(said.days ? { days: said.days } : {}), ...(said.count > 1 ? { count: said.count } : {}),
        ...(missing ? { state: ["en", "fr"].map((lang) => moneyText(missing.short, missing.currency, lang)) } : {}),
        ...(said.note ? { note: said.note } : {}),
      },
    })) ? 1 : 0;
  }
  return sent;
}

/** A month's interest could not enter the books: said once a day. The loan's page says why, in the reader's language. */
const tellNotBooked = async (client, loan, { today }) => tell(client, loan, {
  key: `INTEREST:${today}`, userIds: await readers(client, loan, null), eventTypeKey: events.NOT_BOOKED, urgent: true, about: {},
});

module.exports = { dueToday, nextReminder, targetsOf, remind, tellNotBooked };
