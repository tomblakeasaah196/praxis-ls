"use strict";

/**
 * Every alert names the paper by what it is and its number, and says it once
 * (APP-55, 1 January 2027).
 *
 * A click test of the launch read "Cash request 467b08f1" in the bell, and
 * "Costing approved: Costing approved: SLS-CST-2027-0019" in the pop-up. Nobody
 * can act on the start of an id, and a title said twice hides what comes after
 * it. So every event of the registry is written here for every kind of record
 * there is, with its number, without one, and when it cannot be read; in the
 * bell, in its French, and in the email. The last look (plain-line.js) is what
 * holds for a producer nobody thought of.
 */

const { NOTIFIABLE, describeEvent, aboutOf } = require("../../src/shared/notifications/notify-events");
const labels = require("../../src/shared/notifications/record-label");
const { plainly, reread, saidOnce } = require("../../src/shared/notifications/plain-line");
const { bell, compose } = require("../../src/shared/notifications/mail/compose");
const mailRecords = require("../../src/shared/notifications/mail/records");

const ID = "467b08f1-0000-4000-8000-000000000001";
/** The start of any id: eight of its characters, with a letter and a figure among them. */
const CODE = /\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{8}\b/i;
const PAYLOAD = { amount_xaf: 250000, by: { name: "Paul Atiock", email: "paul@example.test" }, reason: "The haulage", dossier_id: ID };

const twice = (title, body) => Boolean(body) && body.toLowerCase().startsWith(title.toLowerCase());
const types = Object.keys(labels.REGISTRY);

/** What the record says of itself: numbered, not numbered yet, or not to be read at all. */
const TELLINGS = {
  "with its number": (noun) => ({ noun, label: "SLS-CST-2027-0019", party: "Acme", who: null }),
  "with no number yet": (noun) => ({ noun, label: "for Acme", party: "SLS-OPS-2027-0001", who: null, draft: true }),
  "that cannot be read": () => null,
};

describe.each(Object.entries(NOTIFIABLE))("%s", (key, cfg) => {
  it.each(Object.keys(TELLINGS))("names the paper %s, once, for every kind of record", (telling) => {
    for (const type of types) {
      const entityRef = `${type}:${ID}`;
      const resolved = TELLINGS[telling](labels.REGISTRY[type].noun);
      const { title, body } = describeEvent(cfg, { entityRef, payload: PAYLOAD, resolved });
      const alert = { title, body, entityRef, eventTypeKey: key, about: aboutOf(cfg, { payload: PAYLOAD }), record: null };
      const fr = bell({ alert, lang: "fr" }) || { title: "", body: "" };
      const mails = ["en", "fr"].map((lang) => compose({ alert, lang, origin: null }));
      const read = [title, body, fr.title, fr.body, ...mails.flatMap((m) => [m.subject, m.heading, m.preheader, ...m.lead])].join("\n");

      expect([type, CODE.test(read)]).toEqual([type, false]);
      expect([type, title, body, twice(title, body)]).toEqual([type, title, body, false]);
      expect([type, fr.title, fr.body, twice(fr.title, fr.body)]).toEqual([type, fr.title, fr.body, false]);
      for (const m of mails) expect([type, m.heading, twice(m.heading, m.lead.join(" "))]).toEqual([type, m.heading, false]);
      if (resolved && !cfg.compose) expect(body).toMatch(resolved.draft ? /[fF]or Acme, SLS-OPS-2027-0001/ : /SLS-CST-2027-0019, Acme/);
    }
  });
});

describe("a kind of record", () => {
  it("has words of its own in both languages, whichever list it is on", () => {
    for (const type of new Set([...types, ...Object.keys(mailRecords.REGISTRY), ...Object.keys(mailRecords.SAME)])) {
      const ref = `${type}:${ID}`;
      expect([type, CODE.test(labels.fallbackRef(ref)), /_/.test(labels.fallbackRef(ref))]).toEqual([type, false, false]);
      expect([type, Boolean(mailRecords.nounOf(ref))]).toEqual([type, true]);
    }
  });
});

/** A connection that knows one payment request, numbered since the alert was written. */
const connection = (row = { label: "SLS-CSH-2027-0004", party: "Garage Mbarga", who: null }) => ({
  query: async (sql) => ({ rows: /AS label/.test(sql) && row ? [row] : [] }),
});
const entityRef = `cash_request:${ID}`;

describe("the last look at an alert, whoever wrote it", () => {
  it("puts the record's name where its id was, in both languages, and says the title once", async () => {
    const said = await plainly(connection(), {
      eventTypeKey: "approval.pending", entityRef,
      title: "Approval needed", body: "Approval needed: Cash request 467b08f1 is awaiting your approval.",
      fr: { title: "Approbation requise", body: "Approbation requise\u00a0: cash request 467b08f1 attend votre approbation." },
    });
    expect(said.body).toBe("Payment request SLS-CSH-2027-0004, Garage Mbarga is awaiting your approval.");
    expect(said.fr.body).toBe("demande de décaissement SLS-CSH-2027-0004, Garage Mbarga attend votre approbation.");
  });

  it("says only what it is when the record is gone", async () => {
    const said = await plainly(connection(null), { entityRef, title: "Approved", body: "Your cash request 467b08f1 was approved." });
    expect(said.body).toBe("Your payment request was approved.");
  });

  it("asks nothing of the database for an alert that is right, and hands it on as it came", async () => {
    const query = jest.fn();
    const notice = { entityRef, title: "Approved", body: "Your payment request SLS-CSH-2027-0004 was approved.", priority: "HIGH", url: "/x" };
    expect(await plainly({ query }, notice)).toEqual(notice);
    expect(query).not.toHaveBeenCalled();
  });

  it("never touches what somebody wrote", async () => {
    const notice = { eventTypeKey: "comms.message_posted", entityRef: `comms_message:${ID}`, title: "Awa Ndiaye", body: "Awa Ndiaye: that is me. 467b08f1" };
    expect(await plainly(connection(), notice)).toEqual(notice);
  });

  it.each([
    ["Costing approved", "Costing approved: SLS-CST-2027-0019, Acme.", "SLS-CST-2027-0019, Acme."],
    ["Chiffrage approuvé", "Chiffrage approuvé\u00a0: SLS-CST-2027-0019.", "SLS-CST-2027-0019."],
    ["Payroll posted", "Payroll posted.", null],
    ["Document expired", "Insurance expired on 23/12/2026.", "Insurance expired on 23/12/2026."],
    ["Your password was changed", "Your password was changed and your other session was signed out.", "Your password was changed and your other session was signed out."],
  ])("%s | %s", (title, body, left) => expect(saidOnce(title, body)).toBe(left));
});

describe("an alert that was written before", () => {
  it("is read with the number its record has by now", async () => {
    const rows = [
      { entity_ref: entityRef, title: "Approval needed", body: "Cash request 467b08f1 is awaiting your approval: 250,000 XAF.", title_fr: null, body_fr: null },
      { entity_ref: entityRef, title: "Approved", body: "Your cash request 467b08f1 was approved.", title_fr: "Approuvé", body_fr: "Approuvé par Awa (réf. 467b08f1)" },
      { entity_ref: "role:x", title: "Hello", body: null, title_fr: null, body_fr: null },
    ];
    await reread(connection(), rows);
    expect(rows.map((r) => r.body)).toEqual([
      "Payment request SLS-CSH-2027-0004, Garage Mbarga is awaiting your approval: 250,000 XAF.",
      "Your payment request SLS-CSH-2027-0004, Garage Mbarga was approved.",
      null,
    ]);
    expect(rows[1].body_fr).toBe("Approuvé par Awa");
  });
});
