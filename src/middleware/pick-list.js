/**
 * Pick-lists: a form can always load the dropdowns it needs.
 *
 * ── THE TRAP THIS CLOSES (08/12/2026) ─────────────────────────────────────────
 *
 * Every reference list is owned by the screen that MANAGES it, and its list
 * route used to demand that screen's `view` grant. So a person with Work on
 * Clients but No Access on Currencies opened the client form and got a currency
 * dropdown that was empty, or refused, with nothing to say why. The same held
 * for the corporate entity picker on a dozen forms, the dictionary line picker
 * on a quotation, the carrier picker on an operation file, the VAT code on a
 * costing line. A pick-list is not the module: being allowed to fill in a form
 * has to include being allowed to choose from its lists.
 *
 * ── WHAT A NON-HOLDER GETS ────────────────────────────────────────────────────
 *
 * A caller who holds the managing module's `view` grant is treated exactly as
 * `requirePermission(module, "view")` treats them: the full rows, the same
 * scope assignment, nothing else changed. Every OTHER signed-in staff member
 * reaches the same handler, but each row of the answer is cut down to the
 * fields named in PICK_LISTS below before it leaves the server: the code, the
 * name, whether it is active, and the few flags a form computes on.
 *
 * The cut is made on the RESPONSE, from an allow-list, not by asking each
 * repository to select less. A column added to a list query later does not
 * reach a non-holder until somebody adds it here, in a file whose whole job is
 * to be reviewed for exactly that.
 *
 * ── WHAT STAYS GATED ──────────────────────────────────────────────────────────
 *
 * Only the LIST reads named in each entry's `routes` carry this gate. The
 * managing screen's own routes (its 360, its rates and their history, usage
 * counts, imports, every write) keep `requirePermission`. Prices are left out
 * of the dictionary's picker shape on purpose: the standard rate is an Expense
 * Rates figure, and a role that should quote list prices is given View on the
 * Dictionary rather than having prices leak through a dropdown.
 *
 * The menu, ⌘K, badges and links are unaffected (PR #769): a module a person
 * lacks stays hidden everywhere. This only decides what a dropdown inside a
 * form they CAN open is allowed to show.
 *
 * ── STAFF ONLY ───────────────────────────────────────────────────────────────
 *
 * "Signed in" means a staff login: every router carrying this gate runs
 * `authMiddleware` first, which refuses any token that is not a staff access
 * token (`typ` must be "access", so a portal token, `typ: "portal"`, is a 401)
 * and resolves `sub` against `app_user` only (a portal_user id is not there,
 * so it is a 401 too). External accounts never reach this function; the test
 * pins both refusals and that each pick-list route sits behind the middleware.
 *
 * ── A REFUSAL IS NEVER AN EMPTY LIST ─────────────────────────────────────────
 *
 * An answer that is not a list (or a single row) is not quietly turned into
 * `[]`: errors pass through untouched with their own status, and a success
 * body of a shape this file does not recognise fails with PICK_LIST_SHAPE, so
 * a handler that changes shape is caught by its test rather than served as
 * "nothing to pick".
 */
"use strict";

const { AppError } = require("../utils/errors");
const identityCache = require("../shared/cache/identity-cache");
const metrics = require("../shared/observability/metrics");

/**
 * The `permission` column `view` maps to in rbac.js's ACTION_COLUMN. Written
 * out rather than imported so a test that mocks rbac.js (several do, with only
 * the functions they need) can still load the routes; pick-list.test.js fails
 * if the two ever disagree.
 */
const VIEW_COLUMN = "can_read";

/** The financial dictionary line, as a line picker needs it. No price, no
 *  posting accounts, no tax mapping: those belong to the Dictionary screen. */
const DICT_LINE = [
  "dictionary_item_id", "code", "label_fr", "label_en", "description",
  "direction", "category", "subcategory", "unit_of_measure", "applicability_mode",
  "currency", "is_disbursement", "is_billable", "varies_by_equipment",
  "disbursement_vat_transparent", "requires_justification", "receipt_requirement",
  "pricing_mode", "shipping_line", "provider_kind", "proof_source", "service_type_key",
  "client_heading_ref_id", "client_heading_code", "client_heading_fr", "client_heading_en",
  "sibling_group", "mode", "group_label_en", "group_label_fr", "score", "is_active",
];

/**
 * Every pick-list, the module that manages it, the routes it is mounted on and
 * the fields a non-holder receives. Adding an entry, or a field to one, is a
 * deliberate and reviewable edit: tests/unit/pick-list.test.js fails on an
 * entry whose routes are not mounted with it, and on a route that mounts a
 * name not listed here.
 *
 * `shape` is a list of field names; `{ key: shape }` keeps a nested array (or
 * object) and cuts each of its rows the same way.
 *
 * `query`, when present, narrows the filters a non-holder may pass, so the
 * picker cannot be used to ask a question the module's own screen answers.
 *
 * `read`, when present, is the assistant's look-up of the same rows: a field of
 * a card it prepares is a form's field, and chooses under the same rule
 * (`openToForms`, assistant.service `options`).
 */
const PICK_LISTS = Object.freeze({
  currencies: {
    module: "MOD-08",
    routes: ["GET /currencies"],
    read: "list_currencies",
    shape: ["code", "name", "symbol", "decimals", "is_base", "is_active"],
    // Usage counts are the Currencies screen's figures, not a picker's.
    query: (q) => { delete q.usage; },
  },
  "dictionary-lines": {
    module: "MOD-05",
    routes: ["GET /financial-dictionary", "GET /financial-dictionary/search"],
    read: "list_dictionary_items",
    shape: [...DICT_LINE, { siblings: DICT_LINE }],
  },
  "dictionary-siblings": {
    module: "MOD-05",
    routes: ["GET /financial-dictionary/siblings"],
    shape: ["dictionary_item_id", "direction", "mode", "sibling_group", { siblings: DICT_LINE }],
  },
  "dictionary-refs": {
    module: "MOD-84",
    routes: ["GET /financial-dictionary/refs"],
    // `extra` is the structured facts a form computes on (a container type's
    // TEU and size, a customs regime's CAMCIS code and when to use it): configuration.
    shape: ["ref_id", "kind", "code", "name_fr", "name_en", "extra", "sort_order", "is_system", "is_active"],
  },
  accounts: {
    module: "MOD-06",
    routes: ["GET /chart-of-accounts"],
    read: "list_accounts",
    // The Financial Dictionary's posting section picks a debit and a credit
    // account (services audit FD-06): a role that edits the dictionary without
    // Chart of Accounts got an empty picker. The code, the names, the class
    // and whether it can be posted to; balances and settings stay on MOD-06.
    // A supplier's bill picks one too, and asks for the operations file where
    // the account is followed file by file (requires_analytic).
    shape: ["code", "label_fr", "label_en", "class", "parent_code", "is_postable", "requires_analytic", "is_active"],
  },
  "tax-jurisdictions": {
    module: "MOD-07",
    routes: ["GET /tax-jurisdictions"],
    read: "list_tax_jurisdictions",
    shape: ["jurisdiction_id", "country_code", "name", "currency", "is_active"],
  },
  "tax-codes": {
    module: "MOD-07",
    routes: ["GET /tax-jurisdictions/:id/codes"],
    read: "list_tax_codes",
    // The rate is the law's, printed on every invoice; a VAT picker computes
    // with it. The posting accounts and bracket tables stay on the Tax Center.
    shape: [
      "tax_code_id", "jurisdiction_id", "code", "kind", "rate_percent", "base_rule",
      "applies_to", "recoverable", "effective_from", "effective_to",
    ],
  },
  "rate-providers": {
    module: "MOD-84",
    routes: ["GET /rate-providers"],
    read: "list_rate_providers",
    shape: ["rate_provider_id", "kind", "code", "name", "carrier_code", "country_code", "sort_order", "is_system", "is_active"],
  },
  entities: {
    module: "MOD-01",
    // The single read is the picker labelling the value a form already holds.
    routes: ["GET /entities", "GET /entities/:id"],
    read: "list_entities",
    shape: ["entity_id", "code", "legal_name", "trading_name", "name", "parent_entity_id", "registration_status", "is_active"],
  },
  "party-document-types": {
    module: "MOD-03",
    routes: ["GET /party-document-types"],
    shape: [
      "document_type_id", "code", "name", "applies_to", "requires_expiry", "requires_issuing_authority",
      "default_severity", "renewal_lead_days", "is_required", "required_for_activation",
      "exempt_outside_country", "is_system", "is_active",
    ],
  },
  "milestone-owners": {
    module: "MOD-31",
    routes: ["GET /milestone-owners"],
    shape: ["owner_id", "code", "name", "name_fr", "is_internal", "description", "sort_order", "is_system", "is_active"],
  },
  "service-types": {
    module: "MOD-79",
    routes: ["GET /service-types"],
    read: "list_service_types",
    shape: ["service_type_id", "key", "name_fr", "name_en", "territory", "transport_mode", "is_system", "is_active"],
  },
  users: {
    module: "MOD-67",
    routes: ["GET /users"],
    read: "list_users",
    // A colleague to pick: who they are, and nothing else. Not their email
    // (every picker labels a person by full_name, which is NOT NULL; email was
    // only ever a fallback that cannot fire), status, roles, sign-in history or
    // anything else the Users screen holds, and only ACTIVE logins, so the list
    // cannot be read as "who was switched off".
    shape: ["user_id", "full_name"],
    query: (q) => {
      for (const k of Object.keys(q)) if (!["q", "limit", "offset"].includes(k)) delete q[k];
      q.status = "ACTIVE";
    },
  },
});

/** Cut one row (or nested row) to `shape`. */
function cut(row, shape) {
  if (row === null || row === undefined) return row;
  if (typeof row !== "object" || Array.isArray(row)) {
    throw new AppError("PICK_LIST_SHAPE", "A pick-list row was not an object", 500);
  }
  const out = {};
  for (const field of shape) {
    if (typeof field === "string") {
      if (Object.prototype.hasOwnProperty.call(row, field)) out[field] = row[field];
      continue;
    }
    for (const [key, sub] of Object.entries(field)) {
      if (!Object.prototype.hasOwnProperty.call(row, key)) continue;
      const v = row[key];
      out[key] = Array.isArray(v) ? v.map((r) => cut(r, sub)) : cut(v, sub);
    }
  }
  return out;
}

/**
 * The response body a non-holder receives. `{ data: [...] }` and `{ data: {...} }`
 * are cut row by row; an error body passes through untouched so its status and
 * code reach the caller; anything else fails loudly rather than being guessed.
 */
function cutBody(body, shape) {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    if (Object.prototype.hasOwnProperty.call(body, "data")) {
      const { data } = body;
      return { data: Array.isArray(data) ? data.map((r) => cut(r, shape)) : cut(data, shape) };
    }
    if (Object.prototype.hasOwnProperty.call(body, "error")) return body;
  }
  if (Array.isArray(body)) return body.map((r) => cut(r, shape));
  throw new AppError("PICK_LIST_SHAPE", "A pick-list answer was not a list", 500);
}

const BY_READ = new Map(Object.values(PICK_LISTS).filter((spec) => spec.read).map((spec) => [spec.read, spec]));

/** The pick-list behind one of the assistant's look-ups, or null when only its module's people may choose from it. */
const openToForms = (read) => BY_READ.get(read) || null;

/**
 * The gate for a list read that forms also pick from. See the header.
 *
 * @param {keyof typeof PICK_LISTS} name
 */
function pickList(name) {
  const spec = PICK_LISTS[name];
  if (!spec) throw new Error(`pickList: "${name}" is not in PICK_LISTS`);

  async function pickListCheck(req, res, next) {
    if (!req.user) {
      throw new AppError("AUTH_REQUIRED", "Authentication required", 401);
    }
    // Same bypass as requirePermission, compared as strictly.
    if (req.user.is_ceo === true) {
      req.permission_scope = "all";
      req.scope_ids = null;
      return next();
    }
    if (!req.identityDb) {
      throw new AppError("NO_TENANT_CONTEXT", "tenantContext must run before pickList", 500);
    }

    const { grants, scopeIds } = await req.identityDb(async (client) => ({
      grants: await identityCache.getGrants(client, { role_ids: req.user.role_ids, module: spec.module }),
      scopeIds: await identityCache.getUserScopeClosure(client, req.user.user_id),
    }));
    req.scope_ids = scopeIds.length ? scopeIds : null;
    req.permission_scope = req.scope_ids ? "scoped" : "all";

    // A holder of the managing module: the list exactly as before.
    if (grants.some((g) => g[VIEW_COLUMN] === true)) return next();

    // Everyone else signed in: the picker's fields, and only those. In the
    // list's own order: "the last changed first" would tell the day the fields
    // leave out.
    req.pick_list = name;
    if (req.query) delete req.query.sort;
    if (spec.query && req.query) spec.query(req.query);
    metrics.inc("praxis_pick_list_reads_total", { list: name }, 1,
      "List reads answered with the picker fields, by list.");
    res.set("X-Praxis-Pick-List", name);
    const send = res.json.bind(res);
    res.json = (body) => send(cutBody(body, spec.shape));
    return next();
  }
  // Read by tests/unit/pick-list.test.js to prove each route mounts the list
  // it is declared under, and by scripts/check-api-contract.js for its tier.
  pickListCheck.pickList = name;
  return pickListCheck;
}

module.exports = { pickList, PICK_LISTS, openToForms, cutBody, VIEW_COLUMN };
