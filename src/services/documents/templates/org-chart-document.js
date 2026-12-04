/**
 * The Organisation chart as a PDF (People & HR › Organisation, Download PDF).
 *
 * `data` is `employees.orgchart.assemble()`'s output plus `generated_on`: the
 * same departments and people the screen draws, so the sheet cannot show a
 * person the chart does not. Two views of one company, as on the screen:
 *
 *   Departments       the scope tree, each box with its head, its people and
 *                     the departments beneath it
 *   Reporting Lines   who reports to whom, everyone, as an indented tree
 *
 * An outline rather than a drawn box chart on purpose: a company of three
 * hundred people is legible as an outline on A4 and is a smear as boxes.
 *
 * Branded through the renderer (letterhead, logo, accent from `cfg`); nothing
 * here names a colour. Dates print dd/mm/yyyy through `k.dateFmt`.
 */
"use strict";

const k = require("./kit");

const STYLE = (cfg) => `<style>
  .oc-tree, .oc-tree ul { list-style: none; margin: 0; padding: 0; }
  .oc-tree ul { margin-left: 9px; padding-left: 14px; border-left: 1px solid ${cfg.line || "#E4ECF6"}; }
  .oc-tree li { margin: 6px 0 0; }
  .oc-dept { border: 1px solid ${cfg.line || "#E4ECF6"}; border-radius: 6px; padding: 6px 9px; break-inside: avoid; }
  .oc-dept .nm { font-weight: 700; }
  .oc-dept .oc-meta { font-size: 10.5px; margin-top: 1px; }
  .oc-people { display: grid; grid-template-columns: repeat(2, 1fr); gap: 1px 14px; margin-top: 5px; font-size: 10.5px; }
  .oc-person .pn { font-weight: 600; }
  .oc-line { font-size: 11px; }
  .oc-line .pn { font-weight: 600; }
  .oc-empty { font-size: 10.5px; }
</style>`;

const L = {
  title: { fr: "Organigramme", en: "Organisation Chart" },
  date: { fr: "Date", en: "Date" },
  people: { fr: "Effectif", en: "People" },
  departments: { fr: "Départements", en: "Departments" },
  reporting: { fr: "Liens hiérarchiques", en: "Reporting Lines" },
  noDepartment: { fr: "Sans département", en: "No Department" },
  head: { fr: "Responsable", en: "Head" },
  noHead: { fr: "Aucun responsable", en: "No head" },
  person: { fr: "personne", en: "person" },
  persons: { fr: "personnes", en: "people" },
  nobody: { fr: "Personne dans ce département", en: "Nobody in this department" },
  noDepartments: { fr: "Aucun département enregistré", en: "No departments recorded" },
  noPeople: { fr: "Aucun employé enregistré", en: "No employees recorded" },
};

const by = (key) => (a, b) => String(a[key] || "").localeCompare(String(b[key] || ""));

/** Children lists keyed by parent id, every id visited once (a cycle cannot loop the render). */
function forest(rows, idKey, parentKey, sortKey) {
  const kids = new Map();
  const ids = new Set(rows.map((r) => r[idKey]));
  const roots = [];
  for (const r of rows) {
    const p = r[parentKey];
    if (p && ids.has(p) && p !== r[idKey]) kids.set(p, [...(kids.get(p) || []), r]);
    else roots.push(r);
  }
  const sorter = by(sortKey);
  roots.sort(sorter);
  for (const list of kids.values()) list.sort(sorter);
  return { roots, kids };
}

function personLine(p) {
  return `<span class="pn">${k.esc(p.full_name)}</span>${p.job_title ? `<span class="muted">, ${k.esc(p.job_title)}</span>` : ""}`;
}

function build(data, cfg, entity) {
  const d = data || {};
  const lang = cfg.language;
  const departments = d.departments || [];
  const people = d.people || [];
  const byPerson = new Map(people.map((p) => [p.employee_id, p]));
  const deptName = new Map(departments.map((x) => [x.scope_id, x.name]));

  const membersOf = new Map();
  for (const p of people) if (p.scope_id) membersOf.set(p.scope_id, [...(membersOf.get(p.scope_id) || []), p]);

  /* ── Departments ── */
  const dTree = forest(departments, "scope_id", "parent_scope_id", "name");
  const seenDept = new Set();
  const deptNode = (x) => {
    if (seenDept.has(x.scope_id)) return "";
    seenDept.add(x.scope_id);
    const head = x.head_employee_id ? byPerson.get(x.head_employee_id) : null;
    const members = [...(membersOf.get(x.scope_id) || [])].sort(by("full_name"));
    // The head first, then everyone else by name.
    if (head) members.sort((a, b) => (a.employee_id === head.employee_id ? -1 : b.employee_id === head.employee_id ? 1 : 0));
    const n = members.length;
    const meta = [
      head ? `${k.t(L.head, lang)}${lang === "fr" ? " : " : ": "}${k.esc(head.full_name)}` : k.t(L.noHead, lang),
      `${n} ${k.t(n === 1 ? L.person : L.persons, lang)}`,
    ].join(" · ");
    const list = n
      ? `<div class="oc-people">${members.map((p) => `<div class="oc-person">${personLine(p)}</div>`).join("")}</div>`
      : `<div class="oc-empty muted">${k.t(L.nobody, lang)}</div>`;
    const below = (dTree.kids.get(x.scope_id) || []).map(deptNode).join("");
    return `<li><div class="oc-dept"><div><span class="nm">${k.esc(x.name)}</span> <span class="muted">${k.esc(x.code || "")}</span></div>`
      + `<div class="oc-meta muted">${meta}</div>${list}</div>${below ? `<ul>${below}</ul>` : ""}</li>`;
  };
  const deptHtml = departments.length
    ? `<ul class="oc-tree">${dTree.roots.map(deptNode).join("")}</ul>`
    : `<div class="oc-empty muted">${k.t(L.noDepartments, lang)}</div>`;

  const homeless = people.filter((p) => !p.scope_id).sort(by("full_name"));
  const homelessHtml = homeless.length
    ? k.section(L.noDepartment, `<div class="oc-people">${homeless.map((p) => `<div class="oc-person">${personLine(p)}</div>`).join("")}</div>`, cfg)
    : "";

  /* ── Reporting lines ── */
  const pTree = forest(people, "employee_id", "reports_to", "full_name");
  const seenPerson = new Set();
  const personNode = (p) => {
    if (seenPerson.has(p.employee_id)) return "";
    seenPerson.add(p.employee_id);
    const dept = p.scope_id ? deptName.get(p.scope_id) : null;
    const below = (pTree.kids.get(p.employee_id) || []).map(personNode).join("");
    return `<li><div class="oc-line">${personLine(p)}${dept ? ` <span class="muted">· ${k.esc(dept)}</span>` : ""}</div>${below ? `<ul>${below}</ul>` : ""}</li>`;
  };
  const lineHtml = people.length
    ? `<ul class="oc-tree">${pTree.roots.map(personNode).join("")}</ul>`
    : `<div class="oc-empty muted">${k.t(L.noPeople, lang)}</div>`;

  const body = [
    STYLE(cfg),
    k.standardHead(entity, cfg, {
      title: L.title,
      meta: [
        [L.date, k.dateFmt(d.generated_on || new Date())],
        [L.people, String(people.length)],
        [L.departments, String(departments.length)],
      ],
    }),
    k.section(L.departments, deptHtml, cfg),
    homelessHtml,
    k.section(L.reporting, lineHtml, cfg),
    k.standardFoot(entity, cfg, null),
  ].join("");
  return k.shell(k.t(L.title, lang), body, cfg);
}

/** What the Document Studio previews: a small company, with one person who has no department. */
const sampleData = {
  generated_on: "2026-12-04",
  departments: [
    { scope_id: "d-hq", code: "HQ", name: "Head Office", parent_scope_id: null, head_employee_id: "p-1", headcount: 1 },
    { scope_id: "d-ops", code: "OPS", name: "Operations", parent_scope_id: "d-hq", head_employee_id: "p-2", headcount: 2 },
    { scope_id: "d-fin", code: "FIN", name: "Finance", parent_scope_id: "d-hq", head_employee_id: null, headcount: 1 },
  ],
  people: [
    { employee_id: "p-1", full_name: "Amina Ndongo", job_title: "Managing Director", scope_id: "d-hq", reports_to: null },
    { employee_id: "p-2", full_name: "Paul Ebogo", job_title: "Operations Manager", scope_id: "d-ops", reports_to: "p-1" },
    { employee_id: "p-3", full_name: "Brice Tchana", job_title: "Driver", scope_id: "d-ops", reports_to: "p-2" },
    { employee_id: "p-4", full_name: "Claire Mbarga", job_title: "Accountant", scope_id: "d-fin", reports_to: "p-1" },
    { employee_id: "p-5", full_name: "Joseph Nkou", job_title: "Security Guard", scope_id: null, reports_to: "p-2" },
  ],
};

module.exports = { build, sampleData };
