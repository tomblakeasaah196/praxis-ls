"use strict";

/**
 * Every alert has words of its own, in both languages (owner, 23/12/2026: "an
 * example of a useless mail... I guess there might be a couple of gaps like this").
 *
 * The gap was structural. A producer handed notify() a title and a body, the
 * email printed them, and nobody noticed that most bodies were a reference number.
 * So this test reads the source for every event key that can reach a person
 * (tests/helpers/alert-keys.js) and fails when one has no entry in
 * shared/notifications/mail/words.js: a new alert arrives with its email written.
 */

const { alertKeys } = require("../helpers/alert-keys");
const { WORDS, OPEN, CATEGORY_WORDS, REASONS } = require("../../src/shared/notifications/mail/words");
const { NOTIFIABLE } = require("../../src/shared/notifications/notify-events");
const { CATEGORIES } = require("../../src/shared/notifications/categories");
const { emailDefaultFor } = require("../../packages/shared/rules/notification-email-default");

/** Keys chosen at run time. A new entry here says what the choice is between. */
const CHOSEN = {
  "src/modules/master/client_application/client_application.alerts.js: d.eventTypeKey": ["client.application_approved", "client.application_rejected", "client.application_returned"],
  "src/modules/costing/costing_request/costing_request.notices.js: KINDS[kind].event": [
    "costing_request.requested", "costing_request.assigned", "costing_request.reminded", "costing_request.priced", "costing_request.cancelled",
  ],
  "src/modules/dashboard/workspace/task-notice.service.js: EVENTS[n.kind]": ["task.assigned", "task.status_changed", "task.updated", "task.moved", "task.overdue", "task.offered", "task.waiting"],
  "src/modules/hr/hr_sanction/hr_sanction.service.js: event": ["hr_sanction.created", "hr_sanction.lifted", "hr_sanction.ended"],
  "src/modules/hr/hr_sanction/hr_sanction.service.js: key": ["hr_sanction.approved", "hr_sanction.rejected"],
  "src/modules/mail/mail/mail-notify.service.js: row.is_new_thread": ["email.thread.created", "email.thread.replied"],
  "src/modules/commercial/extra_charge_simulation/extra_charge_simulation.warnings.js: paid": ["extra_charges.started", "extra_charges.free_time_ending"],
  "src/modules/operations/milestone/milestone.late.js: promise": ["milestone.sla_breach_forecast", "milestone.overdue"],
  "src/shared/notifications/notify-note.js: key": ["record_note.added", "record_note.mentioned"],
  "src/services/workflow/notify-approvals.js: reminder": ["approval.reminder", "approval.pending"],
  "src/services/workflow/notify-approvals.js: approved": ["approval.approved", "approval.rejected"],
  "src/services/workflow/notify-approvals.js: eventKey": ["transit_order.unlocked", "delivery_note.unlocked"],
  "src/services/workflow/notify-approvals.js: escalation": ["approval.overdue", "approval.reminder"],
};

const { keys, unresolved } = alertKeys();
const everyKey = [...new Set([
  ...keys.keys(), ...Object.keys(NOTIFIABLE), ...Object.values(CHOSEN).flat(),
  "document_vault.expiring", "document_vault.expired",
])].sort();

/** Every `[English, French]` in an entry, with a name for the failure message. */
function lines(entry, at = "") {
  const out = [];
  for (const part of ["head", "lead", "also"]) (entry[part] || []).forEach((l, i) => out.push([`${at}${part}[${i}]`, l]));
  if (entry.go) out.push([`${at}go`, entry.go]);
  if (entry.list) out.push([`${at}list`, entry.list]);
  for (const [name, v] of Object.entries(entry.variants || {})) out.push(...lines(v, `${at}${name}.`));
  return out;
}

describe("every alert that can be emailed has words", () => {
  it("finds the alerts in the source", () => {
    expect(everyKey.length).toBeGreaterThan(90);
    expect(everyKey).toEqual(expect.arrayContaining(["quote_request.created", "task.assigned", "approval.pending", "comms.message_posted"]));
  });

  it("knows what every key chosen at run time can be", () => {
    expect([...new Set(unresolved)].filter((u) => !CHOSEN[u])).toEqual([]);
  });

  it.each(everyKey)("%s", (key) => {
    expect([key, Boolean(WORDS[key])]).toEqual([key, true]);
  });

  it("holds no words for an event nothing announces", () => {
    expect(Object.keys(WORDS).filter((k) => !everyKey.includes(k))).toEqual([]);
  });
});

describe("the words themselves", () => {
  it.each(Object.entries(WORDS))("%s reads well in both languages", (key, entry) => {
    expect(entry.head.length).toBeGreaterThan(0);
    for (const [where, line] of lines(entry)) {
      const [en, fr] = line;
      expect([key, where, typeof en, typeof fr]).toEqual([key, where, "string", "string"]);
      // No dash a person would read, and French spacing that cannot wrap.
      expect([key, where, /[\u2013\u2014]|--/.test(en + fr)]).toEqual([key, where, false]);
      expect([key, where, / [?!:;»]|« /.test(fr)]).toEqual([key, where, false]);
      // A record's id, or a code, is never a sentence.
      expect([key, where, /[A-Z]{2,}_[A-Z]{2,}|undefined|null/.test(en + fr)]).toEqual([key, where, false]);
    }
  });

  it.each(Object.entries(WORDS))("%s always has something to say", (key, entry) => {
    // The last headline needs nothing the record may lack. {a}, {A}, {e} and
    // {noun} come from the record's type, which is always known.
    const bare = (l) => !/\{(?!(a|A|e|noun)\})/.test(l[0] + l[1]);
    expect([key, bare(entry.head[entry.head.length - 1])]).toEqual([key, true]);
    for (const [name, v] of Object.entries(entry.variants || {})) {
      if (v.head) expect([key, name, bare(v.head[v.head.length - 1])]).toEqual([key, name, true]);
    }
  });

  it("names every category, and why the email was sent", () => {
    for (const c of CATEGORIES) {
      expect([c.key, (CATEGORY_WORDS[c.key] || [])[0]]).toEqual([c.key, c.label]);
      expect(CATEGORY_WORDS[c.key][1]).toBeTruthy();
    }
    for (const pair of [OPEN, ...Object.values(REASONS)]) {
      expect(pair).toHaveLength(2);
      expect(pair.join(" ")).not.toMatch(/[\u2013\u2014]|--/);
    }
  });
});

describe("private events", () => {
  // Owner, 23/12/2026: "say what, hide the details" for salaries, advances,
  // sanctions, HR queries and reviews.
  const PRIVATE = /^(hr_sanction|hr_query|appraisal|payroll)\./;
  it.each(everyKey.filter((k) => PRIVATE.test(k)))("%s is private", (key) => {
    expect([key, WORDS[key].private]).toEqual([key, true]);
    // Not even the words may ask for a figure or a reason.
    expect(JSON.stringify(WORDS[key])).not.toMatch(/\{(amount|reason|by|file)\}/);
  });
});

describe("email on by default", () => {
  // A note emails whoever it names, and nobody else (owner, 25/12/2026).
  it("is tasks, client activity, approvals, one's own files, being named in a note and an answered ticket, and nothing else", () => {
    expect(CATEGORIES.map((c) => c.key).filter(emailDefaultFor).sort()).toEqual(["approvals", "clients", "files", "mentions", "support", "tasks"]);
  });
});
