/**
 * The Organisation chart (People & HR › Organisation, owner's decision of
 * 4 Dec 2026): every employee in HR records, placed in the company structure.
 *
 * ── TWO SCHEMAS, ONE PICTURE ────────────────────────────────────────────────
 * The structure is the `scope` tree (company → branch → department, joined by
 * `parent_scope_id`). It is identity data in the LIVE schema, the same in LIVE
 * and TEST. The people are `employee` rows, business data in the env-selected
 * schema. There is no join between the two (0490 explains why there is no FK
 * either), so the HTTP handler reads each on its own connection and this file
 * puts them together in `assemble`, which is pure and is what the tests pin.
 *
 * ── EVERY EMPLOYEE, ACCOUNT OR NOT ──────────────────────────────────────────
 * The Security › Scopes organigramme drew `user_scope`: app users placed in a
 * scope. Most of a logistics company's staff (drivers, warehouse hands, guards)
 * never sign in, so that chart left out most of the company. This one reads
 * `employee` and only REPORTS whether each person has a login (`has_account`);
 * nobody is left out for lacking one.
 *
 * Who is on it: everyone not TERMINATED. A suspended employee still holds their
 * post and their reports, so the line through them stays drawn.
 *
 * ── WHAT IS NOT ON IT ───────────────────────────────────────────────────────
 * The projection IS the mask: name, post, matricule, department, manager. No
 * salary, bank, identity or contact field leaves this read, which is why it is
 * not passed through field-mask like the roster reads are.
 */
"use strict";

/** Departments as the chart draws them. Run on the IDENTITY connection. */
async function departmentRows(client) {
  const { rows } = await client.query(
    `SELECT scope_id, code, name, parent_scope_id, head_employee_id
       FROM scope
      ORDER BY name ASC`,
  );
  return rows;
}

/** Everyone on the chart. Run on the env-selected (tenant) connection. */
async function peopleRows(client) {
  const { rows } = await client.query(
    `SELECT e.employee_id, e.full_name, e.job_title, e.staff_no,
            e.scope_id, e.department, e.reports_to, e.status,
            EXISTS (SELECT 1 FROM app_user au WHERE au.employee_id = e.employee_id) AS has_account
       FROM employee e
      WHERE e.status <> 'TERMINATED'
      ORDER BY e.full_name ASC`,
  );
  return rows;
}

/**
 * Put the two halves together.
 *
 * Defensive about references the chart cannot draw, in the same spirit as the
 * client's buildScopeTree: a person whose department or manager is not on the
 * chart (a deleted scope, a terminated manager, an id picked in the other
 * environment) is shown at the top of the right list rather than dropped, and
 * a department head who is not among the people reads as no head.
 */
function assemble({ departments = [], people = [] } = {}) {
  const deptIds = new Set(departments.map((d) => d.scope_id));
  const personIds = new Set(people.map((p) => p.employee_id));

  const shaped = people.map((p) => ({
    employee_id: p.employee_id,
    full_name: p.full_name,
    job_title: p.job_title || null,
    staff_no: p.staff_no || null,
    status: p.status || "ACTIVE",
    has_account: Boolean(p.has_account),
    scope_id: p.scope_id && deptIds.has(p.scope_id) ? p.scope_id : null,
    reports_to: p.reports_to && p.reports_to !== p.employee_id && personIds.has(p.reports_to) ? p.reports_to : null,
  }));

  const headcount = new Map();
  for (const p of shaped) if (p.scope_id) headcount.set(p.scope_id, (headcount.get(p.scope_id) || 0) + 1);

  const shapedDepts = departments.map((d) => ({
    scope_id: d.scope_id,
    code: d.code,
    name: d.name,
    parent_scope_id: d.parent_scope_id && d.parent_scope_id !== d.scope_id && deptIds.has(d.parent_scope_id) ? d.parent_scope_id : null,
    head_employee_id: d.head_employee_id && personIds.has(d.head_employee_id) ? d.head_employee_id : null,
    headcount: headcount.get(d.scope_id) || 0,
  }));

  return {
    departments: shapedDepts,
    people: shaped,
    totals: {
      departments: shapedDepts.length,
      people: shaped.length,
      without_account: shaped.filter((p) => !p.has_account).length,
      without_department: shaped.filter((p) => !p.scope_id).length,
    },
  };
}

/**
 * The chart from ONE connection, for the AI read (a manifest read is handed a
 * single client). In LIVE that connection sees both tables. In TEST it sees the
 * sandbox `scope`, which is empty by construction, so the people come back with
 * no departments rather than with the wrong ones: the reporting lines are still
 * whole, and the assistant says what it read.
 */
async function orgChart(client) {
  const [departments, people] = [await departmentRows(client), await peopleRows(client)];
  return assemble({ departments, people });
}

/**
 * The PDF, through the document engine: the ORG_CHART template, the tenant's
 * letterhead and brand, Chromium via pdf.service. Rendered on demand and not
 * vaulted: a chart is a picture of today, not a record anybody signs, and a
 * vault row per download would fill the vault with copies of the same page.
 */
async function renderPdf(client, chart, { language = null, today = new Date() } = {}) {
  const templates = require("../../documents/template/template.service");
  const registry = require("../../../services/documents/templates/registry");
  const kit = require("../../../services/documents/templates/kit");
  const pdf = require("../../../services/pdf.service");
  const branding = require("../../branding/branding.service");
  const lang = language === "fr" || language === "en" ? language : null;
  const { cfg, entity } = await templates.resolveCfg(client, "ORG_CHART", null, null, { language: lang });
  // The tenant's brand colour when the entity has not set one of its own: the
  // same fallback the company profile uses, so the chart is the tenant's green
  // and not the kit's default. A tenant with no branding row prints on the
  // kit's defaults, which is still a correct chart.
  const brand = await branding.getBranding(client).catch(() => ({}));
  const hex = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
  if (!(entity.letterhead_row && hex.test(String(entity.letterhead_row.brand_color || ""))) && hex.test(String(brand.primary || ""))) {
    cfg.accent = String(brand.primary).toLowerCase();
  }
  cfg.watermark = kit.watermarkFor(client, cfg.watermark);
  const html = registry.get("ORG_CHART").build({ ...chart, generated_on: today }, cfg, entity);
  const buffer = await pdf.renderHtml(html);
  return { buffer, filename: cfg.language === "fr" ? "organigramme.pdf" : "organisation-chart.pdf" };
}

module.exports = { departmentRows, peopleRows, assemble, orgChart, renderPdf };
