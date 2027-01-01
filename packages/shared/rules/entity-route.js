"use strict";
/**
 * entity_ref → the screen that shows it. One map, because BOTH sides need the
 * same answer and they need it at different moments.
 *
 * ── WHAT WAS BROKEN ────────────────────────────────────────────────────────
 *
 * A notification row carries `entity_ref` ("email_thread:39cb…") and nothing
 * else that points anywhere. The bell rendered each row as a button whose only
 * handler was `markRead`, so clicking a notification marked it read and left
 * the user exactly where they were — and on an already-read row the handler was
 * guarded off entirely, making it an inert button. The full inbox was the same:
 * a `DataList` with no `onRowClick`, on a component that has supported one all
 * along. Both surfaces knew WHAT happened and refused to say WHERE.
 *
 * The `url` that `notify()` has always accepted only ever reached web-push, was
 * never stored on the row, and five producers in the whole backend passed one —
 * so the in-app list could not have used it even if it wanted to.
 *
 * ── WHY THE MAP IS HERE AND NOT IN EITHER SIDE ─────────────────────────────
 *
 * The server needs it when the notification is WRITTEN, to stamp `link_url` on
 * the row and to aim the push. The client needs it when a row is DRAWN, because
 * every notification written before that column existed has a null `link_url`
 * and a perfectly good `entity_ref`. Two copies of a route table is two copies
 * that drift, and a drifted route does not throw — it matches `path="*"` and
 * redirects to the dashboard, which is indistinguishable from the dead click
 * this exists to fix.
 *
 * That is not hypothetical. Both hand-written deep links in the tree were
 * already wrong when this was added: `/costing/costings/<id>` (the route is
 * `costing/costing/:costingId`) and `/settings/notifications` (the route is
 * `/notifications`). Neither 404s. Both silently land on the Control Tower.
 * `notification-link.test.ts` now checks every path here against the real router.
 */

/**
 * Types with a detail route of their own — the id is addressable, so the link
 * opens the record itself. Keys are the `entity_ref` prefix.
 *
 * Verified against client/src/app/app.tsx by `notification-link.test.ts`, which
 * asserts every path emitted here is a route the router serves. A path added
 * here that the router does not serve fails that test rather than production.
 *
 * The values are DATA rather than builder functions.
 *
 * Both directions come out of this one shape. `build()` turns a ref into a path
 * for the notification writer; `parseUrl()` turns a path back into a ref for
 * anything that has to READ one — a link pasted into chat, or a `link_url` a
 * row already carries. Written as functions the first time, this table could
 * only answer the forward question, and the reverse direction would have needed
 * a second table of hand-written regexes beside it. Two copies of a route table
 * is two copies that drift — the exact failure this file exists to prevent — so
 * the pattern is declared once and both directions derive from it.
 *
 * Two shapes, because the router has two shapes:
 *   `prefix`  the id is the next path segment (`/sales/leads/<id>`)
 *   `path` + `query`  the record is query state on a list screen, because the
 *                     record opens in a panel ON that list
 *
 * The `prefix` form does NOT encode the id, exactly as the builders it replaced
 * did not: these ids are uuids generated here, and encoding a uuid changes
 * nothing while encoding a hand-written ref would change the URL a reader has
 * bookmarked. The `query` form does encode, as it always did.
 */
const DETAIL = {
  lead: { prefix: "/sales/leads/" },
  // A request opens on its company row (lean revamp, §5.6): the client route
  // resolves the request to `/sales/leads/<lead>?request=<id>`. An opportunity
  // became a request (14512 set `converted_opportunity_id` on every one), and
  // its route resolves the same way, so an old notification still opens the
  // deal it was about rather than the Leads list.
  quote_request: { prefix: "/sales/quote-requests/" },
  opportunity: { prefix: "/sales/opportunities/" },
  // A proposal became a quotation (14542 set `source_proposal_id` on each);
  // the app's /sales/proposals/:id resolves it and opens that quotation's
  // editor, so a notification written before the merge still opens it.
  proposal: { prefix: "/sales/proposals/" },
  // A message from the website (APP-51): its email and its alert open the message.
  contact_enquiry: { prefix: "/sales/enquiries/" },
  // A quotation opens in its editor (lean revamp PR 6, §3.4).
  quotation: { prefix: "/sales/quotations/" },
  dossier: { prefix: "/operations/files/" },
  transit_order: { prefix: "/operations/transit-orders/" },
  delivery_note: { prefix: "/operations/delivery-notes/" },
  costing: { prefix: "/costing/costing/" },
  cash_request: { prefix: "/payments/requests/" },
  // The records whose list opened them from `?focus=` before each had a page (APP-51).
  purchase_order: { prefix: "/procurement/purchase-orders/" },
  purchase_request: { prefix: "/procurement/purchase-requests/" },
  goods_received_note: { prefix: "/procurement/goods-received/" },
  supplier_invoice: { prefix: "/payments/payables/" },
  invoice: { prefix: "/billing/invoices/" },
  credit_note: { prefix: "/billing/credit-notes/" },
  // Its paper is approved there too (SIG-08).
  payment_receipt: { prefix: "/billing/receipts/" },
  // The supporting bills of an invoice (16041), by the invoice they are of.
  invoice_package: { prefix: "/billing/supporting-bills/" },
  corporate_entity: { prefix: "/master/corporate-entities/" },
  treasury_account: { prefix: "/master/treasury-accounts/" },
  // A candidate's own page (14760): an @mention, a booked interview and a
  // "documents received" notice all open the person, not the board.
  applicant: { prefix: "/hr/candidates/" },
  // A training session's own page (4 Dec 2026): a booking, a status change or
  // filed minutes open the session with its details and every participant.
  training: { prefix: "/hr/training/sessions/" },
  insight_article: { prefix: "/settings/website/articles/" },
  // Not a path segment: the inbox reads `?thread=` as its initial selection
  // (features/comms/inbox/index.tsx) and strips it afterwards, so a refresh
  // does not reopen it. This is the shape mail-notify has always sent.
  email_thread: { path: "/comms/mail", query: "thread" },
  // ENG-04: a costing request opens on the queue, its row highlighted. Its
  // deadline task and every notice about it link here.
  costing_request: { path: "/costing/requests", query: "focus" },
  // An Account Opening Form application (15620) opens over the Clients list.
  client_application: { path: "/master/clients", query: "application" },
  treasury_transfer: { prefix: "/treasury/transfers/" },
  asset: { prefix: "/accounting/assets/" },
  // A cash count (15550) opens on Reconciliation with its sheet open.
  cash_count: { path: "/treasury/reconciliation", query: "count" },
  // A loan or a bank credit (BIL-11) has a page of its own.
  debt_engagement: { prefix: "/treasury/financing/" },
  // Same shape: the Support & Feedback list (features/support/support-page.tsx)
  // reads `?ticket=` as its initial selection. The ticket row has no path of
  // its own — the thread is a modal on the list, like the mail inbox.
  support_ticket: { path: "/support", query: "ticket" },
  // Feature Feedback (platform 0149): a questionnaire Praxis sent opens over
  // the same list, from `?survey=`, and is then stripped like `?ticket=`.
  feature_survey: { path: "/support", query: "survey" },
  // Approved on their own page, where their approver signs them (SIG-08).
  bank_authorisation: { prefix: "/documents/BANK_AUTHORISATION/" },
  dunning_letter: { prefix: "/documents/DUNNING_LETTER/" },
  // The papers of what has already happened (SIG-08): their approver reads and
  // signs the page itself, whatever list the record is kept in.
  proforma_advance: { prefix: "/documents/PROFORMA_ADVANCE/" },
  deposit_invoice: { prefix: "/documents/DEPOSIT_INVOICE/" },
  goods_received: { prefix: "/documents/GOODS_RECEIVED/" },
  // On the page of the record itself since 01/2027 (APP-51): its approver reads
  // and answers there, with the paper behind View. `FORMER` knows the old address.
  grn: { prefix: "/wms/inbound/" },
  cycle_count_sheet: { prefix: "/wms/cycle-counts/" },
  trip_sheet: { prefix: "/fleet/dispatch/" },
  work_order: { prefix: "/fleet/work-orders/" },
  outbound: { prefix: "/wms/outbound/" },
  inventory: { prefix: "/wms/inventory/" },
  // My Workspace. The section is the canonical path; the record remains query
  // state because the task/event opens in a panel ON that section. The client
  // still accepts the legacy `?tab=` form through its compatibility adapter so
  // notifications written before this route change remain useful.
  // Discipline (tracker I-07): a case opens on its own page, whose address says
  // which of the two records it is (features/hr/discipline-case.tsx).
  hr_query: { prefix: "/hr/discipline/query-" },
  hr_sanction: { prefix: "/hr/discipline/sanction-" },
  hr_contract: { prefix: "/hr/contracts/" },
  sop_document: { prefix: "/hr/training/procedures/" },
  appraisal_review: { prefix: "/hr/appraisals/" },
  // A leave request opens on the Leave list, that request in view (`?request=`).
  leave_allowance: { path: "/hr/leave", query: "request" },
  // Ask to Read: the text it asks for, at its page, or who has read it for whoever asked.
  reading_request: { path: "/library/learning", query: "ask" },
  task: { path: "/workspace/tasks", query: "task" },
  calendar_event: { path: "/workspace/calendar", query: "event" },
};

/**
 * One record written under two names. The URL is built from the second, and
 * `parseUrl` answers with the second, so a path still names one type.
 *
 *   - the vault and the signature chain file a contract as `employment_contract:`
 *   - an invoice is an `invoice` row its approvals and its library file name twice
 *   - a leave request is a `leave_request` row written as `leave_allowance:`
 */
const SAME_RECORD = new Map([
  ["employment_contract", "hr_contract"],
  ["final_invoice", "invoice"],
  ["leave_request", "leave_allowance"],
  // The record under its own name, and its paper under the paper's.
  ["inbound", "grn"],
  ["cycle_count", "cycle_count_sheet"],
  ["fleet_dispatch", "trip_sheet"],
]);

/**
 * Where a record was linked to before it had a page of its own. Nothing is sent
 * there any more, but a link already in a chat or an alert still names the record.
 */
const FORMER = [
  ["grn", { prefix: "/documents/GRN/" }],
  ["cycle_count_sheet", { prefix: "/documents/CYCLE_COUNT_SHEET/" }],
  ["trip_sheet", { prefix: "/documents/TRIP_SHEET/" }],
  ["work_order", { prefix: "/documents/WORK_ORDER/" }],
  ["hr_query", { path: "/hr/discipline", query: "query" }],
  ["hr_sanction", { path: "/hr/discipline", query: "sanction" }],
];

/** The one place a detail URL is assembled. */
function build(spec, id) {
  if (spec.query) return `${spec.path}?${spec.query}=${encodeURIComponent(id)}`;
  return `${spec.prefix}${id}`;
}

/**
 * Types with no addressable detail route. The link goes to the list that holds
 * the record.
 *
 * A section landing is worth having rather than withholding: "Payroll posted"
 * opening Payroll is one click from the run, where the dead click was an
 * unbounded hunt. But it is deliberately a SECOND tier — `linkFor` reports
 * which kind it returned so the UI can say "Open Payroll" rather than implying
 * it is about to show the exact record.
 *
 * Section keys are the ones in client/src/app/layout/areas.ts. A key that is
 * not a real section of that area is the `/settings/notifications` bug again,
 * so the test checks these too.
 */
const SECTION = {
  // Finance
  invoice: "/billing/invoices",
  proforma: "/billing/proformas",
  payment: "/billing/invoices?view=ageing",
  journal_entry: "/accounting/journals",
  accounting_period: "/accounting/journals",
  period: "/accounting/journals",
  tax_declaration: "/accounting/tax?tab=declarations",
  regie_advance: "/payments/advances",
  // Sales & CRM
  // Retired 23/12/2026: an old notification about one opens what replaced it.
  margin_simulation: "/sales/margins",
  // Procurement
  purchase_request: "/procurement/purchase-requests",
  purchase_order: "/procurement/purchase-orders",
  goods_received_note: "/procurement/goods-received",
  supplier_invoice: "/payments/payables",
  // People & HR
  employee: "/hr/employees",
  payroll: "/hr/payroll",
  payroll_run: "/hr/payroll",
  advance: "/hr/advances",
  vacancy: "/hr/recruitment",
  // Fleet
  vehicle: "/fleet/vehicles",
  driver: "/fleet/drivers",
  incident: "/fleet/incidents",
  // Vault & compliance
  compliance_flag: "/control/compliance-flags",
  document_vault: "/library/documents",
  document_signature: "/library/documents",
  // Master data
  client: "/master/clients",
  supplier: "/master/suppliers",
  service_type: "/master/service-types",
  // Security & access — the Watch-the-Watcher audience lands on the screen the
  // change was made on, which is the whole point of being told about it.
  app_user: "/security/users",
  role: "/security/roles",
  permission: "/security/permissions",
  field_visibility: "/security/field-visibility",
  user_capability: "/security/capabilities",
  session: "/security/sessions",
  // Governance — routed at the top level, not under /governance (see areas.ts).
  workflow: "/workflows",
  workflow_step: "/workflows",
  approval_task: "/approvals",
  // Comms
  email_connection: "/comms/setup",
};

/**
 * Lookup tables, as Maps.
 *
 * ── WHY NOT JUST INDEX THE OBJECT LITERALS ─────────────────────────────────
 *
 * `DETAIL[type]` walks the prototype chain, and `type` is the first half of an
 * `entity_ref` — a string from the database, not a key anyone checked. Three
 * real results, found by CodeQL on the commit that introduced them:
 *
 *   constructor:x → DETAIL.constructor is Object, so `detail(id)` called
 *                   Object("x") and returned "x" as the URL
 *   toString:x    → returned the string "[object Undefined]" as the URL
 *   valueOf:y     → THREW a TypeError
 *
 * The last one is the one that matters: `linkFor` runs while a notification row
 * renders, so a single stored ref beginning `valueOf:` takes down the bell and
 * the inbox with it — a crash, in the component whose whole job is to be
 * clicked. Turning a dead click into a broken screen is not a trade worth
 * making.
 *
 * `Object.entries` reads own enumerable properties only, so nothing inherited
 * ever enters these Maps, and `Map.get` has no prototype to walk in the first
 * place. The literals above stay as the readable source and the exported shape;
 * these are what the lookups actually use.
 */
/**
 * Sections whose list opens or highlights the row named by `?focus=`
 * (client/src/lib/use-focus-row.ts, useRecordParam). An alert about an invoice
 * used to open the list of invoices, with the reader left to find it; ⌘K already
 * opened the row (each module's `.search.js`), and the notification did not
 * (owner, 23/12/2026). Only for a list that reads the parameter, so the promise
 * of `precision: "record"` holds.
 */
const FOCUS = new Set([
  "proforma",
  "employee", "vehicle", "document_vault", "client", "supplier", "service_type",
]);

const DETAIL_BY_TYPE = new Map(Object.entries(DETAIL));
const SECTION_BY_TYPE = new Map(Object.entries(SECTION));

/**
 * The same table, indexed by what the URL starts with — for the reverse
 * direction.
 *
 * Built once at module load rather than scanned per call, because `parseUrl` runs
 * for every URL in every message body that renders, and a linear scan over
 * fourteen prefixes on each one is work the shape of the data does not require.
 * `prefix` routes are matched on the leading segment because the id follows it;
 * `query` routes are matched on their exact list path.
 */
const PATH_LOOKUPS = [...DETAIL_BY_TYPE.entries(), ...FORMER].map(([type, spec]) => ({
  type,
  spec,
  // Longest first, so `/costing/costings` can never be mistaken for
  // `/costing/costing` if a future prefix is a prefix of another one.
  match: spec.query ? spec.path : spec.prefix,
})).sort((a, b) => b.match.length - a.match.length);

/** Split "email_thread:39cb…" into its two halves. A ref with no colon is a
 *  type on its own (a few producers emit one); a ref with extra colons keeps
 *  them in the id, since only the FIRST separates type from id. */
function parseRef(entityRef) {
  const s = String(entityRef || "").trim();
  if (!s) return null;
  const i = s.indexOf(":");
  if (i === -1) return { type: s, id: "" };
  const type = s.slice(0, i);
  const id = s.slice(i + 1);
  return type ? { type, id } : null;
}

/**
 * Where a notification about `entityRef` should take the reader.
 *
 * Returns `{ url, precision }` or null. `precision` is "record" when the link
 * opens the thing itself and "section" when it opens the list that holds it —
 * the caller decides how to word the affordance, and the difference matters:
 * promising a record and delivering a list is a smaller version of the same
 * broken promise this module exists to end.
 *
 * Null for a ref that maps nowhere (a `domain:` ref on a deliverability alert
 * sent before SET-04 moved those to Praxis, which tenants still hold), for a
 * detail type whose id is missing, and for no ref at all — a God Mode PIN has
 * no entity and no page, and inventing `/notifications` for it would send the
 * reader back to the list they clicked from.
 */
function linkFor(entityRef) {
  const parsed = parseRef(entityRef);
  if (!parsed) return null;
  const { id } = parsed;
  const type = SAME_RECORD.get(parsed.type) || parsed.type;
  // The `spec &&` guard is not ceremony: `type` is the first half of a string
  // from the database, and `DETAIL_BY_TYPE.get("constructor")` is undefined
  // precisely BECAUSE these are Maps. The check keeps the shape assumption
  // (`spec.prefix`, `spec.query`) honest for anything that reaches it.
  const spec = DETAIL_BY_TYPE.get(type);
  // A detail route without an id cannot be built. Fall through to the section
  // when the type also has one, rather than returning nothing.
  if (spec && id) {
    return { url: build(spec, id), precision: "record" };
  }
  const section = SECTION_BY_TYPE.get(type);
  if (typeof section === "string" && section) {
    if (id && FOCUS.has(type)) return { url: `${section}?focus=${encodeURIComponent(id)}`, precision: "record" };
    return { url: section, precision: "section" };
  }
  return null;
}

/** Just the path, for callers that do not care how precise it is. */
function urlFor(entityRef) {
  const hit = linkFor(entityRef);
  return hit ? hit.url : null;
}

/**
 * The reverse: a path or an absolute URL back to the record it addresses.
 *
 * Returns `{ type, id, precision: "record" }` for a path this table built, and
 * null for anything else — including a section landing, deliberately. A section
 * path (`/hr/payroll`) maps to dozens of records, so reporting a type for it
 * would be inventing an entity that was never in the URL; the caller treats a
 * null here as "an in-app page we can name but not resolve", which is the truth.
 *
 * Accepts a bare path (`/workspace/tasks?task=…`), a root-relative URL, or a
 * full URL on any host — the host is the caller's business (`linkDetect` decides
 * whether it is ours), and the same 80 characters mean the same record whichever
 * of the three it arrived as.
 */
function parseUrl(input) {
  const raw = String(input || "").trim();
  if (!raw) return null;
  let path = raw;
  let query = "";
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    let url;
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
    path = url.pathname;
    query = url.search;
  } else {
    const split = path.indexOf("?");
    if (split !== -1) {
      query = path.slice(split);
      path = path.slice(0, split);
    }
  }
  if (!path.startsWith("/")) return null;
  // A trailing slash is the same page to the router and must be the same answer
  // here, or `/operations/files/<id>/` silently stops being a link to a file.
  // A backward walk, not `/\/+$/`: the anchored `+` class is re-tried at every
  // start position, so a path made of slashes and one stray character is quadratic
  // work — and this function is handed whatever a message contained. Same rule,
  // one pass, and `/` itself still answers `/` (a route is not its own trailing
  // slash, but the root has nothing to trim).
  let normalised = path;
  if (normalised.length > 1) {
    let end = normalised.length;
    while (end > 1 && normalised[end - 1] === "/") end -= 1;
    normalised = normalised.slice(0, end);
  }
  const search = new URLSearchParams(query);
  for (const entry of PATH_LOOKUPS) {
    const { spec, type, match } = entry;
    if (spec.query) {
      if (normalised !== match) continue;
      const id = search.get(spec.query);
      if (id) return { type, id, precision: "record" };
      continue;
    }
    if (!normalised.startsWith(match)) continue;
    const id = decodeURIComponent(normalised.slice(match.length));
    // Only a single remaining segment addresses a record: `/operations/files/x/notes`
    // is a sub-resource of the file, not the file, and claiming it as the file
    // would send a chat click somewhere the sender never meant.
    if (id && !id.includes("/")) return { type, id, precision: "record" };
  }
  return null;
}

/** Every path this module can emit — what the router test asserts against. */
function allRoutes() {
  return [
    ...[...DETAIL_BY_TYPE.values()].map((spec) => build(spec, "ID")),
    ...SECTION_BY_TYPE.values(),
  ];
}

module.exports = { linkFor, urlFor, parseRef, parseUrl, allRoutes, DETAIL, SECTION };
