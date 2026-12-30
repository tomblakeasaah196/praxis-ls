/**
 * The Organisation chart as a PDF (People & HR › Organisation, Download PDF), on
 * the approved design (sheet.js).
 *
 * `data` is `employees.orgchart.assemble()`'s output plus `generated_on`: the
 * same departments and people the screen draws, so the sheet cannot show a
 * person the chart does not. Two views of one company, as on the screen:
 *
 *   Departments       the scope tree: each department with its head, its people
 *                     and the departments beneath it
 *   Reporting Lines   who reports to whom, everyone, as an indented tree
 *
 * An outline rather than a drawn box chart on purpose: a company of three
 * hundred people is legible as an outline on A4 and is a smear as boxes. It
 * runs on under the same headings when it has to, the department repeated.
 *
 * Branded through the renderer (letterhead, logo, accent from `cfg`); nothing
 * here names a colour. Dates print dd/mm/yyyy through `k.dateFmt`.
 */
"use strict";

const k = require("./kit");
const s = require("./sheet");
const p = require("./priced-document");

const { L, has } = s;

const TITLE = L("Organigramme", "Organisation Chart");
const HEAD = L("Responsable :", "Head:");
const NO_HEAD = L("Aucun responsable", "No head");
const PERSON = L("personne", "person");
const PEOPLE = L("personnes", "people");

const by = (key) => (a, b) => String(a[key] || "").localeCompare(String(b[key] || ""));

/** Children lists keyed by parent id, everybody by name. */
function forest(rows, idKey, parentKey, sortKey) {
  const kids = new Map();
  const ids = new Set(rows.map((r) => r[idKey]));
  const roots = [];
  for (const r of rows) {
    const parent = r[parentKey];
    if (parent && ids.has(parent) && parent !== r[idKey]) kids.set(parent, [...(kids.get(parent) || []), r]);
    else roots.push(r);
  }
  const sorter = by(sortKey);
  roots.sort(sorter);
  for (const list of kids.values()) list.sort(sorter);
  return { roots, kids, rows: [...rows].sort(sorter) };
}

/**
 * The tree top down, each row with how far down it stands: `visit(row, depth)`
 * gives its lines. Every row comes once and none is lost: two people recorded as
 * reporting to each other stand under no root, so the first of them opens one.
 */
function walk({ roots, kids, rows }, idKey, visit) {
  const seen = new Set();
  const down = (row, depth) => {
    if (seen.has(row[idKey])) return [];
    seen.add(row[idKey]);
    return [...visit(row, depth), ...(kids.get(row[idKey]) || []).flatMap((kid) => down(kid, depth + 1))];
  };
  return [...roots, ...rows].flatMap((row) => down(row, 0));
}

/** The other company's CEO: first on the paper, beside the departments and not counted. */
const nextDoor = (ceos) => ceos.map((x) => ({ name: x.full_name, job: [x.job_title, x.company].filter(has).join(", ") }));

/** The departments, each over its own people: the head first, then everybody else by name. */
function departmentRows(departments, people, ceos, cfg) {
  const byPerson = new Map([...people, ...ceos].map((x) => [x.employee_id, x]));
  const count = (n) => `${n} ${p.pick(n === 1 ? PERSON : PEOPLE, cfg)}`;
  const person = (x, depth) => ({ name: x.full_name, job: x.job_title, indent: depth });
  const rows = walk(forest(departments, "scope_id", "parent_scope_id", "name"), "scope_id", (dept, depth) => {
    const head = dept.head_employee_id ? byPerson.get(dept.head_employee_id) : null;
    const first = (x) => (head && x.employee_id === head.employee_id ? 0 : 1);
    const members = people.filter((x) => x.scope_id === dept.scope_id).sort((a, b) => first(a) - first(b) || by("full_name")(a, b));
    const lead = head ? `${p.pick(HEAD, cfg)} ${head.full_name}` : p.pick(NO_HEAD, cfg);
    return [
      { kind: "group", name: dept.name, tag: [dept.code, lead, count(members.length)].filter(has).join(" · "), indent: depth },
      ...(members.length ? members.map((x) => person(x, depth + 1))
        : [{ name: p.pick(L("Personne dans ce département", "Nobody in this department"), cfg), muted: true, indent: depth + 1 }]),
    ];
  });
  const homeless = people.filter((x) => !x.scope_id).sort(by("full_name"));
  const all = [...nextDoor(ceos), ...rows];
  return homeless.length
    ? [...all, { kind: "group", name: p.pick(L("Sans département", "No Department"), cfg), tag: count(homeless.length) }, ...homeless.map((x) => person(x, 1))]
    : all;
}

/** Everybody under the person they report to, with where they work. */
function reportingRows(departments, people, ceos) {
  const beside = new Map(ceos.map((x, i) => [x.employee_id, nextDoor(ceos)[i]]));
  const named = new Map(departments.map((x) => [x.scope_id, x.name]));
  const tree = forest([...ceos, ...people], "employee_id", "reports_to", "full_name");
  tree.roots.sort((a, b) => beside.has(b.employee_id) - beside.has(a.employee_id));
  return walk(tree, "employee_id",
    (x, depth) => [beside.get(x.employee_id) || { name: x.full_name, job: x.job_title, dept: named.get(x.scope_id), indent: depth }]);
}

const build = p.paper(TITLE, (d, cfg) => {
  const departments = d.departments || [];
  const people = d.people || [];
  const ceos = d.ceos || [];
  const name = { key: "name", label: L("Nom", "Name"), weight: 1.6 };
  const job = { key: "job", label: L("Fonction", "Job Title"), weight: 1.2 };
  const dept = { key: "dept", label: L("Département", "Department"), weight: 1 };
  return [
    s.facts([
      [L("Date", "Date"), k.dateFmt(d.generated_on || new Date())],
      [L("Effectif", "People"), people.length, { keep: true }],
      [L("Départements", "Departments"), departments.length, { keep: true }],
    ], { cols: 3 }),
    s.table([name, job], departmentRows(departments, people, ceos, cfg), {
      label: L("Départements", "Departments"), grow: false, empty: L("Aucun département enregistré", "No departments recorded"),
    }),
    s.table([name, job, dept], reportingRows(departments, people, ceos), {
      label: L("Liens hiérarchiques", "Reporting Lines"), grow: false, empty: L("Aucun employé enregistré", "No employees recorded"),
    }),
  ];
}, { number: () => null });

/** What the Document Studio previews: a small company, with one person who has no department. */
const sampleData = {
  generated_on: "2026-12-04",
  departments: [
    { scope_id: "d-hq", code: "HQ", name: "Head Office", parent_scope_id: null, head_employee_id: "p-1", headcount: 1 },
    { scope_id: "d-ops", code: "OPS", name: "Operations", parent_scope_id: "d-hq", head_employee_id: "p-2", headcount: 2 },
    { scope_id: "d-fin", code: "FIN", name: "Finance", parent_scope_id: "d-hq", head_employee_id: null, headcount: 1 },
  ],
  people: [
    { employee_id: "p-1", full_name: "Samuel Ndongo", job_title: "Managing Director", scope_id: "d-hq", reports_to: null },
    { employee_id: "p-2", full_name: "Paul Ebogo", job_title: "Operations Manager", scope_id: "d-ops", reports_to: "p-1" },
    { employee_id: "p-3", full_name: "Brice Tchana", job_title: "Driver", scope_id: "d-ops", reports_to: "p-2" },
    { employee_id: "p-4", full_name: "Claire Mbarga", job_title: "Accountant", scope_id: "d-fin", reports_to: "p-1" },
    { employee_id: "p-5", full_name: "Joseph Nkou", job_title: "Security Guard", scope_id: null, reports_to: "p-2" },
  ],
};

module.exports = { build, sampleData };
