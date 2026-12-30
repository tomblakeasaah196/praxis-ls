/**
 * The Organisation chart (People & HR › Organisation, owner's decision of
 * 4 Dec 2026): every employee in HR records, placed in the company structure.
 *
 * ── ONE SCHEMA, ONE PICTURE ─────────────────────────────────────────────────
 * The structure is the `scope` tree (company → branch → department, joined by
 * `parent_scope_id`); the people are `employee` rows. Since 15460 (ORG-01)
 * both are business data in the env-selected schema: TEST holds a one-way copy
 * of LIVE's departments plus its own, so a department added in TEST is drawn
 * in TEST only. They are still read as two lists and put together in
 * `assemble`, which is pure and is what the tests pin (0490 explains why there
 * is no FK from employee to scope).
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
 * salary, bank or identity field leaves this read, which is why it is not
 * passed through field-mask like the roster reads are.
 *
 * ── THE PERSON CARD (5 Dec 2026) ────────────────────────────────────────────
 * Clicking a person's avatar opens a small card, and the owner asked it to carry
 * a photo, the WORK email and phone, whether they are online and when they were
 * last seen, and a Message button. Those ride in `cardRows`, merged onto the
 * people by `withCards` for the HTTP chart read ONLY. `assemble` stays as it was,
 * so the PDF and the AI read still never see a contact. The PERSONAL email and
 * WhatsApp number are not here: they are field-masked on the roster and stay so.
 *
 * "Last seen" honours the member's own "hide last seen" choice (Smart Comms ›
 * Calls), exactly as the colleague directory does, and so does "online now":
 * a person who hides it reads as unknown, not as offline.
 */
"use strict";
const { shownAvatar } = require("../../../shared/people/shown-avatar");
const { localToday } = require("./employees.lifecycle");

/** Did this login choose to hide when they were last here? */
const HIDES_PRESENCE = `(au.user_id IS NOT NULL AND EXISTS (
               SELECT 1 FROM live.user_preference hp
                WHERE hp.user_id = au.user_id AND hp.section = 'calls'
                  AND hp.key = 'hide_last_seen' AND hp.value = 'true'::jsonb))`;

const lastSeen = (c) => (c.presence_hidden || !c.last_seen_at ? null : new Date(c.last_seen_at).toISOString());

/** Departments as the chart draws them. Run on the env-selected connection (15460). */
async function departmentRows(client) {
  const { rows } = await client.query(
    `SELECT scope_id, code, name, parent_scope_id, head_employee_id, entity_id
       FROM scope
      ORDER BY name ASC`,
  );
  return rows;
}

/** Everyone on the chart. Run on the env-selected (tenant) connection. */
async function peopleRows(client) {
  const { rows } = await client.query(
    `SELECT e.employee_id, e.full_name, e.job_title, e.staff_no,
            e.scope_id, e.department, e.reports_to, e.status, e.entity_id,
            -- Made Active by hand before the first day: on the chart, not at work yet.
            coalesce(e.status = 'ACTIVE' AND e.hired_on > $1::date, false) AS not_started,
            EXISTS (SELECT 1 FROM app_user au WHERE au.employee_id = e.employee_id) AS has_account
       FROM employee e
      WHERE e.status <> 'TERMINATED'
      ORDER BY e.full_name ASC`,
    [await localToday(client)],
  );
  return rows;
}

/**
 * The companies a reader must keep apart: both, for a CEO while the company wall
 * is on (doc/COMPANY_WALL.md). Empty for everybody else, who sees one company,
 * and with the wall off, when the chart is one picture as it always was.
 */
async function companiesApart(client) {
  const { rows } = await client.query(
    `SELECT c.entity_id, COALESCE(NULLIF(btrim(c.trading_name), ''), NULLIF(btrim(c.legal_name), ''), c.code::text) AS name
       FROM corporate_entity c
      WHERE (SELECT live.company_wall_on() AND live.company_wall_open())
        AND (c.is_active OR EXISTS (SELECT 1 FROM employee e WHERE e.entity_id = c.entity_id AND e.status <> 'TERMINATED'))
      ORDER BY 2`,
  );
  return rows && rows.length > 1 ? rows : [];
}

/**
 * The CEO of the other company, who stands on each chart while the companies are
 * kept apart (owner, 29/12/2026): name, photo, post, chat and calls, never the
 * staff record. For a reader who sees one side, or for the paper of `entityId`.
 * Nobody with the wall off, nor on the screen of a CEO, who has both companies.
 */
async function ceosNextDoor(client, entityId = null) {
  const { rows } = await client.query(
    `SELECT DISTINCT ON (s.employee_id) s.employee_id, s.full_name, s.job_title, live.company_wall_name(s.entity_id) AS company,
            COALESCE(au.avatar_ref, s.avatar_ref) AS avatar_ref, au.user_id, ${HIDES_PRESENCE} AS presence_hidden, p.last_seen_at
       FROM staff_seen s
       LEFT JOIN employee e ON e.employee_id = s.employee_id
       JOIN app_user au ON au.employee_id = s.employee_id AND au.status = 'ACTIVE'
       LEFT JOIN live.comms_user_presence p ON p.user_id = au.user_id
      WHERE (SELECT live.company_wall_on())
        AND s.employee_id = ANY ((SELECT company_wall_ceo_staff())::uuid[])
        AND (e.employee_id IS NULL OR ($1::uuid IS NOT NULL AND e.entity_id IS DISTINCT FROM $1::uuid))
      ORDER BY s.employee_id, au.user_id`,
    [entityId],
  );
  return rows || [];
}

/**
 * One company's part of what `departmentRows` and `peopleRows` read, for a paper
 * that may be passed on. Pure. A department without a company stays when somebody
 * of this one is in it or under it: an empty one has nothing saying whose it is.
 */
function ofCompany({ departments = [], people = [] }, entityId) {
  const staff = people.filter((p) => p.entity_id === entityId);
  const byId = new Map(departments.map((d) => [d.scope_id, d]));
  const used = new Set();
  const starts = [...staff.map((p) => p.scope_id), ...departments.filter((d) => d.entity_id === entityId).map((d) => d.scope_id)];
  for (const start of starts) {
    for (let d = byId.get(start); d && !used.has(d.scope_id); d = byId.get(d.parent_scope_id)) used.add(d.scope_id);
  }
  return {
    departments: departments.filter((d) => used.has(d.scope_id) && (!d.entity_id || d.entity_id === entityId)),
    people: staff,
  };
}

/**
 * What the person card needs beyond the chart: photo, work contacts, the login
 * to message and the presence floor. Run on the env-selected (tenant) connection.
 *
 * `live.user_preference` is the identity schema, qualified the way the colleague
 * directory qualifies it (smartcomm.repo.js listColleagues), so one connection
 * reads both. One row per employee: `DISTINCT ON` keeps a single login if an
 * employee somehow has two.
 */
async function cardRows(client) {
  const { rows } = await client.query(
    `SELECT DISTINCT ON (e.employee_id)
            e.employee_id, ${shownAvatar("au", "e")} AS avatar_ref, e.email, e.phone_mobile, e.phone_desk,
            au.user_id,
            ${HIDES_PRESENCE} AS presence_hidden,
            p.last_seen_at
       FROM employee e
       LEFT JOIN app_user au ON au.employee_id = e.employee_id AND au.status = 'ACTIVE'
       -- live.: last seen is Smart Comms', and Smart Comms is live in both modes.
       LEFT JOIN live.comms_user_presence p ON p.user_id = au.user_id
      WHERE e.status <> 'TERMINATED'
      ORDER BY e.employee_id, au.user_id`,
  );
  return rows;
}

/**
 * The chart with each person's card fields added. Pure. A person who hides their
 * presence has no `last_seen_at`, and is flagged so the live read leaves them out.
 */
function withCards(chart, cards = [], ceos = []) {
  const byId = new Map(cards.map((c) => [c.employee_id, c]));
  const next = new Map(ceos.map((c) => [c.employee_id, c]));
  return {
    ...chart,
    ceos: (chart.ceos || []).map((p) => {
      const c = next.get(p.employee_id) || {};
      return { ...p, avatar_ref: c.avatar_ref || null, user_id: c.user_id || null, presence_hidden: Boolean(c.presence_hidden), last_seen_at: lastSeen(c) };
    }),
    people: chart.people.map((p) => {
      const c = byId.get(p.employee_id);
      if (!c) return p;
      return {
        ...p,
        avatar_ref: c.avatar_ref || null,
        email: c.email ? String(c.email) : null,
        phone_mobile: c.phone_mobile || null,
        phone_desk: c.phone_desk || null,
        user_id: c.user_id || null,
        presence_hidden: Boolean(c.presence_hidden),
        last_seen_at: lastSeen(c),
      };
    }),
  };
}

/**
 * Who is online RIGHT NOW, by login. Advisory, like every presence read here: a
 * Redis that is down yields an empty map (the card then shows "last seen"), and
 * never an error on the chart. Logins that hide their presence are not asked.
 */
async function onlineNow({ slug, env, userIds, redis }) {
  const ids = (userIds || []).filter(Boolean);
  if (!ids.length) return {};
  try {
    const presence = require("../../smartcomm/smartcomm.presence");
    const client = redis || require("../../../config/redis").getClient();
    return await presence.onlineMap(client, { slug, env, userIds: ids });
  } catch (err) {
    // @silent:expected — presence is advisory; the card falls back to "last seen".
    require("../../../config/logger").logger.warn({ err }, "org chart: presence read failed");
    return {};
  }
}

/**
 * Put the two halves together.
 *
 * Defensive about references the chart cannot draw, in the same spirit as the
 * client's buildScopeTree: a person whose department or manager is not on the
 * chart (a deleted scope, a terminated manager, an id picked in the other
 * environment) is shown at the top of the right list rather than dropped, and
 * a department head who is not among the people reads as no head.
 *
 * `ceos` are `ceosNextDoor`: beside the company, not in it. They are in no
 * department and no total, but somebody whose manager is one keeps that line.
 */
function assemble({ departments = [], people = [], ceos = [] } = {}) {
  const deptIds = new Set(departments.map((d) => d.scope_id));
  const personIds = new Set([...people, ...ceos].map((p) => p.employee_id));

  const shaped = people.map((p) => ({
    employee_id: p.employee_id,
    full_name: p.full_name,
    job_title: p.job_title || null,
    staff_no: p.staff_no || null,
    status: p.status || "ACTIVE",
    not_started: Boolean(p.not_started),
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
    ceos: ceos.map((c) => ({ employee_id: c.employee_id, full_name: c.full_name, job_title: c.job_title || null, company: c.company || null })),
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
  const [departments, people, ceos] = [await departmentRows(client), await peopleRows(client), await ceosNextDoor(client)];
  return assemble({ departments, people, ceos });
}

/**
 * The PDF, through the document engine: the ORG_CHART template, the tenant's
 * letterhead and brand, Chromium via pdf.service. Rendered on demand and not
 * vaulted: a chart is a picture of today, not a record anybody signs, and a
 * vault row per download would fill the vault with copies of the same page.
 */
async function renderPdf(client, chart, { language = null, entityId = null, today = new Date() } = {}) {
  const templates = require("../../documents/template/template.service");
  const registry = require("../../../services/documents/templates/registry");
  const kit = require("../../../services/documents/templates/kit");
  const pdf = require("../../../services/pdf.service");
  const branding = require("../../branding/branding.service");
  const lang = language === "fr" || language === "en" ? language : null;
  const { cfg, entity } = await templates.resolveCfg(client, "ORG_CHART", entityId, null, { language: lang });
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

module.exports = { companiesApart, ofCompany, ceosNextDoor, departmentRows, peopleRows, cardRows, withCards, onlineNow, assemble, orgChart, renderPdf };
