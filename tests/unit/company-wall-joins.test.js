"use strict";
/**
 * The company wall (ACC-09): a business record never loses its line, or shows a
 * blank, because the person on it belongs to the other company.
 *
 * A join on `app_user` or `employee` finds no row for somebody the reader may
 * not see. On a record the reader may open, the name comes from `person_seen`
 * or `staff_seen` instead (migration 16500): the person, or their company.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "../..");
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(d, e.name);
  return e.isDirectory() ? walk(p) : e.name.endsWith(".js") ? [p] : [];
});
const FILES = walk(path.join(ROOT, "src")).map((f) => ({ name: path.relative(ROOT, f).replace(/\\/g, "/"), text: fs.readFileSync(f, "utf8") }));

/** Where a person who may not be seen has no row to be joined to, or the reader is the system. */
const PEOPLE_THEMSELVES = [
  /^src\/modules\/(hr|security|smartcomm)\//, /^src\/modules\/master\/employees\//, // the records themselves are behind the wall
  /^src\/modules\/platform\//, /^src\/services\/platform\//, /^src\/orchestration\//, // read as the system
  /^src\/shared\/(db|events|cache|crud)\//,
  /^src\/services\/documents\/record-number\.js$/, // the company of a record, not a name
];
/** An outer join on the table itself, which only ever meets somebody the reader may see. */
const ITS_OWN_PERSON = {
  "src/modules/mail/certified_copy/certified_copy.repo.js": "whoever issues the copy, reading their own name",
  "src/modules/mail/mail/mailbox.repo.js": "the post of a member already in the list",
  "src/modules/mail/signature/signature.repo.js": "the reader's own signature",
  "src/modules/mail/binding/notes.service.js": "whoever writes the note",
};
/** An inner join drops the line. Right for a list OF people; each is here on purpose. */
const LISTS_OF_PEOPLE = {
  "src/modules/dashboard/workspace/tasks.repo.js": "who follows a task",
  "src/modules/documents/template/template.service.js": "the address of a payslip's or contract's own person",
  "src/modules/help/help-video-views.repo.js": "who watched",
  "src/modules/mail/mail/mailbox.repo.js": "who works in a mailbox",
  "src/modules/mail/signature/signature.repo.js": "whose signatures to draw again",
  "src/modules/mail/triage/silence.service.js": "who is reminded, found by a job",
  "src/modules/master/client_application/client_application.repo.js": "read past the wall, answers an id",
  "src/modules/master/client_master/account_manager.service.js": "who is told, and the people to choose from",
  "src/modules/portal/portal_auditor_chat.repo.js": "conversations of one member of staff",
  "src/modules/portal/portal_chat.repo.js": "read past the wall, answers ids",
  "src/modules/procurement/purchase_request/purchase_request.repo.js": "read past the wall, answers a company",
  "src/modules/vault/my_signature/my_signature.repo.js": "who holds a seal",
  "src/modules/vault/reference/reference.asks.repo.js": "who was asked to read",
  "src/modules/vault/signature_request/signature_request.candidates.js": "a contract's own person",
  "src/modules/workflow/workflow.repo.js": "read past the wall, answers codes",
  "src/modules/commercial/quotation/quotation.document.js": "the signer of the paper",
  "src/services/tenant/company-wall.service.js": "which companies the people of a group work for, asked by a CEO",
  "src/services/workflow/executor.js": "read past the wall, finds a line manager",
  "src/shared/notifications/paper-people.js": "read past the wall, answers ids: who is told of a paper's answer",
};

const joins = (text, kind) => {
  const re = new RegExp(`${kind === "LEFT" ? "LEFT\\s+(?:OUTER\\s+)?" : "(?<!LEFT\\s+)(?<!LEFT\\s+OUTER\\s+)"}JOIN\\s+(?:live\\.|\\$\\{[^}]+\\}\\.?)?(app_user|employee|person_seen|staff_seen)\\s+(?:AS\\s+)?([a-z_][a-z0-9_]*)`, "g");
  return [...text.matchAll(re)].map((m) => ({ table: m[1], alias: m[2], at: m.index, line: text.slice(0, m.index).split("\n").length }));
};
const isTable = (j) => j.table === "app_user" || j.table === "employee";
const covered = FILES.filter((f) => !PEOPLE_THEMSELVES.some((re) => re.test(f.name)));

describe("the names on business records", () => {
  it("come from the views, in every outer join", () => {
    const wrong = covered.filter((f) => !ITS_OWN_PERSON[f.name]).flatMap((f) => joins(f.text, "LEFT").filter(isTable).map((j) => `${f.name}:${j.line} joins ${j.table}: use ${j.table === "app_user" ? "person_seen" : "staff_seen"}`));
    expect(wrong).toEqual([]);
    expect(covered.flatMap((f) => joins(f.text, "LEFT")).length).toBeGreaterThan(180);
  });

  it("come from the views when they are looked up in a column", () => {
    const wrong = covered.filter((f) => !ITS_OWN_PERSON[f.name]).flatMap((f) => [...f.text.matchAll(/\(SELECT\s+(?:[a-z]+\.)?full_name\s+FROM\s+(?:live\.|\$\{[^}]+\})?(app_user|employee)\b/g)]
      .map((m) => `${f.name}:${f.text.slice(0, m.index).split("\n").length}`))
      // Its own reader's name, kept when they remove a text; read back through the view.
      .filter((w) => !w.startsWith("src/modules/vault/reference/reference.repo.js"));
    expect(wrong).toEqual([]);
  });

  it("are not dropped by an inner join, unless the list is one of people", () => {
    const seen = new Set(covered.filter((f) => joins(f.text, "INNER").some(isTable)).map((f) => f.name));
    expect([...seen].sort()).toEqual(Object.keys(LISTS_OF_PEOPLE).sort());
  });

  it("ask the views only for what they have", () => {
    const sql = fs.readFileSync(path.join(ROOT, "migrations/tenant/16500_company_wall.sql"), "utf8");
    const columns = (view) => {
      const body = sql.split(`VIEW %1$I.${view} AS`)[1].split(/\n {4}FROM /)[0];
      return new Set([...body.matchAll(/(?:\bAS\s+|\b[ue]\.)([a-z_]+)\s*(?:,|$)/gm)].map((m) => m[1]));
    };
    const has = { person_seen: columns("person_seen"), staff_seen: columns("staff_seen") };
    expect([...has.person_seen]).toEqual(expect.arrayContaining(["user_id", "full_name", "email", "avatar_ref", "behind_wall"]));
    expect([...has.staff_seen]).toEqual(expect.arrayContaining(["employee_id", "entity_id", "full_name", "job_title", "behind_wall"]));

    const wrong = [];
    for (const f of FILES) {
      for (const j of [...joins(f.text, "LEFT"), ...joins(f.text, "INNER")].filter((x) => !isTable(x))) {
        // The statement around it: up to the blank lines, or the next string of its own.
        const from = Math.max(f.text.lastIndexOf("\n\n", j.at), f.text.lastIndexOf(".query(", j.at), 0);
        const end = [f.text.indexOf("\n\n", j.at), f.text.indexOf(".query(", j.at)].filter((n) => n > 0);
        const chunk = f.text.slice(from, end.length ? Math.min(...end) : undefined);
        // The same letter used for another table beside it: whose column it is cannot be told here.
        if ([...chunk.matchAll(new RegExp(`(?:JOIN|FROM)\\s+\\S+\\s+(?:AS\\s+)?${j.alias}\\b`, "g"))].length > 1) continue;
        for (const m of chunk.matchAll(new RegExp(`(?<![\\w.])${j.alias}\\.([a-z_]+)\\b(?!\\()`, "g"))) {
          if (!has[j.table].has(m[1])) wrong.push(`${f.name}:${j.line} ${j.alias}.${m[1]} is not in ${j.table}`);
        }
      }
    }
    expect([...new Set(wrong)]).toEqual([]);
  });
});
