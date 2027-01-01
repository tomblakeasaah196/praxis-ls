"use strict";

/**
 * An alert is stored in both languages when it is written (WSP-03, migration
 * 15795): the bell, the Notifications list, Today, the pop-up and the phone show
 * the reader's own. What is pinned here:
 *   - every event with words says its title and line in French, with no gap in it
 *   - the English column stays exactly what the producer wrote
 *   - what a person wrote is never translated
 *   - no French is a reason to keep the English, never to lose the alert
 */

const fs = require("fs");
const path = require("path");

const mockPush = jest.fn(async () => ({ sent: 1, failed: 0, total: 1 }));
jest.mock("../../src/modules/notification/notification.repo");
jest.mock("../../src/shared/push/push.service", () => ({ sendToUser: (...a) => mockPush(...a), getPublicKey: jest.fn() }));
jest.mock("../../src/services/email.service", () => ({ send: jest.fn(async () => ({})) }));
jest.mock("../../src/jobs/queue-producer", () => ({ enqueue: jest.fn(async () => { throw new Error("no queue in this test"); }) }));

const repo = require("../../src/modules/notification/notification.repo");
const svc = require("../../src/modules/notification/notification.service");
const { WORDS } = require("../../src/shared/notifications/mail/words");
const { bell } = require("../../src/shared/notifications/mail/compose");
const { CRITICAL_FR, criticalFrench } = require("../../src/shared/notifications/critical-words");
const { describe: describeChange, describeFr } = require("../../src/modules/master/_shared/change-request.service");
const leave = require("../../src/modules/hr/leave_allowance/leave-request-notify");
const rules = require("../../src/modules/master/financial_dictionary/financial_dictionary.rules");

const ID = "91ccc9ef-0000-4000-8000-000000000001";
const INVOICE = { ref: "INV-7", client: "Baobab SARL", total: "1450000", currency: "XAF", due: "2027-01-05" };
const db = ({ broken = false } = {}) => ({
  query: jest.fn(async (sql) => {
    if (/FROM invoice t/.test(sql)) {
      if (broken) throw new Error("the record cannot be read");
      return { rows: [INVOICE] };
    }
    return { rows: [] };
  }),
});

beforeEach(() => {
  jest.clearAllMocks();
  svc.recentDedupe.clear();
  repo.insertForUser.mockResolvedValue({ notification_id: "n-1" });
  repo.insertForUsers.mockResolvedValue([{ user_id: "u-en" }, { user_id: "u-fr" }]);
  repo.isChannelEnabled.mockResolvedValue(true);
  repo.preferencesFor.mockResolvedValue(new Map());
  repo.activeEmailsFor.mockResolvedValue(new Map());
  repo.unreadCount.mockResolvedValue(1);
  repo.unreadCountsFor.mockResolvedValue(new Map());
  repo.namesOf.mockResolvedValue([]);
  repo.frenchReaders.mockResolvedValue(new Set(["u-fr"]));
});

describe("the bell's words", () => {
  const events = Object.keys(WORDS);
  it.each(events)("%s has a French title and no unfilled gap", (eventTypeKey) => {
    const said = bell({ alert: { eventTypeKey, title: "English title", body: "English line", about: {} }, lang: "fr" });
    expect(said.title).toBeTruthy();
    expect(said.title).not.toBe("English title");
    expect(`${said.title} ${said.body || ""}`).not.toMatch(/[{}]|undefined|null|English|[\u2013\u2014]/);
  });

  it("a call summary that sent itself asks nobody to send it; one that waits does", () => {
    const at = "2026-12-24T09:15:00Z";
    const said = (variant) => bell({ alert: { eventTypeKey: "comms.call_summary_ready", title: "x", about: { person: "Nadège Fotso", at, ...(variant ? { variant } : {}) } }, lang: "fr" });
    expect(said("sent").title).toBe("Le résumé de votre appel avec Nadège Fotso est envoyé");
    expect(said("sent").body).toMatch(/Le résumé est dans la conversation\./);
    expect(said("sent").body).not.toMatch(/envoyez/);
    expect(said().title).toBe("Le résumé de votre appel avec Nadège Fotso est prêt");
    expect(said().body).toMatch(/Vérifiez le résumé, puis envoyez-le\./);
  });

  it("names the record the headline leaves out, once", () => {
    const said = bell({ alert: { eventTypeKey: "invoice.posted", title: "Overdue", body: "INV-7", entityRef: `invoice:${ID}`, record: { type: "invoice", row: INVOICE }, about: {} }, lang: "fr" });
    const all = `${said.title} ${said.body}`;
    expect(all.split("INV-7")).toHaveLength(2);
  });

  it("says an amount only when the English line shows it", () => {
    const alert = { eventTypeKey: "invoice.posted", entityRef: `invoice:${ID}`, record: { type: "invoice", row: INVOICE }, about: { amount: 1450000, currency: "XAF" } };
    const without = bell({ alert: { ...alert, title: "Overdue", body: "INV-7" }, lang: "fr" });
    const withIt = bell({ alert: { ...alert, title: "Overdue", body: "INV-7, 1,450,000 XAF" }, lang: "fr" });
    const digits = (s) => `${s.title} ${s.body}`.replace(/\D/g, "");
    expect(digits(without)).not.toContain("1450000");
    expect(digits(withIt)).toContain("1450000");
  });

  it("says when and where a meeting is", () => {
    const said = bell({
      alert: { eventTypeKey: "calendar_event.participant_invited", title: "You're invited", body: "x", about: { start: "2026-12-01T13:00:00Z", end: "2026-12-01T14:00:00Z", place: "Salle de réunion" } },
      lang: "fr", tz: "Africa/Douala",
    });
    expect(said.body).toMatch(/Mardi 1er décembre(?: 2026)?, de 14.h.00 à 15.h.00, Salle de réunion\./);
  });

  it("is nothing for an event nobody wrote words for", () => {
    expect(bell({ alert: { eventTypeKey: "no.such.event", title: "T", body: "B" }, lang: "fr" })).toBeNull();
  });
});

describe("a private alert, read inside the app", () => {
  const payroll = { eventTypeKey: "approval.pending", entityRef: `payroll_run:${ID}`, about: { amount: 5164033, currency: "XAF", person: "Awa Ndiaye" } };

  it("shows what its English line shows: hiding the details is for a mailbox", () => {
    const said = bell({ alert: { ...payroll, title: "Approval needed", body: "Payroll run 2026-10 for Awa Ndiaye: 5,164,033 XAF." }, lang: "fr" });
    expect(`${said.title} ${said.body}`.replace(/\D/g, "")).toContain("5164033");
    expect(`${said.title} ${said.body}`).toContain("Awa Ndiaye");
  });

  it("says a leave as its English does", () => {
    expect(leave.describeFr({ days: 5, typeName: "Annual leave", startsOn: "2026-10-12", endsOn: "2026-10-16" }))
      .toBe("Congé annuel, 5 jours, du 12/10/2026 au 16/10/2026.");
    expect(leave.describeFr({ days: null, startsOn: "2027-01-12", endsOn: "2027-01-12", mission: true })).toBe("Mission, le 12/01/2027.");
    expect(leave.describeFr({ days: 1.5, typeName: "Congé récupération", startsOn: "2027-01-12", endsOn: "2027-01-13" }))
      .toBe("Congé récupération, 1,5 jour, du 12/01/2027 au 13/01/2027.");
    expect(leave.describeCancelledFr({ typeName: "Annual leave", startsOn: "2026-12-07", endsOn: "2026-12-08", returned: 2, balance: 6, note: "Reporté" }))
      .toBe("Congé annuel, du 07/12/2026 au 08/12/2026. Jours rendus\u00a0: 2 jours, solde\u00a0: 6 jours. Note\u00a0: Reporté");
  });
});

describe("what is stored", () => {
  it("keeps the producer's English and adds the French beside it, for one person", async () => {
    await svc.notify(db(), { userId: "u-fr", eventTypeKey: "invoice.posted", title: "An invoice is overdue", body: "INV-7", entityRef: `invoice:${ID}` });
    const row = repo.insertForUser.mock.calls[0][1];
    expect(row).toMatchObject({ title: "An invoice is overdue", body: "INV-7" });
    expect(row.titleFr).toBeTruthy();
    expect(row.titleFr).not.toBe(row.title);
  });

  it("does the same for many, reading the record once", async () => {
    const client = db();
    await svc.notifyMany(client, ["u-en", "u-fr"], { eventTypeKey: "invoice.posted", title: "An invoice is overdue", body: "INV-7", entityRef: `invoice:${ID}` });
    expect(repo.insertForUsers.mock.calls[0][2]).toMatchObject({ title: "An invoice is overdue", titleFr: expect.any(String) });
    expect(client.query.mock.calls.filter(([sql]) => /FROM invoice t/.test(sql))).toHaveLength(1);
  });

  it("takes the producer's own French for words only it knows", async () => {
    const fr = { title: "Awa Ndiaye", body: "Bonjour" };
    await svc.notify(db(), { userId: "u-fr", eventTypeKey: "comms.message_posted", title: "Awa Ndiaye", body: "Bonjour", fr });
    expect(repo.insertForUser.mock.calls[0][1]).toMatchObject({ titleFr: "Awa Ndiaye", bodyFr: "Bonjour" });
  });

  it("leaves the French empty when there is none, and still sends the alert", async () => {
    await svc.notify(db(), { userId: "u-fr", eventTypeKey: "no.such.event", title: "T", body: "B" });
    expect(repo.insertForUser.mock.calls[0][1]).toMatchObject({ title: "T", titleFr: null, bodyFr: null });
  });

  it("still sends the alert when its record cannot be read", async () => {
    await svc.notify(db({ broken: true }), { userId: "u-fr", eventTypeKey: "invoice.posted", title: "An invoice is overdue", body: "INV-7", entityRef: `invoice:${ID}` });
    expect(repo.insertForUser).toHaveBeenCalledTimes(1);
  });
});

describe("the phone", () => {
  it("rings each person in the language saved on their account", async () => {
    await svc.notifyMany(db(), ["u-en", "u-fr"], { eventTypeKey: "invoice.posted", title: "An invoice is overdue", body: "INV-7", entityRef: `invoice:${ID}` });
    const rang = Object.fromEntries(mockPush.mock.calls.map(([, sent]) => [sent.user_id, sent.title]));
    expect(rang["u-en"]).toBe("An invoice is overdue");
    expect(rang["u-fr"]).toBe(repo.insertForUsers.mock.calls[0][2].titleFr);
  });
});

describe("a security-critical change, told to the watchers", () => {
  /** Every key a migration marks critical and none retires, read from the SQL itself. */
  function criticalKeys() {
    const found = new Set();
    const retired = new Set();
    for (const dir of ["migrations/tenant", "migrations/seeds"]) {
      const at = path.join(__dirname, "../..", dir);
      for (const f of fs.readdirSync(at).filter((x) => x.endsWith(".sql"))) {
        const sql = fs.readFileSync(path.join(at, f), "utf8").replace(/--.*$/gm, "");
        for (const m of sql.matchAll(/DELETE FROM event_type WHERE key = '([^']+)'/g)) retired.add(m[1]);
        for (const m of sql.matchAll(/INSERT INTO event_type\s*\(([^)]*)\)\s*VALUES((?:'(?:[^']|'')*'|[^;'])*)/g)) {
          const flag = m[1].split(",").map((c) => c.trim()).indexOf("is_security_critical");
          if (flag < 0) continue;
          for (const row of m[2].matchAll(/\(\s*((?:'(?:[^']|'')*'|[^()'])+)\)/g)) {
            const cells = row[1].match(/'(?:[^']|'')*'|[^,'\s][^,']*/g).map((c) => c.trim());
            if (cells[flag] === "true") found.add(cells[0].replace(/'/g, ""));
          }
        }
      }
    }
    return [...found].filter((k) => !retired.has(k)).sort();
  }

  it("has French words for every one of them, and for nothing else", () => {
    const keys = criticalKeys();
    expect(keys.length).toBeGreaterThan(5);
    expect(Object.keys(CRITICAL_FR).sort()).toEqual(keys);
  });

  it("says what, who and which", () => {
    const title_fr = "Changement de sécurité important\u00a0: rôle modifié";
    expect(criticalFrench("role.changed", { name: "Caissier", by: "Awa Ndiaye" })).toEqual({ title_fr, body_fr: "Caissier, par Awa Ndiaye" });
    expect(criticalFrench("role.changed", { by: "Awa Ndiaye" })).toEqual({ title_fr, body_fr: "Par Awa Ndiaye" });
    expect(criticalFrench("no.such.event")).toEqual({ title_fr: null, body_fr: null });
  });
});

describe("an approval's own line", () => {
  const cases = [
    ["STATUS", { registration_status: "ACTIVE" }, { registration_status: "DRAFT" }, "Statut\u00a0: Actif (avant\u00a0: Brouillon)"],
    ["LEGAL_NAME", { legal_name: "Baobab SA" }, { legal_name: "Baobab SARL" }, "Raison sociale\u00a0: Baobab SA (avant\u00a0: Baobab SARL)"],
    ["CREDIT_LIMIT", { credit_limit: 75000000 }, { credit_limit: null }, "Plafond de crédit\u00a0: 75\u00a0000\u00a0000\u00a0XAF (avant\u00a0: aucun)"],
    ["BANK_CREATE", { bank_name: "Afriland", account_number: "10005000123456" }, {}, null],
    ["TAX_REGISTRATION", { kind: "niu", number: "M01" }, {}, "NIU\u00a0: M01 (avant\u00a0: aucun)"],
    ["MERGE", {}, {}, "Fusion d'un doublon dans cette fiche"],
    ["BLOCK", { reason: "impayés" }, {}, "Blocage\u00a0: impayés"],
    ["UNBLOCK", {}, {}, "Déblocage"],
    ["VERIFY", {}, {}, "Vérification"],
    ["TREASURY_IDENTITY", { bank_name: "BICEC" }, { bank_name: "UBA" }, "Nom de la banque\u00a0: BICEC (avant\u00a0: UBA)"],
    ["SET_PRIMARY", {}, { primary_label: "UBA" }, "Compte principal\u00a0: ce compte remplace UBA"],
    ["DEACTIVATE", {}, {}, "Désactivation"],
  ];
  it.each(cases)("%s reads in French", (type, payload, was, expected) => {
    const said = describeFr(type, payload, was);
    if (expected) expect(said).toBe(expected);
    expect(said).not.toBe(describeChange(type, payload, was));
    expect(said).not.toMatch(/\b(to|from|None|ending|undefined)\b/);
  });

  it("never shows a whole account number", () => {
    expect(describeFr("BANK_CREATE", { bank_name: "Afriland", account_number: "10005000123456" }, {})).not.toContain("10005000123456");
  });
});

describe("a missing supporting document", () => {
  it("says which line, why and where, in French", () => {
    const said = rules.proofMessageFr(
      { code: "#D263", label_fr: "Frais portuaires", label_en: "Port charges", receipt_requirement: "ALWAYS_REQUIRED", proof_source: "PORT_TERMINAL" },
      { amount: 85000 },
    );
    expect(said).toBe("Frais portuaires (85\u00a0000\u00a0XAF) exige toujours un reçu, et aucun n'est encore joint. Source attendue\u00a0: terminal portuaire.");
  });

  it("does not say the dictionary asks for it when only the line does", () => {
    const item = { code: "#D901", label_fr: "Manutention", label_en: "Handling", receipt_requirement: "NOT_REQUIRED", requires_justification: false };
    expect(rules.proofMessageFr(item, { amount: 85000 })).toBe("Manutention (85\u00a0000\u00a0XAF) demande un reçu, et aucun n'est encore joint.");
    expect(rules.proofMessage(item, { amount: 85000 })).toBe("Handling (85,000\u00a0XAF) needs a receipt, and none is attached yet.");
  });
});

describe("a task's bell, one person's or a team's", () => {
  const notifications = require("../../src/modules/notification/notification.service");
  const { ringBell } = require("../../src/modules/dashboard/workspace/task-notice.service");
  const task = { title: "Clear the container", priority: "NORMAL", entity_type: null };
  const due = { day: "28/12/2026", time: "18:00" };
  afterEach(() => jest.restoreAllMocks());

  test.each([
    ["ASSIGNED", { from: "Awa", due }, "Awa gave you a task", "Awa vous a confié une tâche"],
    ["OFFERED", { due }, "A task is waiting for your team", "Une tâche attend votre équipe"],
    ["REMINDER", { due }, "Nobody has taken this task yet", "Personne n'a encore pris cette tâche"],
    ["WAITING", { company: "Probe SA", due }, "Probe SA is still waiting for an answer", "Probe SA attend toujours une réponse"],
  ])("%s keeps its English in the English column and its French beside it", async (kind, facts, title, french) => {
    const notify = jest.spyOn(notifications, "notify").mockResolvedValue(null);
    await ringBell({}, { kind, facts, task_id: "t-1", to_user_id: "u-1", task_notice_id: "n-1" }, task);
    const said = notify.mock.calls[0][1];
    expect(said.title).toBe(title);
    expect(said.fr.title).toBe(french);
    expect(said.body).toMatch(/^Clear the container\n.*28\/12\/2026 at 18:00/);
    expect(said.fr.body).toMatch(/^Clear the container\n.*28\/12\/2026 à 18:00/);
  });
});
