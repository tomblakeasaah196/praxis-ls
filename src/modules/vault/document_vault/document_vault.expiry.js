/**
 * Document expiry reminders (doc/DOCUMENT_LIBRARY.md §10). Run each morning by
 * the document-expiry job, LIVE only.
 *
 * ── WHAT IS WATCHED ─────────────────────────────────────────────────────────
 *
 * A file's expiry lives where the file was filed:
 *
 *   · a corporate entity's, client's, supplier's or employee's file is on that
 *     record's register (entity_document, client_document, supplier_document,
 *     employee_document), with the register's own expiry. Its reminder goes to
 *     the people who work with that record: the register's module grant;
 *   · anything else is on the library, with document_vault.expires_on. Its
 *     reminder goes to whoever uploaded it and the vault administrators
 *     (MOD-64 approve, DOC-06), who are the readers a library file always has.
 *
 * Only the current file of each kind is watched: an archived or replaced file,
 * an inactive register row, or a register row with a later one of the same
 * type for the same record (the renewal) is left alone.
 *
 * ── THE LADDER ──────────────────────────────────────────────────────────────
 *
 * 60, 30 and 7 days before, and on the day (owner decision, 4 Dec 2026). Each
 * step is sent once per expiry date, recorded in event_log with its step and
 * date, so a morning the job did not run is caught up by the next step it
 * reaches, and a renewed date (a new expires_on) starts the ladder again. A
 * file found already past its date within the week is told once, as expired;
 * older lapses are left to the Expired filter rather than arriving as a flood
 * the day this shipped.
 */
"use strict";

const { emitEvent } = require("../../../shared/events/emit");
const notificationRepo = require("../../notification/notification.repo");
const notificationService = require("../../notification/notification.service");
const events = require("./document_vault.events");

/** Days before the expiry a reminder goes out. 0 is the day itself. */
const STEPS = [60, 30, 7, 0];
/** How long past its date a file is still told it expired. */
const LATE_DAYS = 7;

/** A `date` as a person reads it here: day first. */
function dayFirst(v) {
  const iso = dayIso(v);
  const [y, m, d] = iso.split("-");
  return y && m && d ? `${d}/${m}/${y}` : iso;
}

/**
 * A `date` column as YYYY-MM-DD, the form `NOT_TOLD` compares. The pools hand
 * `date` back as that string (shared/db/pg-date-types.js); a `Date` is read in
 * the process's own day for a caller that built one.
 */
function dayIso(v) {
  if (v instanceof Date) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  }
  return String(v || "").slice(0, 10);
}

/** What the reminder says. */
function wording({ name, expiresOn, daysLeft }) {
  const on = dayFirst(expiresOn);
  if (daysLeft < 0) return { title: "Document expired", body: `${name} expired on ${on}.` };
  if (daysLeft === 0) return { title: "Document expires today", body: `${name} expires today, ${on}.` };
  if (daysLeft === 1) return { title: "Document expiring", body: `${name} expires tomorrow, ${on}.` };
  return { title: "Document expiring", body: `${name} expires in ${daysLeft} days, on ${on}.` };
}

/*
 * The registers, each read the same way: the current row of each type per
 * record, its type and party for the name, the module whose people are told,
 * and the screen the reminder opens.
 */
const REGISTERS = [
  {
    table: "entity_document", party: "entity_id", module: "MOD-01",
    join: "LEFT JOIN corporate_entity p ON p.entity_id = x.entity_id", partyName: "p.legal_name",
    active: "x.is_active", url: (r) => `/master/corporate-entities/${encodeURIComponent(r.party_id)}`,
  },
  {
    table: "client_document", party: "client_id", module: "MOD-03",
    join: "JOIN client_master p ON p.client_id = x.client_id AND p.is_active", partyName: "p.name",
    active: "true", url: (r) => `/master/clients?focus=${encodeURIComponent(r.party_id)}`,
  },
  {
    table: "supplier_document", party: "supplier_id", module: "MOD-04",
    join: "JOIN supplier_master p ON p.supplier_id = x.supplier_id AND p.is_active", partyName: "p.name",
    active: "true", url: (r) => `/master/suppliers?focus=${encodeURIComponent(r.party_id)}`,
  },
  {
    table: "employee_document", party: "employee_id", module: "MOD-12",
    join: "LEFT JOIN staff_seen p ON p.employee_id = x.employee_id", partyName: "p.full_name",
    active: "x.is_active", url: (r) => `/hr/employees?focus=${encodeURIComponent(r.party_id)}`,
  },
];

/** Not already told this step for this expiry date. */
const NOT_TOLD = (ref) => `NOT EXISTS (
    SELECT 1 FROM event_log o
     WHERE o.entity_ref = ${ref}
       AND o.event_type_key IN ('${events.EXPIRING}', '${events.EXPIRED}')
       AND o.payload->>'expires_on' = x.expires_on::text
       AND o.payload->>'step' = (step.s)::text
  )`;

/** The step, computed in SQL so the "told" check can read it. */
const STEP_SQL = `CROSS JOIN LATERAL (SELECT (x.expires_on - (SELECT company_today()))::int AS days_left) dl
  CROSS JOIN LATERAL (SELECT CASE
      WHEN dl.days_left <= 0 THEN 0
      WHEN dl.days_left <= 7 THEN 7
      WHEN dl.days_left <= 30 THEN 30
      ELSE 60 END AS s) step`;

const WINDOW = `x.expires_on BETWEEN (SELECT company_today()) - ${LATE_DAYS} AND (SELECT company_today()) + ${STEPS[0]}`;

/** Register rows that have reached a step not yet told. */
async function dueOnRegister(client, reg) {
  const { rows } = await client.query(
    `SELECT x.document_id, x.${reg.party} AS party_id, x.expires_on, x.created_by,
            dl.days_left, step.s AS step,
            COALESCE(t.name, 'Document') AS type_name, ${reg.partyName} AS party_name,
            x.document_number
       FROM ${reg.table} x
       ${reg.join}
       LEFT JOIN party_document_type t ON t.document_type_id = x.document_type_id
       ${STEP_SQL}
      WHERE x.expires_on IS NOT NULL AND ${WINDOW} AND ${reg.active}
        AND NOT EXISTS (
          SELECT 1 FROM ${reg.table} n
           WHERE n.${reg.party} = x.${reg.party} AND n.document_type_id IS NOT DISTINCT FROM x.document_type_id
             AND n.document_id <> x.document_id AND n.expires_on > x.expires_on
        )
        AND ${NOT_TOLD(`'${reg.table}:' || x.document_id`)}
      ORDER BY x.expires_on`,
  );
  return rows.map((r) => ({
    entityRef: `${reg.table}:${r.document_id}`,
    module: reg.module,
    name: [[r.type_name, r.document_number].filter(Boolean).join(" "), r.party_name].filter(Boolean).join(" · "),
    expiresOn: r.expires_on,
    daysLeft: Number(r.days_left),
    step: Number(r.step),
    url: reg.url(r),
    alsoTell: r.created_by ? [r.created_by] : [],
  }));
}

/** Library files that have reached a step not yet told. */
async function dueOnLibrary(client) {
  const { rows } = await client.query(
    `SELECT x.doc_id, x.expires_on, x.uploaded_by, dl.days_left, step.s AS step,
            COALESCE(NULLIF(x.title, ''), NULLIF(regexp_replace(COALESCE(x.original_name, ''), '\\.[A-Za-z0-9]{1,8}$', ''), ''), 'Document') AS name
       FROM document_vault x
       ${STEP_SQL}
      WHERE x.expires_on IS NOT NULL AND ${WINDOW}
        AND x.status <> 'ARCHIVED' AND x.storage_path NOT LIKE 'pending://%'
        AND NOT EXISTS (SELECT 1 FROM document_vault n WHERE n.replaces_doc_id = x.doc_id)
        AND ${NOT_TOLD(`'document_vault:' || x.doc_id`)}
      ORDER BY x.expires_on`,
  );
  return rows.map((r) => ({
    entityRef: `document_vault:${r.doc_id}`,
    module: events.MODULE,
    // The vault administrators: approve, not edit, which everyone holds to upload (DOC-06).
    action: "approve",
    name: r.name,
    expiresOn: r.expires_on,
    daysLeft: Number(r.days_left),
    step: Number(r.step),
    url: `/library/documents?focus=${encodeURIComponent(r.doc_id)}`,
    alsoTell: r.uploaded_by ? [r.uploaded_by] : [],
  }));
}

/** Everything due this morning, registers first. */
async function due(client) {
  const out = [];
  for (const reg of REGISTERS) out.push(...(await dueOnRegister(client, reg)));
  out.push(...(await dueOnLibrary(client)));
  return out;
}

/**
 * Send this morning's reminders. Each is an event (the record of what was
 * told, read back by `NOT_TOLD`) and a notification to its audience; HIGH from
 * a week out.
 */
async function warnOn(client) {
  const items = await due(client);
  const audiences = new Map();
  let sent = 0;
  for (const it of items) {
    const key = `${it.module}:${it.action || "view"}`;
    if (!audiences.has(key)) audiences.set(key, await notificationRepo.recipientsWithPermission(client, it.module, it.action || "view"));
    const expired = it.daysLeft < 0;
    const priority = it.step <= 7 ? "HIGH" : "NORMAL";
    const eventTypeKey = expired ? events.EXPIRED : events.EXPIRING;
    await emitEvent(client, {
      eventTypeKey,
      moduleKey: it.module,
      entityRef: it.entityRef,
      priority,
      payload: { name: it.name, expires_on: dayIso(it.expiresOn), days_left: it.daysLeft, step: it.step },
    });
    const { title, body } = wording(it);
    await notificationService.notifyMany(client, [...audiences.get(key), ...it.alsoTell], {
      eventTypeKey, title, body, entityRef: it.entityRef, url: it.url, priority,
      about: { title: it.name, due: dayIso(it.expiresOn), days: it.daysLeft > 0 ? it.daysLeft : null, variant: it.daysLeft === 0 ? "today" : null },
    });
    sent += 1;
  }
  return { sent };
}

module.exports = { warnOn, due, wording, dayFirst, STEPS, LATE_DAYS };
