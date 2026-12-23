"use strict";

/**
 * The alert email as a person reads it (owner, 23/12/2026).
 *
 * The one that was sent back said "New quote request from the website / Hi JBS, /
 * SLAS-SQ-2026-0014 · Momo and Sons PLC" and stopped: no facts, no button. What is
 * pinned here is the opposite: what happened, the facts, one button that opens the
 * record, whom to call, in the reader's language; and that a private event says
 * what and never how much or why.
 */

const { compose, choose, PREFERENCES_PATH } = require("../../src/shared/notifications/mail/compose");
const { WORDS } = require("../../src/shared/notifications/mail/words");
const { kit } = require("../../src/shared/notifications/mail/format");
const { systemMailHtml, systemMailText } = require("../../src/services/mail-layout");

const NOW = new Date("2026-12-23T09:00:00Z");
const ORIGIN = "https://acme.app.test";
const ID = "91ccc9ef-0000-4000-8000-000000000001";
const mail = (alert, o = {}) => compose({
  alert: { title: "Said", body: "Nothing more.", category: "clients", linkUrl: "/x/1", about: {}, record: null, ...alert },
  lang: "en", tz: "Africa/Douala", origin: ORIGIN, company: "Acme Freight", now: NOW, ...o,
});
const everyWord = (spec) => `${JSON.stringify(spec)} ${systemMailText(spec)}`;

const REQUEST = {
  eventTypeKey: "quote_request.created", entityRef: `quote_request:${ID}`, linkUrl: `/sales/leads/l1?request=${ID}`,
  title: "New quote request from the website", body: "AC-SQ-2026-0014 · Baobab SARL",
  record: {
    type: "quote_request",
    row: {
      ref: "AC-SQ-2026-0014", client: "Baobab SARL", person: "Paul Atiock", phone: "+237 677 00 11 22", email: "paul@baobab.test",
      origin: "Shanghai", destination: "Douala", service_en: "Sea import", service_fr: "Import maritime", goods: "Solar panels", weight: "18400", channel: "WEBSITE", at: "2026-12-22T14:05:00Z",
    },
  },
};

describe("the mail that was sent back, now", () => {
  it("says who wants what, from where to where, whom to call, and opens the request", () => {
    const m = mail(REQUEST);
    expect(m.subject).toBe(`${m.heading} · AC-SQ-2026-0014 · Acme Freight`);
    expect(m.heading).toContain("Baobab SARL");
    expect(m.reference).toBe("AC-SQ-2026-0014");
    expect(m.hero).toMatchObject({ kind: "route", from: { place: "Shanghai" }, to: { place: "Douala" } });
    expect(m.facts.map((f) => f.label)).toEqual(expect.arrayContaining(["Goods", "Contact", "Phone", "Email"]));
    expect(m.action).toEqual({ href: `${ORIGIN}/sales/leads/l1?request=${ID}`, label: expect.any(String) });
    expect(m.secondary).toEqual([
      { href: "tel:+237677001122", label: "Call Paul" },
      { href: "mailto:paul@baobab.test", label: "Email Paul" },
    ]);
    expect(m.preheader).toMatch(/^Shanghai → Douala/);
    // The producer's old line is gone: the facts say it better.
    expect(everyWord(m)).not.toContain("New quote request from the website");
  });

  it("is wholly in French for somebody who reads French", () => {
    const m = mail(REQUEST, { lang: "fr" });
    const all = everyWord(m);
    expect(m.lang).toBe("fr");
    expect(all).toContain("Import maritime");
    expect(all).toContain("Appeler Paul");
    expect(all).not.toMatch(/\b(the|your|Open|Goods|Phone|Call)\b/);
    expect(systemMailHtml({ brand: { name: "Acme Freight" }, ...m })).toContain('<html lang="fr">');
  });
});

describe("every event we have words for", () => {
  // The least a mail can know: the event, and no record behind it.
  it.each(Object.keys(WORDS))("%s: a headline, a sentence, a button and a way out, in both languages", (key) => {
    for (const lang of ["en", "fr"]) {
      for (const variant of [null, ...Object.keys(WORDS[key].variants || {})]) {
        const m = mail({ eventTypeKey: key, entityRef: null, about: { variant } }, { lang });
        const at = `${key} ${variant} ${lang}`;
        expect([at, m.heading.length > 8, m.lead.length > 0]).toEqual([at, true, true]);
        expect([at, m.heading === "Said"]).toEqual([at, false]);
        expect(m.action.href).toBe(`${ORIGIN}/x/1`);
        expect(m.action.label).toBeTruthy();
        expect(m.footerLink.href).toBe(`${ORIGIN}${PREFERENCES_PATH}`);
        expect(m.subject.endsWith("· Acme Freight")).toBe(true);
        expect([at, /[{}]|undefined|null|[\u2013\u2014]|--/.test(m.heading + m.lead.join(" ") + m.action.label + m.footer)]).toEqual([at, false]);
      }
    }
  });
});

describe("a private event says what, and hides the details", () => {
  const SECRETS = {
    text: "SECRET-TEXT", note: "SECRET-NOTE", amount: 987654, currency: "XAF", client: "SECRET-CLIENT", file: "SECRET-FILE", document: "SECRET-DOC",
    by: { name: "SECRET-BY", phone: "+237699999999", email: "secret@acme.test" },
    items: ["SECRET-ITEM"], facts: [[["Secret", "Secret"], "SECRET-FACT"], [["Pay", "Salaire"], { money: 987654, currency: "XAF" }]],
  };
  const LEAK = /SECRET|987|secret@|\+237/;

  it.each(Object.keys(WORDS).filter((k) => WORDS[k].private))("%s keeps every detail out", (key) => {
    for (const lang of ["en", "fr"]) {
      const m = mail({ eventTypeKey: key, body: "SECRET-BODY 987 654 XAF", about: { ...SECRETS, person: "Ama Nkeng" } }, { lang });
      expect([key, lang, LEAK.exec(everyWord(m)) && LEAK.exec(everyWord(m))[0]]).toEqual([key, lang, null]);
    }
  });

  it.each([
    ["hr_sanction", { person: "Ama Nkeng", reason: "SECRET", kind: "SUSPENSION", type: "SUSPENSION" }],
    ["salary_advance_request", { person: "Ama Nkeng", amount: "987654", currency: "XAF", reason: "SECRET", instalments: 3 }],
    ["hr_query", { person: "Ama Nkeng", subject: "SECRET", details: "SECRET", due: "2026-12-26T08:00:00Z" }],
    ["payroll_run", { total: "987654", net: "987654", currency: "XAF", title: "12/2026" }],
  ])("a decision about %s keeps them out too, whatever the row holds", (type, row) => {
    for (const eventTypeKey of ["approval.pending", "approval.approved", "approval.rejected", "approval.overdue"]) {
      const m = mail({ eventTypeKey, category: "approvals", entityRef: `${type}:${ID}`, about: { ...SECRETS, holder: "SECRET-HOLDER" }, record: { type, row } });
      expect([eventTypeKey, LEAK.exec(everyWord(m))]).toEqual([eventTypeKey, null]);
      expect(m.action.href).toBe(`${ORIGIN}/x/1`);
    }
  });

  it("an event nobody wrote words for says only that there is something to read", () => {
    const m = mail({ eventTypeKey: "hr_sanction.brand_new", entityRef: `hr_sanction:${ID}`, title: "SECRET title", body: "SECRET body" });
    expect(m.heading).toBe("There is something for you to read");
    expect(everyWord(m)).not.toMatch(LEAK);
  });
});

describe("what somebody wrote is quoted, and the figure it pushes aside is kept", () => {
  it("shows the note large and the amount as the first row", () => {
    const m = mail({
      eventTypeKey: "approval.rejected", category: "approvals", entityRef: `cash_request:${ID}`,
      about: { actor: "Ama Mensah", note: "The quote is missing." },
      record: { type: "cash_request", row: { ref: "CR-9", amount: "250000", currency: "XAF" } },
    });
    expect(m.hero).toEqual({ kind: "quote", text: "The quote is missing.", by: "" });
    expect(JSON.stringify(m.facts[0])).toContain("250,000\u00a0XAF");
  });

  it("draws a meeting from the producer's own day, hours and place", () => {
    const m = mail({
      eventTypeKey: "candidate.interview_updated", category: "operations",
      about: { person: "Paul Atiock", variant: "moved", start: "2027-01-05T09:00:00Z", place: "Meeting room" },
    });
    expect(m.hero).toMatchObject({ kind: "when", day: "5", month: "JAN", note: "Meeting room" });
  });
});

describe("the button", () => {
  it("opens the bell, under a plain label, when the alert has no address of its own", () => {
    const m = mail({ eventTypeKey: "receipt.posted", linkUrl: null });
    expect(m.action.href).toBe(`${ORIGIN}/notifications`);
    expect(m.action.label).toMatch(/^Open/);
  });
  it("never leaves the app: an address that is not a path is ignored", () => {
    expect(mail({ linkUrl: "https://evil.test/x" }).action.href).toBe(`${ORIGIN}/notifications`);
  });
  it("is left out when nobody knows where the app is, rather than going nowhere", () => {
    const m = mail(REQUEST, { origin: null });
    expect(m.action).toBeNull();
    expect(m.footerLink).toBeNull();
  });
});

describe("the line at the bottom", () => {
  it("says why the mail came, and a security mail offers no way to turn it off", () => {
    expect(mail({}).footer).toBe("You get this because email is on for Client activity.");
    expect(mail({}, { why: "fallback" }).footer).toMatch(/could be reached/);
    const s = mail({ category: "security" }, { why: "security" });
    expect(s.footerLink).toBeNull();
  });
});

describe("choosing a sentence", () => {
  it("takes the first whose every name is known, in both languages at once", () => {
    const k = kit("fr", "UTC", NOW);
    // The French names fewer values than the English: both must hold, or the two
    // languages would tell different stories.
    const lines = [["{actor} moved it to {on}.", "Déplacé au {on}."], ["It moved.", "Déplacé."]];
    expect(choose(lines, { on: "5 janvier" }, k)).toBe("Déplacé.");
    expect(choose(lines, { on: "5 janvier", actor: "Ama" }, k)).toBe("Déplacé au 5 janvier.");
    expect(choose([["From {de actor}", "Invitation {de actor}"]], { actor: "Ama" }, k)).toBe("Invitation d'Ama");
    expect(choose([["From {de actor}", "Invitation {de actor}"]], { actor: "Paul" }, k)).toBe("Invitation de Paul");
  });
});

describe("a name or a note somebody typed is text, never markup", () => {
  it("is escaped in the html", () => {
    const m = mail({ eventTypeKey: "task.pinged", about: { actor: "<b>Ama</b>", title: "T", text: "<script>x</script>" } });
    const html = systemMailHtml({ brand: { name: "Acme" }, ...m });
    expect(html).not.toMatch(/<script>|<b>Ama/);
    expect(html).toContain("&lt;script&gt;");
  });
});
