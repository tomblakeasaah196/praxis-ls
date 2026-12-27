/**
 * Tenant rows → compact text "cards" for recall by meaning: the company memory
 * of Praxis AI. Runs on a tenant connection already bound to live or sandbox.
 *
 * ── WHAT IS CARDED, AND WHY SO LITTLE (owner decision, 23/12/2026) ───────────
 *
 * Eight kinds: four of reference data (billing items, the chart of accounts,
 * our own companies and their registrations) and four of names (clients,
 * suppliers, leads, operations files). Everything else Praxis AI reads LIVE,
 * through the `<module>.ai.js` tools, with the reader's own rights.
 *
 * This file used to carry 36 lookups. On 23/12/2026 they were run against a
 * freshly provisioned company: 10 worked, 6 named a table that does not exist
 * and 20 read a column that does not exist. They had been written from what a
 * table "should" be called, and the gate that knew better
 * (`scripts/db/check-query-columns.js`) had grandfathered 40 of their bad
 * references into its baseline. The first failing lookup stopped the whole
 * run, so no company had a card of any kind.
 *
 * Repairing all of them was the wrong fix, because a card is the wrong home
 * for most of what they held:
 *
 *   · a STATUS or a TOTAL is stale the moment the record moves, and the
 *     assistant states what it recalls as fact;
 *   · a card has no per-record rights: payroll, contracts, treasury and
 *     journal entries were tagged "confidential" and then served to nobody,
 *     because no caller was ever given that tag;
 *   · every one of the 36 already has a list and a get tool that returns the
 *     current value to exactly the people allowed to see it.
 *
 * So a card now holds only what does not go stale and is not secret inside its
 * module. The four NAME cards: a name, a reference, and a place or a route. No
 * status, no money, no tax number. The reference cards: the words of a billing
 * item or an account, and for our own companies what the letterhead prints
 * (legal form, share capital, where and when incorporated), never the number
 * of a registration. "Exact and current values come from the tools" was always
 * this file's contract; now the cards cannot break it.
 *
 * ── THE RULES A LOOKUP FOLLOWS ──────────────────────────────────────────────
 *
 *   1. Table and column names come from `migrations/tenant/`, named beside
 *      each lookup. Never from memory.
 *   2. Every column is written `alias.column`, so the static gate can check it
 *      against the migrations (tests/unit/ai-memory-lookups.test.js) and the
 *      real database can check it too (tests/integration/ai-memory-lookups).
 *   3. `permission` is the view right the record's own tools ask for. A card
 *      reaches only a reader who holds it (services/ai/memory-access.js).
 *   4. One failing lookup never stops the others, and is reported by name
 *      (`buildEntityCards`).
 */
"use strict";

const { logger } = require("../../../config/logger");
const { captureIfOurs } = require("../../../shared/observability/capture");
const { guarded } = require("../../../shared/db/savepoint");

/**
 * A date as this product writes them: dd/mm/yyyy.
 *
 * `dmy(v)` with no locale — which is what every card
 * below used to call — renders in the SERVER's locale. A container with no LANG
 * set resolves that to en-US, so every date the assistant ever quoted back was
 * month-first: "ETA 09/11/2026" for a file arriving on the 9th of November, and
 * an operator who reads day-first has no way to tell that from the 11th of
 * September. These strings are retrieval text an AI answers from, so a wrong
 * reading does not merely look wrong — it gets asserted.
 *
 * Built from the parts rather than by locale, so there is nothing to configure
 * and nothing to drift. `scripts/check-date-format.js` fails the build on a
 * locale-less date format anywhere in the tree.
 */
const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})/;
function dmy(v) {
  if (!v) return "";
  // A bare calendar date is reordered as TEXT, never through a Date. `date`
  // columns (incorporation_date, expires_on, start_date…) carry no time and no
  // zone, and `new Date("2026-07-27")` is midnight UTC — read back with local
  // getters on a server behind UTC that is the 26th. These strings are what an
  // assistant quotes back as fact, so a day lost to a timezone is a wrong
  // answer stated confidently.
  if (typeof v === "string") {
    const m = CALENDAR_DATE.exec(v);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  }
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

/** "a, b" from the parts that are there. */
const joined = (parts, sep = ", ") => parts.filter((p) => p !== null && p !== undefined && String(p).trim() !== "").join(sep);

/** A second name, only when it says something the first does not. */
const otherName = (name, other) =>
  other && String(other).trim() && String(other).trim().toLowerCase() !== String(name || "").trim().toLowerCase() ? String(other).trim() : null;

/**
 * One lookup per kind of card.
 *
 *   key         the table (or view) it reads first: no such table, no cards
 *   kind        the card's kind, the prefix of its ref (`ai_document.source_kind`)
 *   permission  the view right a reader must hold to be handed these cards
 *   sql         the lookup, newest first, `$1` = the most rows to read
 *   card(row)   → { ref, title, text, confidentiality }
 */
const BUILDERS = [
  /* ── Names: who and what the company works with ──────────────────────────
   *
   * A name, a reference, and a place or a route. Nothing here changes when the
   * record moves on, and nothing here is hidden from a person who may open
   * the list these come from. */
  {
    // dossier_visible: 0671 (every file but a half-made DRAFT). ref, pol, pod,
    // client_id: 0310. title: 0508. client_master.name: 0300.
    key: "dossier_visible",
    kind: "dossier",
    permission: "MOD-29:view",
    sql: `SELECT d.ref, d.title, d.pol, d.pod, c.name AS client
            FROM dossier_visible d
            LEFT JOIN client_master c ON c.client_id = d.client_id
           ORDER BY d.created_at DESC, d.dossier_id
           LIMIT $1`,
    card: (r) => {
      const route = r.pol || r.pod ? `route ${r.pol || "?"} to ${r.pod || "?"}` : null;
      return {
        ref: `dossier:${r.ref}`,
        title: `Operations file ${r.ref}`,
        confidentiality: "normal",
        text: `Operations file ${r.ref}${r.title ? `, "${r.title}"` : ""}${r.client ? `, for client ${r.client}` : ""}${route ? `, ${route}` : ""}.`,
      };
    },
  },
  {
    // client_master: 0300 (client_id, ref, name). city, country_code: 0480.
    // trading_name: 0511. merged_into_id: 0517 (a merged duplicate is not a client).
    key: "client_master",
    kind: "client",
    permission: "MOD-03:view",
    sql: `SELECT c.client_id, c.ref, c.name, c.trading_name, c.city, c.country_code
            FROM client_master c
           WHERE c.merged_into_id IS NULL
           ORDER BY c.created_at DESC, c.client_id
           LIMIT $1`,
    card: (r) => {
      const also = otherName(r.name, r.trading_name);
      return {
        ref: `client:${r.ref || r.client_id}`,
        title: `Client ${r.name}`,
        confidentiality: "normal",
        text: `Client ${r.name}${also ? `, trading as ${also}` : ""}${r.ref ? ` (reference ${r.ref})` : ""}${joined([r.city, r.country_code]) ? `, ${joined([r.city, r.country_code])}` : ""}.`,
      };
    },
  },
  {
    // supplier_master: 0300 (supplier_id, ref, name). city, country_code: 0480.
    // trading_name: 0511. merged_into_id: 0517.
    key: "supplier_master",
    kind: "supplier",
    permission: "MOD-04:view",
    sql: `SELECT s.supplier_id, s.ref, s.name, s.trading_name, s.city, s.country_code
            FROM supplier_master s
           WHERE s.merged_into_id IS NULL
           ORDER BY s.created_at DESC, s.supplier_id
           LIMIT $1`,
    card: (r) => {
      const also = otherName(r.name, r.trading_name);
      return {
        ref: `supplier:${r.ref || r.supplier_id}`,
        title: `Supplier ${r.name}`,
        confidentiality: "normal",
        text: `Supplier ${r.name}${also ? `, trading as ${also}` : ""}${r.ref ? ` (reference ${r.ref})` : ""}${joined([r.city, r.country_code]) ? `, ${joined([r.city, r.country_code])}` : ""}.`,
      };
    },
  },
  {
    // lead: 0350 (lead_id, company_name, contact_name). public_ref, country:
    // 0683. merged_into_lead_id: 14510 (one row per company since 14512).
    key: "lead",
    kind: "lead",
    permission: "MOD-20:view",
    sql: `SELECT l.lead_id, l.public_ref, l.company_name, l.contact_name, l.country
            FROM lead l
           WHERE l.merged_into_lead_id IS NULL
           ORDER BY l.created_at DESC, l.lead_id
           LIMIT $1`,
    card: (r) => {
      // The company is the lead. A person's name is carded only when there is
      // no company to name, because then the person IS the lead.
      const name = r.company_name || r.contact_name || "?";
      return {
        ref: `lead:${r.public_ref || r.lead_id}`,
        title: `Lead ${name}`,
        confidentiality: "normal",
        text: `Lead ${name}${r.public_ref ? ` (reference ${r.public_ref})` : ""}${r.country ? `, ${r.country}` : ""}.`,
      };
    },
  },

  /* ── Reference data: the words the company bills and posts in ────────────
   *
   * Carded in both languages, because the reader asks in one and the code was
   * named in the other: "manutention portuaire" has to find "port handling". */
  {
    // dictionary_item: 0200 (code, label_fr, label_en, category, is_active).
    // subcategory: 0630. is_disbursement: 0640 (renamed from is_debours).
    // binned_at, hidden_at: 0641 (the bin and the hidden list are not offered).
    key: "dictionary_item",
    kind: "dict",
    permission: "MOD-05:view",
    sql: `SELECT di.code, di.label_fr, di.label_en, di.category, di.subcategory, di.is_disbursement
            FROM dictionary_item di
           WHERE di.is_active AND di.binned_at IS NULL AND di.hidden_at IS NULL
           ORDER BY di.code
           LIMIT $1`,
    card: (r) => {
      const fr = otherName(r.label_en, r.label_fr);
      return {
        ref: `dict:${r.code}`,
        title: `Billing item ${r.code}`,
        confidentiality: "normal",
        text: `Billing item ${r.code}: ${r.label_en || r.label_fr}${r.label_en && fr ? ` (in French: ${fr})` : ""}. Category ${joined([r.category, r.subcategory], ", ") || "?"}${r.is_disbursement ? ", a disbursement (débours)" : ""}.`,
      };
    },
  },
  {
    // chart_of_accounts: 0200 (code, label_fr, label_en, class, is_postable, is_active).
    key: "chart_of_accounts",
    kind: "account",
    permission: "MOD-06:view",
    sql: `SELECT coa.code, coa.label_fr, coa.label_en, coa.class, coa.is_postable
            FROM chart_of_accounts coa
           WHERE coa.is_active
           ORDER BY coa.code
           LIMIT $1`,
    card: (r) => {
      const fr = otherName(r.label_en, r.label_fr);
      return {
        ref: `account:${r.code}`,
        title: `Account ${r.code}`,
        confidentiality: "normal",
        text: `OHADA account ${r.code}: ${r.label_en || r.label_fr}${r.label_en && fr ? ` (in French: ${fr})` : ""}. Class ${r.class === null || r.class === undefined ? "?" : r.class}${r.is_postable === false ? ", a heading that takes no postings" : ""}.`,
      };
    },
  },

  /* ── The tenant's OWN legal entities ─────────────────────────────────────
   *
   * Added last and it should have been first. Every counterparty had a card —
   * client_master, supplier_master, driver, employee — while the companies we
   * invoice AS had none, so the assistant had function-calling tools for
   * entities and no retrieval grounding whatsoever about them. Asked "what is
   * our share capital" it had nothing to recall and answered from the shape of
   * the question instead, describing the figure as derived and checked against
   * a legal minimum. Neither is true: it is a stored statutory fact, printed on
   * our own letterhead, and no minimum-capital rule exists anywhere in this
   * codebase.
   *
   * Normal confidentiality, deliberately: legal form, share capital, the
   * registered identifiers and the incorporation details are exactly what the
   * letterhead prints on every invoice we send. The governance data that IS
   * restricted — shareholdings, dates of birth, identity numbers — lives in
   * entity_person and is not carded here at all.
   */
  {
    // corporate_entity: 0100, widened by 0515 (legal form, capital, incorporation).
    key: "corporate_entity",
    kind: "entity",
    permission: "MOD-01:view",
    sql: `SELECT e.code, e.legal_name, e.trading_name, e.legal_form, e.country_code,
                 e.registration_status, e.is_active, e.accounting_framework,
                 e.share_capital, e.share_capital_currency, e.share_capital_paid_up,
                 e.incorporation_date, e.incorporation_place, e.default_currency,
                 e.doc_prefix, e.industry, e.relationship_type,
                 p.code AS parent_code, p.legal_name AS parent_name
            FROM corporate_entity e
            LEFT JOIN corporate_entity p ON p.entity_id = e.parent_entity_id
           ORDER BY e.created_at DESC, e.entity_id
           LIMIT $1`,
    card: (r) => {
      const name = [r.legal_name, r.legal_form].filter(Boolean).join(" ") || r.code || "?";
      const capital = r.share_capital === null || r.share_capital === undefined
        ? null
        : `share capital ${Number(r.share_capital).toLocaleString("en-US")} ${r.share_capital_currency || r.default_currency || "XAF"}`
          + (r.share_capital_paid_up !== null && r.share_capital_paid_up !== undefined
            && Number(r.share_capital_paid_up) !== Number(r.share_capital)
            ? ` (${Number(r.share_capital_paid_up).toLocaleString("en-US")} paid up)` : "");
      const born = r.incorporation_date
        ? `incorporated ${dmy(r.incorporation_date)}${r.incorporation_place ? ` in ${r.incorporation_place}` : ""}`
        : null;
      const group = r.parent_code
        ? `${(r.relationship_type || "subsidiary").toLowerCase().replace(/_/g, " ")} of ${r.parent_code} — ${r.parent_name}`
        : "top-level or standalone company";
      return {
        ref: `entity:${r.code || r.legal_name || "?"}`,
        title: `Our entity ${r.code || ""}: ${r.legal_name || "?"}`.replace("  ", " "),
        confidentiality: "normal",
        text: [
          `${name} (${r.code || "?"}) is one of OUR OWN legal entities — a company we invoice and report from, not a counterparty.`,
          r.trading_name ? `Trades as ${r.trading_name}.` : null,
          [born, capital].filter(Boolean).join(", ") ? `${[born, capital].filter(Boolean).join(", ")}.` : null,
          `Registered in ${r.country_code || "?"}, status ${r.registration_status || (r.is_active === false ? "DEACTIVATED" : "ACTIVE")}.`,
          r.accounting_framework ? `Reports under ${r.accounting_framework}.` : null,
          `Invoices in ${r.default_currency || "XAF"}${r.doc_prefix ? ` with document prefix ${r.doc_prefix}` : ""}.`,
          r.industry ? `Industry: ${r.industry}.` : null,
          `Group position: ${group}.`,
        ].filter(Boolean).join(" "),
      };
    },
  },

  /* Our own tax and trade identifiers, one card per registration — "what is our
   * NIU", "which VAT number do we invoice under in France". Its own lookup
   * rather than a join on the card above, so a company with no registration
   * table yet still gets its entity cards.
   *
   * THE NUMBER IS NOT IN THE TEXT, AND IS NOT READ (PR-04, Decision Q3). The
   * card grounds the FACT ("SLAS holds the primary NIU in CM, expiring March")
   * and stops there: the exact value comes from the function-calling tools
   * (`get_entity`, `get_entity_360`, `get_entity_letterhead`), which are
   * permission-gated at MOD-01 view and return the real number to a caller who
   * holds the grant. `WHERE r.number IS NOT NULL` stays: it is a
   * data-completeness filter, not a publication. */
  {
    // entity_registration: 0515 (kind, number, country_code, issuing_authority,
    // expires_on, is_primary).
    key: "entity_registration",
    kind: "entity-registration",
    permission: "MOD-01:view",
    sql: `SELECT r.kind, r.country_code, r.issuing_authority, r.expires_on, r.is_primary,
                 e.code AS entity_code, e.legal_name
            FROM entity_registration r
            JOIN corporate_entity e ON e.entity_id = r.entity_id
           WHERE r.number IS NOT NULL
           ORDER BY r.created_at DESC, r.registration_id
           LIMIT $1`,
    card: (r) => ({
      ref: `entity-registration:${joined([r.entity_code || "?", r.kind || "?", r.country_code], "-")}`,
      title: `Our ${r.kind || "registration"} (${r.entity_code || "?"})`,
      confidentiality: "normal",
      text: `${r.legal_name || r.entity_code || "?"} holds ${r.kind || "a registration"}`
        + `${r.country_code ? ` in ${r.country_code}` : ""}`
        + `${r.issuing_authority ? `, issued by ${r.issuing_authority}` : ""}`
        + `${r.is_primary ? " (primary for that country)" : ""}`
        + `${r.expires_on ? `, expiring ${dmy(r.expires_on)}` : ""}.`,
    }),
  },
];

/** The kinds of card kept today, in lookup order. */
const KINDS = BUILDERS.map((b) => b.kind);

/**
 * Kinds this file used to write and no longer does. The refresh removes any
 * card of these kinds it finds, and retrieval never serves them, so a company
 * that was indexed by an earlier release is cleaned by the first pass.
 * `schema` was the per-company copy of the table structure: database language
 * that belongs in nobody's answer (audit A4), and identical for every tenant.
 */
const RETIRED_KINDS = Object.freeze([
  "invoice", "quotation", "purchase_order", "employee", "vehicle", "proforma", "supplier_invoice",
  "quote_request", "costing", "transit", "delivery_note", "milestone", "purchase_request", "grn",
  "cash_request", "journal_entry", "tax_declaration", "asset", "debt", "contract", "training",
  "payroll", "driver", "fuel_log", "work_order", "inventory", "warehouse", "treasury",
  "proposal", "opportunity", "schema",
]);

/** The most rows one lookup reads. Past it the newest are carded and the report says so. */
const DEFAULT_LIMIT = 5000;

async function tableExists(client, name) {
  const { rows } = await client.query(
    "SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = $1",
    [name],
  );
  return rows.length > 0;
}

/**
 * Run every lookup and return its cards WITH an account of each lookup.
 *
 * One failing lookup never stops the others: it is caught, logged as an error
 * with its name, and listed in `lookups` with `status: "failed"`, so the caller
 * (the refresh job, the re-index script) reports it and keeps the cards that
 * kind already has. A failure that is our code's (a column that is not there)
 * is also raised as a fault. The old loop let the first failure throw, and the
 * whole run was lost to it.
 *
 * Inside a transaction (a pooled connection runs one) a failed statement would
 * poison every statement after it, which is the same bug by another road; each
 * lookup therefore runs behind a savepoint there (`guarded`).
 *
 * @returns {{ cards: object[], lookups: Array<{key, kind, status, cards, capped, duplicates, error}> }}
 *   status: "ok" | "skipped" (its table is not there) | "failed"
 */
async function buildEntityCards(client, opts = {}) {
  const limit = opts.limitPerEntity || DEFAULT_LIMIT;
  const builders = opts.builders || BUILDERS;
  const cards = [];
  const lookups = [];
  const seen = new Set();
  for (const b of builders) {
    const entry = { key: b.key, kind: b.kind, status: "ok", cards: 0, capped: false, duplicates: 0, error: null };
    lookups.push(entry);
    try {
      const found = await guarded(client, async () => {
        if (!(await tableExists(client, b.key))) return null;
        return (await client.query(b.sql, [limit])).rows;
      });
      if (found === null) {
        entry.status = "skipped";
        continue;
      }
      entry.capped = found.length >= limit;
      for (const r of found) {
        const card = b.card(r);
        // Two records that would write the same ref would overwrite each other
        // on every pass, and be embedded again every time. The newest keeps it.
        if (seen.has(card.ref)) {
          entry.duplicates += 1;
          continue;
        }
        seen.add(card.ref);
        cards.push(card);
        entry.cards += 1;
      }
    } catch (err) {
      entry.status = "failed";
      entry.error = err && err.message ? err.message : String(err);
      logger.error({ err, lookup: b.key, kind: b.kind }, "[ai-memory] a card lookup failed; the others carried on");
      // A lookup that reads a column that is not there needs a code fix, so it
      // goes to the Faults list as well as the log (one fault per lookup).
      captureIfOurs(err, { origin: "worker", route: `ai-memory/lookup/${b.key}` });
    }
  }
  return { cards, lookups };
}

module.exports = { buildEntityCards, BUILDERS, KINDS, RETIRED_KINDS, DEFAULT_LIMIT };
