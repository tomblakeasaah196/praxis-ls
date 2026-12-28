"use strict";
/**
 * Which reminder a loan sends on a day, and what each one says (BIL-11).
 */
const { dueToday, nextReminder } = require("../../src/modules/finance/debt/debt.reminders");
const { compose, bell } = require("../../src/shared/notifications/mail/compose");

const before = (days, more = {}) => ({ timing: "BEFORE", days_before: days, remind_on: null, note: null, user_ids: null, ...more });
const other = (timing, more = {}) => ({ timing, days_before: null, remind_on: null, note: null, user_ids: null, ...more });
const usual = [before(7), before(3), before(1)];
const targets = [{ due_on: "2026-03-15", payment: 500000 }, { due_on: "2026-04-15", payment: 400000 }];
const keys = (today, reminders = usual, list = targets) => dueToday({ targets: list, reminders, today }).map((r) => r.key);

describe("which reminder speaks today", () => {
  test("seven days, three days and one day before each payment, and nothing in between that was not said", () => {
    expect(keys("2026-03-07")).toEqual([]);
    expect(keys("2026-03-08")).toEqual(["BEFORE:2026-03-15:7"]);
    expect(keys("2026-03-11")).toEqual(["BEFORE:2026-03-15:7"]); // already claimed on the 8th: said once
    expect(keys("2026-03-12")).toEqual(["BEFORE:2026-03-15:3"]);
    expect(keys("2026-03-14")).toEqual(["BEFORE:2026-03-15:1"]);
    expect(keys("2026-04-08")).toEqual(["BEFORE:2026-04-15:7"]);
  });
  test("a job that was down all week still speaks on the day itself, and only once for it", () => {
    expect(keys("2026-03-15")).toEqual(["BEFORE:2026-03-15:1"]);
  });
  test("on the day, when it was asked for", () => {
    expect(keys("2026-03-15", [...usual, other("ON")])).toEqual(["ON:2026-03-15"]);
  });
  test("late: one message a day for everything that is late, when it was asked for", () => {
    expect(keys("2026-04-16")).toEqual([]);
    const [said] = dueToday({ targets, reminders: [other("LATE")], today: "2026-04-20" });
    expect(said).toMatchObject({ key: "LATE:2026-04-20", kind: "late", count: 2, days: 36, target: { due_on: "2026-03-15", payment: 900000 } });
  });
  test("a date of its own is said that day, or up to three days after when the job could not run", () => {
    const mine = [other("DATE", { remind_on: "2026-03-01", note: "Call the bank about the renewal" })];
    expect(keys("2026-02-28", mine)).toEqual([]);
    expect(keys("2026-03-01", mine)).toEqual(keys("2026-03-04", mine));
    expect(keys("2026-03-05", mine)).toEqual([]);
    expect(dueToday({ targets: [], reminders: mine, today: "2026-03-01" })[0]).toMatchObject({ kind: "date", note: "Call the bank about the renewal", user_ids: null });
  });
  test("a reminder for some people stays theirs, unless another of the same day is for everyone", () => {
    const [a] = dueToday({ targets, reminders: [before(7, { user_ids: ["u1"] }), before(3)], today: "2026-03-08" });
    expect(a.user_ids).toEqual(["u1"]);
    const [b] = dueToday({ targets, reminders: [before(7, { user_ids: ["u1"] }), before(7)], today: "2026-03-08" });
    expect(b.user_ids).toBeNull();
  });
  test("the next day somebody is reminded", () => {
    const next = (today, reminders = usual) => nextReminder({ targets, reminders, today });
    expect(next("2026-03-01")).toEqual({ on: "2026-03-08", kind: "before", due_on: "2026-03-15" });
    expect(next("2026-03-14")).toEqual({ on: "2026-04-08", kind: "before", due_on: "2026-04-15" });
    expect(next("2026-05-01")).toBeNull();
    expect(next("2026-05-01", [other("LATE")])).toMatchObject({ on: "2026-05-02", kind: "late" });
    expect(next("2026-03-01", [other("DATE", { remind_on: "2026-03-02" })])).toMatchObject({ on: "2026-03-02", kind: "date" });
  });
});

describe("what it says", () => {
  const record = { type: "debt_engagement", row: { ref: "LOAN-0001", amount: "12000000", currency: "XAF", facility: "TERM_LOAN", direction: "BORROWED", party: "Example Bank" } };
  const about = { person: "Example Bank", amount: 500000, currency: "XAF", due: "2026-03-15", days: 3, state: ["200,000 XAF", "200\u00a0000 XAF"] };
  const say = (lang, more = {}) => compose({
    alert: { title: "x", body: "", eventTypeKey: "debt.reminder", entityRef: "debt_engagement:1", category: "finance", linkUrl: "/treasury/financing/1", about: { ...about, ...more }, record },
    lang, origin: "https://acme.example.test", company: "Acme", why: "asked", now: new Date("2026-03-12T08:00:00Z"),
  });
  test.each([
    ["en", "500,000 XAF to Example Bank is due on", "The account that pays it is short by 200,000 XAF"],
    ["fr", "500 000 XAF à payer à Example Bank le", "Il manque 200 000 XAF sur le compte qui la paie"],
  ])("%s: how much, to whom, by when, and what is missing", (lang, heading, short) => {
    const mail = say(lang);
    const plain = (text) => text.replace(/[\u00a0\u202f]/g, " ");
    expect(plain(mail.heading)).toContain(heading);
    expect(plain(mail.lead.join(" "))).toContain(short);
    expect(mail.action.href).toBe("https://acme.example.test/treasury/financing/1");
  });
  test("every telling has its own headline, in both languages", () => {
    const heads = ["before", "today", "late", "late_many", "lent_before", "lent_today", "lent_late", "lent_late_many", "ends", "ended", "date"].flatMap((variant) =>
      ["en", "fr"].map((lang) => say(lang, { variant, count: 2, reference: "LOAN-0001" }).heading));
    expect(new Set(heads).size).toBe(heads.length);
    expect(heads.join(" ")).not.toMatch(/undefined|\{|\}/);
  });
  test("the bell in French says the note its writer left", () => {
    const own = bell({ alert: { title: "Reminder about LOAN-0001, Example Bank", body: "LOAN-0001. Call them", eventTypeKey: "debt.reminder", entityRef: "debt_engagement:1", about: { person: "Example Bank", variant: "date", note: "Call them" }, record }, lang: "fr" });
    expect(own.title).toBe("Rappel sur LOAN-0001, Example Bank");
    expect(own.body).toContain("Call them");
  });
});
