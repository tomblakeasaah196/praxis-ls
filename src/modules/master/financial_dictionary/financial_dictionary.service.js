"use strict";
const repo = require("./financial_dictionary.repo");
const events = require("./financial_dictionary.events");
const rules = require("./financial_dictionary.rules");
const importer = require("./financial_dictionary.import");
const { resolveContext } = require("../../../services/spreadsheet");
const { emitEvent, audit } = require("../../../shared/events/emit");
const currencyRepo = require("../currency/currency.repo");
const expenseRateService = require("../expense_rate/expense_rate.service");
const expenseRateRepo = require("../expense_rate/expense_rate.repo");
const erEvents = require("../expense_rate/expense_rate.events");
const { PARTY } = require("../party-accounting.service");
const { partyOwnSql } = require("../chart_of_accounts/rule-accounts.sql");
const { page } = require("../../../shared/db/query-helpers");
const crypto = require("crypto");
const { dictionarySibling, dictionaryPosting, lineMoney, standardList } = require("@praxis/shared");
const postingEngine = require("../../../services/ai/dictionary-posting/engine.service");
const { AppError } = require("../../../utils/errors");
const currencyService = require("../currency/currency.service");
const identityCache = require("../../../shared/cache/identity-cache");
const { companyToday } = require("../../../services/documents/numbering.service");

// The only columns a caller may write on dictionary_item. `code`, ids and the
// timestamps are server-owned; picking an explicit set (never spreading the
// whole row) is what keeps update from rewriting created_at or the PK.
//
// `default_price` is NOT here. Since 14120 an item's price is its standard
// expense rate (expense_rate/standard-rate.sql.js); `create` turns a price in
// the payload into that rate, and nothing writes the retired column again.
const ITEM_COLS = [
  "label_fr", "label_en", "description", "category", "direction", "subcategory",
  "unit_of_measure", "applicability_mode", "is_disbursement", "is_billable",
  "currency", "shipping_line", "provider_kind", "proof_source",
  "requires_justification", "receipt_requirement", "disbursement_vat_transparent",
  "pricing_mode", "is_active", "client_heading_ref_id",
];

const listItems = (c, q) => repo.listItems(c, q);
const listItemsPaged = (c, q) => repo.listItemsPaged(c, q);

/** A sibling as a picker receives it: the hit shape plus its mode. */
const asSibling = (r) => ({ ...r, mode: dictionarySibling.modeOf(r.direction) });

/** Group rows by sibling_group, each group ordered as the question offers it. */
function byGroup(rows) {
  const out = new Map();
  for (const r of rows) {
    if (!out.has(r.sibling_group)) out.set(r.sibling_group, []);
    out.get(r.sibling_group).push(asSibling(r));
  }
  for (const [k, v] of out) out.set(k, dictionarySibling.orderSiblings(v));
  return out;
}

/**
 * The shared finder. The ranking is the query's job (repo); this adds the
 * siblings (meeting 6, F2).
 *
 * A service the catalogue holds in several fulfilment modes — "Gate-Pass Fee"
 * (our own cost) and "Gate-Pass Fee — Client Account" (débours) — comes back
 * ONCE, at the rank of its best-matching row, carrying every mode in
 * `siblings` and its name without the suffix in `group_label_*`. The picker
 * then asks one question and the answer chooses the row. `group: false` (the
 * service-type mapping screen, which maps each row) or a `direction` filter (a
 * cash request only ever advances débours) returns the rows one by one, still
 * carrying their siblings.
 */
async function searchItems(c, q = {}) {
  const rows = await repo.searchItems(c, q);
  const groups = [...new Set(rows.map((r) => r.sibling_group).filter(Boolean))];
  const siblings = await repo.siblingsOfGroups(c, groups, { includeInactive: q.include_inactive === true });
  // A service with one mode left to bill, or to buy, asks no question about the others.
  const offered = (r) => (q.billed !== true || !lineMoney.neverBilled(r)) && (q.bought !== true || r.direction !== "REVENUE");
  const members = byGroup(siblings.filter(offered));
  const collapse = q.group !== false && !q.direction;
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const sibs = r.sibling_group ? members.get(r.sibling_group) || [] : [];
    const grouped = sibs.length > 1;
    if (collapse && grouped) {
      if (seen.has(r.sibling_group)) continue;
      seen.add(r.sibling_group);
    }
    out.push({
      ...asSibling(r),
      siblings: grouped ? sibs : [],
      group_label_en: grouped ? dictionarySibling.baseLabel(r.label_en) : null,
      group_label_fr: grouped ? dictionarySibling.baseLabel(r.label_fr) : null,
    });
  }
  return out;
}

/**
 * For each dictionary line, its mode and its siblings — what the line guard
 * reads to say "this is our own cost on a client-billed line" and to offer the
 * one-tap switch. `{ [id]: { mode, is_active, sibling_group, siblings } }`. A
 * retired line has the ones still offered, even when only one is left.
 */
async function siblingsFor(c, ids = []) {
  const uniq = [...new Set(ids.filter(Boolean))].slice(0, 200);
  const items = await repo.itemsWithGroup(c, uniq);
  const groups = [...new Set(items.map((i) => i.sibling_group).filter(Boolean))];
  const members = byGroup(await repo.siblingsOfGroups(c, groups));
  const out = {};
  for (const i of items) {
    const sibs = i.sibling_group ? members.get(i.sibling_group) || [] : [];
    out[i.dictionary_item_id] = {
      dictionary_item_id: i.dictionary_item_id,
      direction: i.direction,
      mode: dictionarySibling.modeOf(i.direction),
      is_active: i.is_active !== false,
      sibling_group: i.sibling_group || null,
      siblings: sibs.length > 1 || i.is_active === false ? sibs : [],
    };
  }
  return out;
}

/* ── The AI-suggested OHADA posting (meeting 6, F3 / F7 / F8) ─────────────── */

/**
 * Suggest the SYSCOHADA posting of a line from its label, category and
 * (when chosen) direction. Cache first, then a grounded call, else the
 * labelled local suggestion — see services/ai/dictionary-posting. Saves
 * nothing: the wizard pre-fills from it and a person saves.
 */
const suggestPosting = (c, data, actor = {}) =>
  postingEngine.suggest(c, data, { userId: actor.user_id || null });

/**
 * Audit where an AI-suggested posting came from and what the person did with
 * it (F3): accepted as suggested, or changed — and who. Provenance that does
 * not match the shared contract is dropped with a warning rather than failing
 * the save: it is the audit trail of a suggestion, not part of the line.
 */
async function auditSuggestion(c, { item, provenance, savedRules, actor }) {
  if (!provenance) return;
  const p = dictionaryPosting.provenance.safeParse(provenance);
  if (!p.success) return;
  const key = (r) => `${r.applies_context}|${r.debit_account || ""}|${r.credit_account || ""}`;
  const suggested = new Set(p.data.suggested_rules.map(key));
  const saved = new Set((savedRules || []).map(key));
  const accepted = suggested.size === saved.size && [...suggested].every((k) => saved.has(k)) && p.data.direction === item.direction;
  await audit(c, {
    actorUserId: actor.user_id || null,
    action: events.POSTING_SUGGESTED,
    moduleKey: events.MODULE,
    entityRef: `dict:${item.code}`,
    after: {
      source: p.data.source,
      model: p.data.model || null,
      cache_entry_id: p.data.cache_entry_id || null,
      confidence: p.data.confidence,
      checked: p.data.checked === true,
      outcome: accepted ? "accepted" : "changed",
      suggested: { direction: p.data.direction, rules: p.data.suggested_rules },
      saved: { direction: item.direction, rules: savedRules },
    },
  });
}

/* ── One review of the existing lines' postings (F8) ──────────────────────── */

/** Fresh grounded calls one review run may make; the rest use the cache or say so. */
const REVIEW_CALL_CAP = 250;

/** The last review run, with the lines whose posting differs from the suggestion. */
async function latestReview(c) {
  const { rows: [review] } = await c.query(
    "SELECT * FROM dictionary_posting_review ORDER BY started_at DESC LIMIT 1",
  );
  if (!review) return { review: null, lines: [] };
  const { rows: lines } = await c.query(
    `SELECT l.dictionary_item_id, l.outcome, l.reasons, l.suggestion, l.source, l.model, l.confidence, l.examined_at,
            di.code::text AS code, di.label_en, di.label_fr, di.direction, di.category
       FROM dictionary_posting_review_line l
       JOIN dictionary_item di ON di.dictionary_item_id = l.dictionary_item_id
      WHERE l.review_id = $1 AND l.outcome <> 'match'
      ORDER BY (l.outcome = 'mismatch') DESC, di.code`,
    [review.review_id],
  );
  return { review, lines };
}

/**
 * Start the review (or return the one already running). It runs in the worker
 * — `dictionary-posting-review` — and changes NOTHING: it lists the lines whose
 * posting differs from the suggestion, for a person to apply through the
 * ordinary edit.
 */
async function startReview(c, { actor = {}, enqueue }) {
  const { rows: [open] } = await c.query(
    `SELECT * FROM dictionary_posting_review
      WHERE status IN ('queued', 'running') AND started_at > now() - interval '6 hours'
      ORDER BY started_at DESC LIMIT 1`,
  );
  if (open) return { review: open, already_running: true };
  const { rows: [review] } = await c.query(
    `INSERT INTO dictionary_posting_review (started_by, total)
     VALUES ($1, (SELECT count(*) FROM dictionary_item WHERE is_active = true))
     RETURNING *`,
    [actor.user_id || null],
  );
  await audit(c, { actorUserId: actor.user_id || null, action: events.POSTING_REVIEW_STARTED, moduleKey: events.MODULE, entityRef: `dict_review:${review.review_id}`, after: review });
  await enqueue(review);
  return { review, already_running: false };
}

/** Why a line's posting differs from the suggestion, in one line each. Pure. */
function postingDifferences(item, current, suggestion) {
  const reasons = [];
  // The screen's own words for a direction: "Revenue", and not REVENUE.
  const words = (direction) => direction.charAt(0) + direction.slice(1).toLowerCase();
  if (suggestion.direction !== item.direction) reasons.push(`Direction: ${words(item.direction)} here, ${words(suggestion.direction)} suggested`);
  if (Boolean(suggestion.is_disbursement) !== Boolean(item.is_disbursement)) {
    reasons.push(suggestion.is_disbursement ? "Suggested as a disbursement (re-billed at cost, no VAT)" : "Suggested as not a disbursement");
  }
  const byCtx = new Map(current.map((r) => [r.applies_context, r]));
  for (const s of suggestion.rules) {
    const have = byCtx.get(s.applies_context);
    if (!have) {
      reasons.push(`${s.applies_context}: no rule here, suggested ${s.debit_account || s.mapping.debit.suggested} / ${s.credit_account || s.mapping.credit.suggested}`);
      continue;
    }
    if (s.debit_account && String(have.debit_account) !== String(s.debit_account)) reasons.push(`${s.applies_context}: debit ${have.debit_account} here, ${s.debit_account} suggested`);
    if (s.credit_account && String(have.credit_account) !== String(s.credit_account)) reasons.push(`${s.applies_context}: credit ${have.credit_account} here, ${s.credit_account} suggested`);
  }
  return reasons;
}

/**
 * The worker's half: examine every active line not yet examined in this run
 * (so a restarted job RESUMES rather than paying twice), cache first.
 */
async function runReview(c, reviewId) {
  const { rows: [review] } = await c.query("SELECT * FROM dictionary_posting_review WHERE review_id = $1", [reviewId]);
  if (!review || review.status === "done") return review || null;
  await c.query("UPDATE dictionary_posting_review SET status = 'running', error = NULL WHERE review_id = $1", [reviewId]);
  const callBudget = { left: Math.max(0, REVIEW_CALL_CAP - Number(review.fresh_calls || 0)) };
  try {
    const { rows: items } = await c.query(
      `SELECT di.dictionary_item_id, di.code::text AS code, di.label_fr, di.label_en, di.category, di.direction, di.is_disbursement, di.is_billable
         FROM dictionary_item di
        WHERE di.is_active = true
          AND NOT EXISTS (SELECT 1 FROM dictionary_posting_review_line l
                           WHERE l.review_id = $1 AND l.dictionary_item_id = di.dictionary_item_id)
        ORDER BY di.code`,
      [reviewId],
    );
    for (const item of items) {
      const before = callBudget.left;
      const sug = await postingEngine.suggest(
        c,
        { label_fr: item.label_fr, label_en: item.label_en, category: item.category, direction: item.direction, is_billable: item.is_billable === true },
        { userId: review.started_by, excludeId: item.dictionary_item_id, callBudget },
      );
      const current = await repo.listRules(c, item.dictionary_item_id);
      let outcome;
      let reasons;
      if (sug.source === "local") {
        // No web-grounded answer to compare with: said so, not called a mismatch.
        outcome = "no_suggestion";
        reasons = [sug.fallback_reason || "no web search answer"];
      } else {
        reasons = postingDifferences(item, current, sug);
        outcome = reasons.length ? "mismatch" : "match";
      }
      await c.query(
        `INSERT INTO dictionary_posting_review_line
           (review_id, dictionary_item_id, outcome, reasons, suggestion, source, model, cache_entry_id, confidence)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (review_id, dictionary_item_id) DO NOTHING`,
        [
          reviewId, item.dictionary_item_id, outcome, reasons,
          // Our structured posting only — never Google's text or links.
          JSON.stringify({ direction: sug.direction, is_disbursement: sug.is_disbursement, vat_treatment: sug.vat_treatment, rules: sug.rules.map(({ mapping: _m, ...r }) => r), generic: sug.generic }),
          sug.source, sug.model, sug.cache_entry_id, sug.confidence,
        ],
      );
      await c.query(
        `UPDATE dictionary_posting_review
            SET examined = examined + 1,
                mismatches = mismatches + $2,
                fresh_calls = fresh_calls + $3
          WHERE review_id = $1`,
        [reviewId, outcome === "mismatch" ? 1 : 0, before - callBudget.left],
      );
    }
    await c.query("UPDATE dictionary_posting_review SET status = 'done', finished_at = now() WHERE review_id = $1", [reviewId]);
  } catch (err) {
    await c.query("UPDATE dictionary_posting_review SET status = 'failed', error = $2 WHERE review_id = $1", [reviewId, String(err.message || err).slice(0, 500)]);
    throw err;
  }
  const { rows: [done] } = await c.query("SELECT * FROM dictionary_posting_review WHERE review_id = $1", [reviewId]);
  return done;
}

/** The lines 14342 could not pair, for a person to link or confirm. */
const unpairedLines = (c) => repo.unpairedLines(c);

/**
 * Link a line to another line's service, or confirm it stands alone — the
 * person's answer to "Lines to pair".
 *
 * A group holds ONE row per mode: linking a second débours row to a group that
 * already has one is refused, because the picker could not say which of the two
 * "Billed to the client at cost" means.
 */
async function linkSibling(c, { id, linkTo = null, standsAlone = false, actor = {} }) {
  const item = await repo.getItemRow(c, id);
  if (!item) return null;
  const userId = actor.user_id || null;
  await c.query("BEGIN");
  try {
    let after;
    if (standsAlone) {
      const old = item.sibling_group;
      await repo.setSiblingGroup(c, [id], null, userId);
      await repo.dissolveSingleton(c, old);
      after = { sibling_group: null, stands_alone: true };
    } else {
      if (!linkTo || linkTo === id) throw new AppError("VALIDATION_ERROR", "Pick the other line of the same service to link to.", 422);
      const target = await repo.getItemRow(c, linkTo);
      if (!target) throw new AppError("NOT_FOUND", "The line to link to was not found", 404);
      const group = target.sibling_group || item.sibling_group || crypto.randomUUID();
      const { rows: clash } = await c.query(
        "SELECT code FROM dictionary_item WHERE sibling_group = $1 AND direction = $2 AND dictionary_item_id <> $3 LIMIT 1",
        [group, item.direction, id],
      );
      if (clash[0] || (target.direction === item.direction)) {
        const answer = dictionarySibling.answerFor(dictionarySibling.modeOf(item.direction), "en");
        throw new AppError(
          "SIBLING_MODE_TAKEN",
          `That service already has a line "${answer}"${clash[0] ? ` (${clash[0].code})` : ""}. A service holds one line per way it is charged.`,
          409,
        );
      }
      const old = item.sibling_group;
      await repo.setSiblingGroup(c, [id, linkTo], group, userId);
      if (old && old !== group) await repo.dissolveSingleton(c, old);
      after = { sibling_group: group, linked_to: target.code };
    }
    await audit(c, {
      actorUserId: userId, action: events.SIBLING_LINKED, moduleKey: events.MODULE, entityRef: `dict:${item.code}`,
      before: { sibling_group: item.sibling_group || null }, after,
    });
    await c.query("COMMIT");
  } catch (err) { await c.query("ROLLBACK"); throw err; }
  return (await siblingsFor(c, [id]))[id];
}

async function get(c, id) {
  const item = await repo.getItem(c, id);
  if (!item) return null;
  item.posting_rules = await repo.listRules(c, id);
  item.service_tiers = await repo.listTiers(c, id);
  return item;
}

/** Item + rules + tiers + usage + a compliance summary — the 360 payload. */
async function dossier(c, id) {
  const item = await get(c, id);
  if (!item) return null;
  const usage = await repo.usageCounts(c, id);
  const compliance = {
    requires_justification: !!item.requires_justification,
    receipt_requirement: item.receipt_requirement,
    proof_source: item.proof_source || null,
    is_disbursement: !!item.is_disbursement,
    disbursement_vat_transparent: !!item.disbursement_vat_transparent,
    // A billable item that always needs a receipt but names no valid source is
    // the onboarding gap the 360 should surface (not a hard failure).
    needs_attention: rules.needsAttention(item),
  };
  return { item, posting_rules: item.posting_rules, service_tiers: item.service_tiers, usage, compliance };
}

/**
 * One page of the rows behind one of the 360's usage tiles — the drill-in the
 * tile opens. `{ rows, total }`, or null when the item does not exist.
 *
 * `invoiceTypes` narrows the invoices drill to the kinds the viewer may open
 * (the controller resolves it from their grants); the other kinds are gated
 * whole, before this is called.
 */
async function listUsage(c, id, kind, q = {}, { invoiceTypes = [] } = {}) {
  const item = await repo.getItemRow(c, id);
  if (!item) return null;
  const out = await repo.usageRows(c, id, kind, q, { invoiceTypes });
  if (kind !== "rates") return out;
  // In force / superseded by the SAME rule the Cost & evolution tab uses.
  const today = await companyToday(c);
  return {
    ...out,
    rows: out.rows.map((r) => ({ ...r, rate: Number(r.rate), ...rules.rateState(r, today) })),
  };
}

function pickItem(src) {
  const out = {};
  for (const k of ITEM_COLS) if (src[k] !== undefined) out[k] = src[k];
  return out;
}

// A débours line always carries the débours flag; the code letter follows the
// direction — one source of truth for both (financial_dictionary.rules).
function normalise(data) {
  const direction = data.direction || "EXPENSE";
  const itemData = pickItem(data);
  itemData.direction = direction;
  itemData.is_disbursement = rules.resolveDisbursement(direction, data.is_disbursement);
  // English is Title Case on every save, as 90995 left the catalogue. French
  // is kept as typed: French is never title-cased (CLAUDE.md rule six), and the
  // seeded French names are sentence case since services audit X-04 (D3), so
  // re-casing them on the next edit would undo that.
  if (itemData.label_en !== undefined) itemData.label_en = rules.titleCase(itemData.label_en, "en");
  return { itemData, posting_rules: data.posting_rules || [], service_tiers: data.service_tiers || [] };
}

/**
 * `currency` is the company's base currency (services audit X-06), and a line
 * that does not say whether it is billable is billable when it has a Sale rule
 * (FD-01, D4): the old default of "billable" is how 22 own-cost lines came to
 * be billable with nothing to invoice them through.
 */
function withCreateDefaults(item, { currency, isBillable } = {}) {
  return {
    applicability_mode: "ANY_OPERATIONS",
    receipt_requirement: "NOT_REQUIRED",
    currency: currency || "XAF",
    is_billable: isBillable === undefined ? true : isBillable,
    is_active: true,
    requires_justification: false,
    disbursement_vat_transparent: true,
    pricing_mode: "FLAT",
    ...item,
  };
}

function ruleRow(r, itemId, itemDisbursement) {
  return {
    dictionary_item_id: itemId,
    applies_context: r.applies_context,
    debit_account: r.debit_account || null,
    credit_account: r.credit_account || null,
    tax_code_id: r.tax_code_id || null,
    is_disbursement: r.is_disbursement ?? itemDisbursement,
  };
}

const isUniqueViolation = (err) => err && err.code === "23505";

/** A line's services as the audit trail and a comparison read them. */
const servicesOf = (tiers) =>
  tiers
    .map((t) => ({ service: t.service_key, tier: t.tier, sort_order: t.sort_order }))
    .sort((a, b) => String(a.service).localeCompare(String(b.service)));

/**
 * Save a line's whole list of services inside the caller's transaction, and say
 * what it was and what it is now: a service taken off a line stops Suggest
 * Charges offering it, so it is recorded, never silent (E2E-67).
 */
async function saveServices(c, id, tiers) {
  const before = servicesOf(await repo.listTiers(c, id));
  await repo.saveTiers(c, id, tiers);
  await repo.syncServiceKey(c, id);
  const after = servicesOf(await repo.listTiers(c, id));
  return { before, after, changed: JSON.stringify(before) !== JSON.stringify(after) };
}

/**
 * `client_heading_ref_id` is a plain uuid (14130 — no FK on an existing table,
 * the 13791 rule), so the rule the FK would have enforced lives here: it must
 * name an ACTIVE row of the CLIENT_HEADING registry, or be empty.
 */
async function assertClientHeading(c, refId) {
  if (refId === undefined || refId === null) return;
  const { rows } = await c.query(
    "SELECT 1 FROM dictionary_ref WHERE ref_id = $1 AND kind = 'CLIENT_HEADING' AND is_active = true",
    [refId],
  );
  if (!rows[0]) throw new AppError("CLIENT_HEADING_RETIRED", "That client heading is no longer in use. Pick another heading, or leave it empty.", 422);
}

/**
 * The provider kind is one of the company's own (Operating Standards,
 * PROVIDER_KIND), not four fixed values: a kind added there is savable on a
 * line (services audit FD-03). A kind the line already carries is kept even
 * if it was retired since, so an edit of something else still saves.
 */
async function assertProviderKind(c, kind, current = null) {
  if (kind === undefined || kind === null || kind === "" || kind === current) return;
  const { rows } = await c.query(
    "SELECT 1 FROM dictionary_ref WHERE kind = 'PROVIDER_KIND' AND code = $1 AND is_active = true",
    [kind],
  );
  if (!rows[0]) throw new AppError("PROVIDER_KIND_UNKNOWN", "That provider kind is not in your list. Add it in Operating Standards first.", 422);
}

/**
 * Every rule passes the shared checks (both accounts, one rule per context, a
 * Sale rule on a billable line), and every account it names can be posted to
 * (services audit FD-01, FD-02, FD-13). A heading such as 706 cannot: the
 * ledger refuses a line on it at posting time, in another module, much later.
 * The client and supplier control accounts are allowed whatever their flag,
 * as on the import (repo.postableAccounts); one party's own account is not
 * (E2E-65), unless `itemId` already names it, so an old line still saves.
 */
async function assertPostingRules(c, { isBillable, rules: postingRules, itemId = null }) {
  const problems = dictionaryPosting.postingProblems({ is_billable: isBillable, posting_rules: postingRules });
  if (problems.length) throw new AppError("POSTING_RULES_INVALID", problems[0], 422);
  const codes = [...new Set(postingRules.flatMap((r) => [r.debit_account, r.credit_account]).map(String))];
  const control = Object.values(PARTY).map((p) => p.parent);
  const { rows } = await c.query(
    `SELECT coa.code, ${partyOwnSql("coa")} AS party_own FROM chart_of_accounts coa
      WHERE coa.code = ANY($1::text[]) AND (coa.is_postable = true OR coa.code = ANY($2::text[]))
        AND coa.is_active IS DISTINCT FROM false`,
    [codes, control],
  );
  const ok = new Set(rows.map((r) => String(r.code)));
  const bad = codes.find((code) => !ok.has(code));
  if (bad) {
    throw new AppError("ACCOUNT_NOT_POSTABLE", `Account ${bad} cannot be posted to: it is a heading or is not in your chart of accounts. Pick an account under it.`, 422);
  }
  const owned = rows.filter((r) => r.party_own).map((r) => String(r.code));
  if (!owned.length) return;
  const onFile = new Set(itemId ? (await repo.listRules(c, itemId)).flatMap((r) => [r.debit_account, r.credit_account]).map(String) : []);
  const taken = owned.find((code) => !onFile.has(code));
  if (taken) {
    throw new AppError(
      "ACCOUNT_OF_ONE_PARTY",
      `Account ${taken} belongs to one client or supplier, and this line is used for all of them. Choose the general account: 4111 for clients, 4011 for suppliers.`,
      422,
    );
  }
}

/** The tenant's base currency — what a rate is in unless someone says otherwise. */
async function baseCurrency(c) {
  return (await currencyRepo.getBaseCode(c)) || "XAF";
}

/**
 * Open (or supersede) ONE rate series inside the caller's transaction.
 *
 * The create wizard's price, a carrier's cell, the pencil and "apply to all
 * carriers" all write through here, and here writes through
 * expense_rate.service.openSeries: the ONE supersede path every rate write
 * shares (services audit ER-02), POST /expense-rates, the import and the AI
 * included. A rate saved again on its own start day replaces it; one that
 * starts later must be withdrawn first (decision D1). Returns
 * { before, row, replaced }.
 */
async function openRateSeries(c, item, data) {
  return expenseRateService.openSeries(c, item.dictionary_item_id, data);
}

async function create(c, { data, actor }) {
  const { itemData, posting_rules, service_tiers } = normalise(data);
  // The wizard's "Default price" step: kept on the payload for the form's sake,
  // stored as the item's STANDARD expense rate (no carrier, no container type),
  // opening today, in the same transaction as the item.
  const price = data.default_price === null || data.default_price === undefined ? null : Number(data.default_price);
  await assertClientHeading(c, itemData.client_heading_ref_id);
  await assertProviderKind(c, itemData.provider_kind);
  const isBillable = itemData.is_billable === undefined ? dictionaryPosting.billableDefault(posting_rules) : itemData.is_billable;
  await assertPostingRules(c, { isBillable, rules: posting_rules });
  const base = withCreateDefaults(itemData, { currency: await baseCurrency(c), isBillable });

  // Retry the whole transaction on the (rare) code collision — two creates for
  // the same direction can mint the same serial before either commits.
  for (let attempt = 0; attempt < 6; attempt++) {
    await c.query("BEGIN");
    try {
      const row = { ...base, code: await repo.nextCode(c, base.direction) };
      const item = await repo.createItem(c, row);
      for (const r of posting_rules) await repo.createRule(c, ruleRow(r, item.dictionary_item_id, item.is_disbursement));
      if (service_tiers.length) await saveServices(c, item.dictionary_item_id, service_tiers);
      if (price !== null) {
        const { row: rate } = await openRateSeries(c, item, { rate: price, currency: data.currency || null });
        await audit(c, { actorUserId: actor.user_id, action: events.RATE_SUPERSEDED, moduleKey: events.MODULE, entityRef: `dict:${item.code}`, before: null, after: rate });
      }
      await c.query("COMMIT");
      await emitEvent(c, { eventTypeKey: events.CREATED, moduleKey: events.MODULE, entityRef: `dict:${item.code}`, actorUserId: actor.user_id });
      await audit(c, { actorUserId: actor.user_id, action: events.CREATED, moduleKey: events.MODULE, entityRef: `dict:${item.code}`, after: item });
      await auditSuggestion(c, { item, provenance: data.posting_suggestion, savedRules: posting_rules, actor });
      return get(c, item.dictionary_item_id);
    } catch (err) {
      await c.query("ROLLBACK");
      if (isUniqueViolation(err) && attempt < 5) continue; // remint and retry
      throw err;
    }
  }
  throw new AppError("CODE_BUSY", "The line could not be given a code just now. Please save again.", 409);
}

async function update(c, { id, patch, actor }) {
  const before = await repo.getItemRow(c, id);
  if (!before) return null;
  const merged = { ...before, ...patch };
  const { itemData, posting_rules, service_tiers } = normalise(merged);
  const rulesSent = Array.isArray(patch.posting_rules);
  const tiersSent = Array.isArray(patch.service_tiers);
  // The rules are checked whenever they are sent (the form always sends them),
  // and the Sale rule whenever the line is or becomes billable: a patch that
  // only ticks Billable is checked against the rules on file (FD-01, D4).
  if (rulesSent) {
    await assertPostingRules(c, { isBillable: itemData.is_billable === true, rules: posting_rules, itemId: id });
  } else if (patch.is_billable === true && !before.is_billable) {
    if (!dictionaryPosting.hasSaleRule(await repo.listRules(c, id))) {
      throw new AppError("POSTING_RULES_INVALID", dictionaryPosting.RULE_MESSAGES.saleNeeded, 422);
    }
  }
  // An overhead is never on a service's list (service_type.setDictionaryTier
  // refuses one too). A line that becomes one leaves its services only when the
  // caller says so: an empty `service_tiers` sent with the change.
  if (itemData.applicability_mode === "NON_OPERATIONAL" && before.applicability_mode !== "NON_OPERATIONAL") {
    const kept = tiersSent ? service_tiers.length : (await repo.listTiers(c, id)).length;
    if (kept) {
      throw new AppError(
        "LINE_ON_SERVICES",
        kept === 1
          ? "This line is still offered on 1 service. Take it off that service before you make it an overhead."
          : `This line is still offered on ${kept} services. Take it off them before you make it an overhead.`,
        422,
      );
    }
  }

  // A direction change moves the item to the new letter's next free number and
  // frees the old one (meeting 5, 01:20:04). Before this, "Documentation fee"
  // moved from revenue to disbursement and kept its #R code — the letter and
  // the accounting said two different things.
  const recoded = itemData.direction && itemData.direction !== before.direction;
  // Only a heading that CHANGED is checked: a line under a heading retired
  // since must still save when someone edits its name (services audit FD-04).
  if (patch.client_heading_ref_id !== undefined && patch.client_heading_ref_id !== before.client_heading_ref_id) {
    await assertClientHeading(c, patch.client_heading_ref_id);
  }
  if (patch.provider_kind !== undefined) await assertProviderKind(c, patch.provider_kind, before.provider_kind);

  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const out = await updateOnce(c, { id, before, itemData, posting_rules, service_tiers, rulesSent, tiersSent, recoded, actor });
      if (patch.posting_suggestion && rulesSent) {
        await auditSuggestion(c, { item: { ...before, ...itemData, code: out.code }, provenance: patch.posting_suggestion, savedRules: posting_rules, actor });
      }
      return out;
    } catch (err) {
      // Two items re-lettered at once can mint the same serial; remint.
      if (recoded && isUniqueViolation(err) && attempt < 5) continue;
      throw err;
    }
  }
  throw new AppError("CODE_BUSY", "The line could not be given a code just now. Please save again.", 409);
}

async function updateOnce(c, { id, before, itemData, posting_rules, service_tiers, rulesSent, tiersSent, recoded, actor }) {
  await c.query("BEGIN");
  try {
    if (recoded) itemData.code = await repo.nextCode(c, itemData.direction);
    const row = await repo.updateItem(c, id, itemData);
    if (recoded) {
      await audit(c, {
        actorUserId: actor.user_id, action: events.RECODED, moduleKey: events.MODULE,
        entityRef: `dict:${row.code}`,
        before: { code: before.code, direction: before.direction },
        after: { code: row.code, direction: row.direction },
      });
    }
    if (rulesSent) {
      await repo.deleteRules(c, id);
      for (const r of posting_rules) await repo.createRule(c, ruleRow(r, id, row ? row.is_disbursement : before.is_disbursement));
    }
    const services = tiersSent ? await saveServices(c, id, service_tiers) : null;
    if (services && services.changed) {
      await audit(c, {
        actorUserId: actor.user_id, action: events.SERVICES_CHANGED, moduleKey: events.MODULE,
        entityRef: `dict:${row.code}`,
        before: { services: services.before }, after: { services: services.after },
      });
    }
    await emitEvent(c, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef: `dict:${row.code}`, actorUserId: actor.user_id });
    await audit(c, { actorUserId: actor.user_id, action: events.UPDATED, moduleKey: events.MODULE, entityRef: `dict:${row.code}`, before, after: row });
    await c.query("COMMIT");
    return get(c, id);
  } catch (err) { await c.query("ROLLBACK"); throw err; }
}

/* ═══════════════════ SPEND OVER A PERIOD (PR2 workstream 1) ═══════════════ */

/**
 * What this line cost us between two dates, through three lenses.
 *
 * The lenses are not three approximations of one number — they are three
 * different questions, and a dossier that showed only one would answer the
 * wrong one for two of its readers:
 *
 *   estimated   what a costing sheet SAID it would cost (the planner's number)
 *   committed   what has been promised to a third party — an open PO, an
 *               approved cash request (the treasurer's number)
 *   actual      what the ledger records as posted (the accountant's number)
 *
 * The HEADLINE is actual, because that is the only one that has happened. The
 * gap between committed and actual is the useful signal: money promised and not
 * yet posted is either work in flight or a document someone forgot to close.
 */
async function spend(c, id, q = {}, access = SPEND_ACCESS_ALL) {
  const item = await repo.getItem(c, id);
  if (!item) return null;
  const period = rules.normalisePeriod({ from: q.from, to: q.to, today: await companyToday(c) });
  const months = rules.monthKeys(period.from, period.to);
  // Sequential, NOT Promise.all. `req.tenantDb` hands every call in a request
  // the SAME pinned pooled client (middleware/tenant-context.js), and pg
  // serialises concurrent queries on one client through its internal queue —
  // so a Promise.all here would buy no parallelism at all while breaking the
  // invariant that file documents ("nothing runs req.tenantDb calls
  // concurrently"). Three awaits are three round trips either way.
  // Optionally one operations file only (meeting 5, 01:23:15 — "filter per
  // file, so you see everything spent on that file").
  const dossierId = q.dossier_id || null;
  const a = { ...SPEND_ACCESS_ALL, ...access };
  const base = await baseCurrency(c);
  const fx = fxCache(c, base);
  // Each lens only from the documents this reader may open (services audit
  // FD-10, D5): the same per-module gates the Usage tab applies. A lens the
  // reader cannot see is reported as hidden, never as a zero.
  const estimatedRows = a.costings ? await repo.spendEstimated(c, id, period.from, period.to, dossierId) : [];
  const committedRows = a.purchaseOrders || a.cashRequests
    ? await repo.spendCommitted(c, id, period.from, period.to, dossierId, { purchaseOrders: a.purchaseOrders, cashRequests: a.cashRequests })
    : [];
  const actual = a.actual ? await repo.spendActual(c, id, period.from, period.to, dossierId) : [];
  const estimated = await fx.groups(estimatedRows);
  const committed = await fx.groups(committedRows);
  const series = rules.spendSeries(months, { estimated: estimated.rows, committed: committed.rows, actual });
  const docTypes = spendDocTypes(a);
  const documents = q.include_documents === false || !docTypes.length
    ? []
    : await fx.documents(await repo.spendDocuments(c, id, period.from, period.to, 100, dossierId, docTypes));
  return {
    // Every amount below is in the company's base currency (D5): a document in
    // another currency is converted at the rate stored on it (costings and cash
    // requests carry theirs) or the dated company rate (purchase orders). One
    // with no rate to convert at is left out of the sums and counted in
    // `unconverted`, so the reader is told rather than handed a mixed total.
    item: { dictionary_item_id: item.dictionary_item_id, code: item.code, label_fr: item.label_fr, label_en: item.label_en, currency: base, direction: item.direction },
    currency: base,
    period,
    dossier_id: dossierId,
    months: series.months,
    totals: series.totals,
    hidden: SPEND_LENS_GATES.filter((g) => !g.open(a)).map((g) => g.lens),
    unconverted: { count: estimated.unconverted.count + committed.unconverted.count, currencies: [...new Set([...estimated.unconverted.currencies, ...committed.unconverted.currencies])] },
    documents,
  };
}

/** Every lens open, for a caller that has already checked the reader's grants. */
const SPEND_ACCESS_ALL = Object.freeze({ costings: true, purchaseOrders: true, cashRequests: true, actual: true });

/** Which lens each grant opens: a lens is shown when ANY of its sources is. */
const SPEND_LENS_GATES = [
  { lens: "estimated", open: (a) => a.costings },
  { lens: "committed", open: (a) => a.purchaseOrders || a.cashRequests },
  { lens: "actual", open: (a) => a.actual },
];

/** The document kinds a reader may list: the same grants as the sums. */
function spendDocTypes(a) {
  return [
    a.costings && "costing",
    a.purchaseOrders && "purchase_order",
    a.cashRequests && "cash_request",
    a.actual && "cost_entry",
  ].filter(Boolean);
}

/**
 * What a reader may see of an item's spend, from their grants: Costing
 * (MOD-46), Purchase Orders (MOD-60) and Cash Requests (MOD-49), the modules the
 * Usage tab gates on, and the ledger only with finance visibility (MOD-09, as
 * `canSeeFinancials`). For the AI read, which has the actor and not the request.
 */
async function spendAccessFor(c, actor = {}) {
  if (actor.is_ceo === true) return { ...SPEND_ACCESS_ALL };
  const roleIds = Array.isArray(actor.role_ids) ? actor.role_ids : [];
  const reads = async (moduleKey) => {
    if (!roleIds.length) return false;
    const grants = await identityCache.getGrants(c, { role_ids: roleIds, module: moduleKey });
    return grants.some((g) => g.can_read === true);
  };
  return {
    costings: await reads("MOD-46"),
    purchaseOrders: await reads("MOD-60"),
    cashRequests: await reads("MOD-49"),
    actual: await reads("MOD-09"),
  };
}

/**
 * Amounts into the base currency, one rate lookup per currency and month.
 * `exchange_rate_to_xaf` reads "1 <currency> = rate XAF", so it is used as is
 * when the base is XAF; anything else goes through the company's dated rate
 * (currency.service.rateFor, fixed parities included).
 */
function fxCache(c, base) {
  const cache = new Map();
  async function factor(currency, stored, date) {
    const cur = currency ? String(currency).toUpperCase() : base;
    if (cur === base) return 1;
    if (base === "XAF" && stored !== null && stored !== undefined && Number(stored) > 0) return Number(stored);
    const key = `${cur}|${String(date).slice(0, 7)}`;
    if (!cache.has(key)) {
      cache.set(key, await currencyService.rateFor(c, { base: cur, quote: base, date })
        .then((r) => Number(r.rate))
        .catch(() => null));
    }
    return cache.get(key);
  }
  const monthEnd = (month) => {
    const [y, m] = String(month).slice(0, 7).split("-").map(Number);
    return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  };
  return {
    /** Month groups (month, currency, rate, amount, count) into one row a month. */
    async groups(rows) {
      const byMonth = new Map();
      const unconverted = { count: 0, currencies: [] };
      for (const r of rows) {
        const month = String(r.month).slice(0, 7);
        const f = await factor(r.currency, r.rate, monthEnd(month));
        if (f === null) {
          unconverted.count += Number(r.count) || 0;
          if (!unconverted.currencies.includes(r.currency)) unconverted.currencies.push(r.currency);
          continue;
        }
        const hit = byMonth.get(month) || { month, amount: 0, count: 0 };
        hit.amount += (Number(r.amount) || 0) * f;
        hit.count += Number(r.count) || 0;
        byMonth.set(month, hit);
      }
      return { rows: [...byMonth.values()], unconverted };
    },
    /** Each document keeps its own amount and currency, plus `amount_base`. */
    async documents(rows) {
      const out = [];
      for (const r of rows) {
        const date = r.doc_date instanceof Date ? r.doc_date.toISOString().slice(0, 10) : String(r.doc_date).slice(0, 10);
        const f = await factor(r.currency, r.rate, date);
        out.push({ ...r, currency: r.currency || base, amount_base: f === null ? null : Math.round((Number(r.amount) || 0) * f * 100) / 100 });
      }
      return out;
    },
  };
}

/**
 * One page of the documents behind the Spend tab's tiles, and the true total.
 *
 * The window goes through the SAME `normalisePeriod` as `spend`, so a drill-in
 * opened from a tile lists the period that tile summed — a reversed or garbage
 * range is corrected the same way for both. `lens` NULL is every lens. The
 * reader's grants cut the documents exactly as they cut the sums.
 */
async function spendDocumentsPage(c, id, q = {}, access = SPEND_ACCESS_ALL) {
  const item = await repo.getItemRow(c, id);
  if (!item) return null;
  const period = rules.normalisePeriod({ from: q.from, to: q.to, today: await companyToday(c) });
  const { limit, offset } = page(q);
  const docTypes = spendDocTypes({ ...SPEND_ACCESS_ALL, ...access });
  if (!docTypes.length) return { rows: [], total: 0 };
  const r = await repo.spendDocumentsPage(c, id, period.from, period.to, {
    lens: q.lens || null,
    dossierId: q.dossier_id || null,
    limit,
    offset,
    docTypes,
  });
  const fx = fxCache(c, await baseCurrency(c));
  return { ...r, rows: await fx.documents(r.rows) };
}

/* ═══════════════════ COST EVOLUTION (PR2 workstream 2) ════════════════════ */

/**
 * The effective-dated rate history behind an item, plus its trend.
 *
 * Grouped into SERIES — one per (provider, shipping line, variant) — because a
 * single item genuinely has several concurrent rates (a 20ft and a 40ft
 * container price are both current, and neither supersedes the other), and a
 * timeline that interleaved them would render a sawtooth that means nothing.
 */
async function rateEvolution(c, id, q = {}) {
  const item = await repo.getItem(c, id);
  if (!item) return null;
  const asOf = q.as_of || (await companyToday(c));
  const timeline = rules.rateTimeline(await repo.rateHistory(c, id), asOf);
  // A rate is in the company's base currency unless it names another
  // (services audit X-06): never a hard-coded XAF.
  const base = (await expenseRateService.baseCurrency(c)) || null;
  const groups = new Map();
  for (const r of timeline) {
    const key = [r.rate_provider_id || "", r.container_type_ref_id || ""].join("|");
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        rate_provider_id: r.rate_provider_id || null,
        provider_kind: r.provider_kind_resolved || r.provider_kind || null,
        provider_name: r.provider_name || null,
        container_type_ref_id: r.container_type_ref_id || null,
        container_type_code: r.container_type_code || null,
        container_type_name: r.container_type_name || null,
        container_type_name_fr: r.container_type_name_fr || null,
        currency: r.currency || base || item.currency || null,
        points: [],
      });
    }
    groups.get(key).points.push(r);
  }
  const series = [...groups.values()].map((g) => ({
    ...g,
    current: rules.currentPoint(g.points),
    // The next rate set to start, so a screen can say "From 01/01/2027: X"
    // rather than keep showing today's figure as if nothing were set (ER-05).
    upcoming: rules.upcomingPoint(g.points, asOf),
    trend: rules.rateTrend(g.points),
  }));
  return {
    item: { dictionary_item_id: item.dictionary_item_id, code: item.code, label_fr: item.label_fr, label_en: item.label_en, currency: item.currency || base || null, provider_kind: item.provider_kind || null },
    series,
    // Overall movement across every point, for the headline pill.
    trend: rules.rateTrend(timeline),
  };
}

/**
 * Amend a rate the ONLY way an effective-dated series may be amended: expire the
 * open row the day before the new one opens, and insert the new one — never
 * edit history in place.
 *
 * This is the tax-jurisdiction discipline (tax_jurisdiction.service.supersedeCode)
 * applied to expense_rate, and it is copied deliberately rather than
 * generalised: the two tables have different keys, and the shared thing worth
 * keeping identical is the TRANSACTION BOUNDARY. Expiring the old row in one
 * transaction and inserting the new one in another leaves a window with no
 * effective rate — which for tax codes meant every invoice from that date
 * failed to post until someone noticed by hand. Expire and replace are one unit
 * here for exactly the same reason.
 */
async function supersedeRate(c, { id, data, actor }) {
  const item = await repo.getItem(c, id);
  if (!item) return null;
  await c.query("BEGIN");
  try {
    const { before, row, replaced } = await openRateSeries(c, item, data);
    await emitEvent(c, { eventTypeKey: events.RATE_SUPERSEDED, moduleKey: events.MODULE, entityRef: `dict:${item.code}`, actorUserId: actor.user_id || null });
    // A same-day correction is recorded as what it is, a replacement, with the
    // figure it replaced (decision D1).
    await audit(c, { actorUserId: actor.user_id || null, action: replaced ? erEvents.REPLACED : events.RATE_SUPERSEDED, moduleKey: replaced ? erEvents.MODULE : events.MODULE, entityRef: replaced ? `expense_rate:${row.expense_rate_id}` : `dict:${item.code}`, before, after: row, partOf: `dict:${item.code}` });
    await c.query("COMMIT");
    return rateEvolution(c, id);
  } catch (err) { await c.query("ROLLBACK"); throw err; }
}

/**
 * Withdraw a rate that has not started yet (decision D1): it is deleted and the
 * rate it closed is open again. A rate in force is never withdrawn. MOD-10
 * edit, as every rate write.
 */
async function withdrawRate(c, { id, rateId, actor }) {
  const item = await repo.getItem(c, id);
  if (!item) return null;
  const rate = await expenseRateRepo.get(c, rateId);
  if (!rate || rate.dictionary_item_id !== item.dictionary_item_id) {
    throw new AppError("NOT_FOUND", "Expense rate not found", 404);
  }
  await c.query("BEGIN");
  try {
    const { before, reopened } = await expenseRateService.withdrawCore(c, rate);
    await audit(c, { actorUserId: actor.user_id || null, action: erEvents.WITHDRAWN, moduleKey: erEvents.MODULE, entityRef: `expense_rate:${rateId}`, before, after: reopened, partOf: `dict:${item.code}` });
    await c.query("COMMIT");
    return rateEvolution(c, id);
  } catch (err) { await c.query("ROLLBACK"); throw err; }
}

/**
 * One rate, written for many carriers at once (meeting 5, 01:07:48).
 *
 * Documentation fees and most shipping-line charges are near-identical across
 * lines, and setting MSC, Maersk, CMA CGM… one cell at a time is how a tariff
 * change gets half-applied. The screen offers every active carrier of the tab's
 * kind, all ticked, and the person unticks the exceptions; the ids that arrive
 * here are the ones left ticked.
 *
 * ALL OR NOTHING. Each carrier's series is superseded with the same expire-
 * then-insert as a single cell, inside ONE transaction: a rate that applied to
 * four lines of six because the fifth already had a later-dated rate is worse
 * than a clear refusal naming the carrier that blocked it.
 */
async function applyRateToProviders(c, { id, data, actor }) {
  const item = await repo.getItem(c, id);
  if (!item) return null;
  const ids = [...new Set(data.rate_provider_ids || [])];
  if (!ids.length) throw new AppError("NO_CARRIER", "Tick at least one carrier.", 422);
  const { rows: providers } = await c.query(
    "SELECT rate_provider_id, name FROM rate_provider WHERE rate_provider_id = ANY($1::uuid[])",
    [ids],
  );
  if (providers.length !== ids.length) throw new AppError("NOT_FOUND", "One or more of those carriers were not found.", 404);
  const nameOf = new Map(providers.map((p) => [p.rate_provider_id, p.name]));
  await c.query("BEGIN");
  try {
    const written = [];
    for (const providerId of ids) {
      try {
        const { before, row, replaced } = await openRateSeries(c, item, { ...data, rate_provider_id: providerId });
        await audit(c, { actorUserId: actor.user_id || null, action: replaced ? erEvents.REPLACED : events.RATE_SUPERSEDED, moduleKey: replaced ? erEvents.MODULE : events.MODULE, entityRef: replaced ? `expense_rate:${row.expense_rate_id}` : `dict:${item.code}`, before, after: row, partOf: `dict:${item.code}` });
        written.push(row);
      } catch (err) {
        if (err.status === 422) err.message = `${nameOf.get(providerId)}: ${err.message}`;
        throw err;
      }
    }
    await emitEvent(c, { eventTypeKey: events.RATE_SUPERSEDED, moduleKey: events.MODULE, entityRef: `dict:${item.code}`, actorUserId: actor.user_id || null });
    await c.query("COMMIT");
    return { applied: written.length, evolution: await rateEvolution(c, id) };
  } catch (err) { await c.query("ROLLBACK"); throw err; }
}

/* ═══════════════════ BULK EXCEL IMPORT (PR2 workstream 3) ═════════════════ */

/** Everything a row is validated against, read once per upload, not per row. */
async function importContext(c) {
  // Sequential for the same reason as spend() above: one pinned client, pg
  // serialises regardless. Six round trips ONCE per upload, not per row —
  // which is the optimisation that actually matters here (a 500-row sheet
  // validated row-by-row would be 1500 lookups against three small tables).
  const accounts = await repo.postableAccounts(c, {
    partyControl: Object.values(PARTY).map((p) => p.parent),
  });
  const taxCodes = await repo.taxCodeIndex(c);
  const serviceTypes = await repo.serviceTypeIndex(c);
  const subcategories = await repo.listRefs(c, "SUBCATEGORY");
  const units = await repo.listRefs(c, "UNIT");
  const proofSources = await repo.listRefs(c, "PROOF_SOURCE");
  const providerKinds = await repo.listRefs(c, "PROVIDER_KIND");
  const refs = { SUBCATEGORY: subcategories, UNIT: units, PROOF_SOURCE: proofSources, PROVIDER_KIND: providerKinds };
  const codes = (list) => new Set(list.map((r) => String(r.code).toUpperCase()));
  return {
    accounts, taxCodes, serviceTypes, refs,
    // The lookup shapes rules.validateImportRow wants. The company's own
    // reference lists and the names already used are checked too (FD-12).
    lookups: {
      accounts: new Set(accounts.map((a) => String(a.code))),
      taxCodes: new Map(taxCodes.map((t) => [String(t.code), t.tax_code_id])),
      serviceTypes: new Map(serviceTypes.map((s) => [String(s.key), s.service_type_id])),
      refs: { SUBCATEGORY: codes(subcategories), UNIT: codes(units), PROOF_SOURCE: codes(proofSources), PROVIDER_KIND: codes(providerKinds) },
      existingLabels: await repo.existingLabels(c),
    },
  };
}

/** The .xlsx a user downloads: enum dropdowns + this tenant's real references.
 *  Branded via resolveContext on the caller's connection. */
async function importTemplate(c, { lang = "en" } = {}) {
  const [ctx, context] = await Promise.all([
    importContext(c),
    resolveContext(c, { title: importer.WORDS[lang].title }),
  ]);
  return importer.buildTemplate({ accounts: ctx.accounts, taxCodes: ctx.taxCodes, serviceTypes: ctx.serviceTypes, refs: ctx.refs, context, lang });
}

/**
 * Parse + validate an upload. Writes NOTHING.
 *
 * A separate step from commit on purpose: the user sees exactly what will be
 * created, and what will not and why, BEFORE anything is minted. An importer
 * that validates and commits in one call has to choose between all-or-nothing
 * (400 good rows lost to one typo) and silent partial success (rows created
 * that the user never saw); showing the staging table first makes that a
 * decision rather than a policy.
 */
/** Fresh grounded calls one import may make (F8); further rows use the cache or the local suggestion. */
const IMPORT_CALL_CAP = 10;

async function importValidate(c, { buffer, actor = {} }) {
  const parsed = await importer.parseUpload(buffer);
  const ctx = await importContext(c);
  // A row without a posting is no longer rejected for that alone (meeting 6,
  // F8): it gets a suggestion here, and commit takes it only once the person
  // has accepted it in the preview.
  const { valid, rejected } = rules.partitionImport(parsed.rows, { ...ctx.lookups, allowMissingPosting: true });
  const callBudget = { left: IMPORT_CALL_CAP };
  for (const row of valid) {
    if (!row.data.needs_posting) continue;
    const sug = await postingEngine.suggest(
      c,
      { label_fr: row.data.label_fr, label_en: row.data.label_en, category: row.data.category, direction: row.data.direction, is_billable: row.data.is_billable === true },
      { userId: actor.user_id || null, callBudget },
    );
    // An object-literal key, so the response-contract scan sees the field
    // the import preview reads (ImportStagingRow.ai_posting).
    Object.assign(row, { ai_posting: {
      source: sug.source,
      model: sug.model,
      cache_entry_id: sug.cache_entry_id,
      confidence: sug.confidence,
      check_needed: sug.check_needed,
      direction: sug.direction,
      rationale: sug.rationale,
      sources: sug.sources,
      search_suggestion_html: sug.search_suggestion_html,
      fallback_reason: sug.fallback_reason,
      rules: sug.rules.map(({ mapping, ...r }) => ({ ...r, mint: mapping.debit.how === "mint" || mapping.credit.how === "mint" ? { debit: mapping.debit.mint || null, credit: mapping.credit.mint || null } : null })),
      // A rule that needs an account created first cannot be accepted from
      // the preview: the person creates it in the wizard.
      acceptable: sug.rules.every((r) => r.debit_account && r.credit_account),
    } });
  }
  const needing = valid.filter((r) => r.data.needs_posting).length;
  return {
    sheet: parsed.sheet,
    parsed: parsed.rows.length,
    valid,
    rejected,
    summary: {
      total: parsed.rows.length, valid: valid.length, rejected: rejected.length, ai_suggested: needing,
      // Rows past the cap are counted for the preview to say so (FD-12), and
      // the template's sample row, if left in, was skipped.
      truncated: parsed.truncated || 0, max_rows: importer.MAX_ROWS, sample_skipped: parsed.sample_skipped || 0,
    },
  };
}

/**
 * Commit the valid rows. PARTIAL by design.
 *
 * Re-validates server-side rather than trusting the staging payload: the client
 * round-trip is a convenience, not a security boundary, and the tenant's
 * accounts could have changed between validate and commit.
 *
 * Each row is its own transaction — NOT one transaction for the batch. A
 * 400-row import that rolls back entirely because row 397 hit a code collision
 * is the failure mode partial commit exists to avoid, and the rows are
 * independent (an item is complete on its own). A row that fails at insert
 * joins `rejected` with the database's own reason and the user re-uploads the
 * error file.
 */
async function importCommit(c, { rows = [], actor, canPrice = true }) {
  const ctx = await importContext(c);
  const created = [];
  const rejected = [];
  // A price is a rate (MOD-10). A reader without it still imports the lines,
  // without their price, and is told how many (services audit FD-07); before,
  // one priced row refused the whole batch.
  let pricesDropped = 0;
  for (const entry of rows) {
    const rowNumber = entry.row || null;
    const check = rules.validateImportRow(entry.raw || entry.data || {}, { ...ctx.lookups, allowMissingPosting: true });
    if (!check.valid) { rejected.push({ row: rowNumber, reasons: check.reasons, raw: entry.raw || entry.data || {} }); continue; }
    const data = { ...check.data };
    if (data.needs_posting) {
      // Only a posting the person ACCEPTED in the preview is taken, and it is
      // re-checked against the tenant's accounts like any typed one.
      const accepted = entry.accept_posting && Array.isArray(entry.accept_posting.rules) ? entry.accept_posting.rules : null;
      if (!accepted) {
        rejected.push({ row: rowNumber, reasons: ["No posting: accept the suggested posting in the preview, or fill the accounts in the sheet"], raw: entry.raw || {} });
        continue;
      }
      const bad = accepted.filter((r) => !ctx.lookups.accounts.has(String(r.debit_account)) || !ctx.lookups.accounts.has(String(r.credit_account)));
      if (bad.length) {
        rejected.push({ row: rowNumber, reasons: bad.map((r) => `${r.applies_context}: accepted posting names an account that is not postable (${r.debit_account} / ${r.credit_account})`), raw: entry.raw || {} });
        continue;
      }
      data.posting_rules = accepted.map((r) => ({
        applies_context: r.applies_context,
        debit_account: String(r.debit_account),
        credit_account: String(r.credit_account),
        tax_code_id: r.tax_code_id || null,
        is_disbursement: r.is_disbursement,
      }));
      data.posting_suggestion = entry.accept_posting.provenance || null;
    }
    delete data.needs_posting;
    if (!canPrice && data.default_price !== undefined) { delete data.default_price; pricesDropped += 1; }
    try {
      const item = await create(c, { data, actor });
      created.push({ row: rowNumber, dictionary_item_id: item.dictionary_item_id, code: item.code, label_fr: item.label_fr });
      // A second row with the same name in this commit is a duplicate too.
      ctx.lookups.existingLabels.set(String(item.label_fr).toLowerCase(), item.code);
    } catch (err) {
      rejected.push({ row: rowNumber, reasons: [err.message || "could not be created"], raw: entry.raw || entry.data || {} });
    }
  }
  const summary = { attempted: rows.length, created: created.length, rejected: rejected.length, prices_dropped: pricesDropped };
  if (created.length) {
    // One event and one audit row for the BATCH, not per item — `create()` has
    // already emitted dictionary_item.created for each. A 400-row import that
    // also emitted 400 batch events would drown the feed it is meant to inform.
    await emitEvent(c, { eventTypeKey: events.IMPORTED, moduleKey: events.MODULE, entityRef: "dict:import", actorUserId: actor.user_id || null });
    await audit(c, { actorUserId: actor.user_id || null, action: events.IMPORTED, moduleKey: events.MODULE, entityRef: "dict:import", after: { ...summary, codes: created.map((r) => r.code) } });
  }
  return { created, rejected, summary };
}

/** The rejected rows as an .xlsx the user fixes and re-uploads. Branded like
 *  the template it answers, so the fix-and-reupload loop stays one product. */
async function importErrorFile(c, rejected, { lang = "en" } = {}) {
  const context = await resolveContext(c, { title: importer.WORDS[lang].rejectedTitle });
  return importer.buildErrorFile(rejected, context, { lang });
}

/* ── dictionary_ref: the lists every form picks from (Operating Standards, MOD-84) ── */
const listRefs = (c, kind, includeInactive) => repo.listRefs(c, kind, includeInactive);

/** The same, for the assistant: one list by its kind, refused in words when there is no such list. */
async function listStandards(c, { kind, include_inactive: all = false } = {}) {
  const wanted = String(kind || "").trim().toUpperCase();
  if (!standardList.KINDS.includes(wanted)) {
    throw new AppError("VALIDATION_ERROR", `Say which list: ${standardList.KINDS.join(", ")}.`, 422, { field: "kind" });
  }
  return repo.listRefs(c, wanted, all === true || all === "true");
}

async function createRef(c, { data, actor }) {
  const code = String(data.code).toUpperCase();
  let row;
  try {
    row = await repo.createRef(c, { ...data, code });
  } catch (e) {
    if (e.code === "23505") throw new AppError("EXISTS", `The code ${code} is already in this list. If it does not show, it was deactivated: activate it again.`, 409);
    throw e;
  }
  await audit(c, { actorUserId: actor.user_id, action: "dictionary_ref.created", moduleKey: events.STANDARDS, entityRef: `ref:${row.kind}:${row.code}`, after: row });
  return row;
}
async function updateRef(c, { id, patch, actor }) {
  const before = await repo.getRef(c, id);
  if (!before) return null;
  if (before.is_system && (patch.code || patch.kind)) throw new AppError("REF_SYSTEM_LOCKED", "The code of a built-in value cannot be changed.", 422);
  // The create path refuses a container type with no TEU or no size, and a patch
  // must not be the way back in. Checked here because only the row says its kind.
  const wrong = patch.extra === undefined ? [] : standardList.extraProblems(before.kind, patch.extra);
  if (wrong.length) throw new AppError("VALIDATION_ERROR", wrong[0].message, 422, { field: `extra.${wrong[0].field}` });
  if (before.is_system) {
    // The ICC names its terms, and a tonne weighs what it weighs: files, costings and papers count on both.
    const said = (k) => patch[k] !== undefined && (patch[k] || null) !== (before[k] || null);
    if (before.kind === "INCOTERM" && (said("name_fr") || said("name_en"))) throw new AppError("REF_SYSTEM_LOCKED", "The ICC names this Incoterm, so its name stays.", 422, { field: "name_fr" });
    if (before.kind === "WEIGHT_UNIT" && patch.extra && Number(patch.extra.kg) !== Number((before.extra || {}).kg)) throw new AppError("REF_SYSTEM_LOCKED", "What this unit weighs cannot be changed.", 422, { field: "extra.kg" });
  }
  const row = await repo.updateRef(c, id, patch);
  await audit(c, { actorUserId: actor.user_id, action: "dictionary_ref.updated", moduleKey: events.STANDARDS, entityRef: `ref:${before.kind}:${before.code}`, before, after: row });
  return row;
}

module.exports = {
  listItems, listItemsPaged, searchItems, siblingsFor, unpairedLines, linkSibling, suggestPosting,
  latestReview, startReview, runReview, postingDifferences,
  get, dossier, listUsage, create, update,
  spend, spendDocumentsPage, spendAccessFor, rateEvolution, supersedeRate, applyRateToProviders, withdrawRate,
  importTemplate, importValidate, importCommit, importErrorFile,
  listRefs, listStandards, createRef, updateRef,
};
