#!/usr/bin/env node
/**
 * Shared-schema gate — a schema must be used by BOTH sides, or it is not shared.
 *
 * `check:shared` already proves the package RESOLVES, parses, and gives both
 * halves one Zod instance. It cannot see the failure this catches, which is
 * organisational rather than mechanical:
 *
 *   - a schema lands in `packages/shared` and only the API imports it, so the
 *     client keeps its `canSubmit` boolean and the drift F12 describes carries
 *     on with an extra file to maintain;
 *   - or only the CLIENT imports it, and the API keeps validating with its own
 *     copy — the worse direction, because now two definitions disagree AND one
 *     of them is the one that decides what gets written;
 *   - or a module's validator is migrated, someone later adds a rule back into
 *     the Express file, and the shared schema silently stops being the truth.
 *
 * That last one is the reason this is a build gate rather than a code review
 * item. `packages/shared` existed for two phases with exactly one domain in it,
 * and nothing anywhere said so.
 *
 * WHAT IT ASSERTS
 *
 *   1. Every domain exported from `packages/shared/index.js` is imported by the
 *      API somewhere under `src/`.
 *   2. …and by the client somewhere under `client/src/`.
 *   3. No API validator that has been migrated still declares its own `z.object`
 *      — a migrated file is an adapter, and a `z.object` in it means the rules
 *      came back.
 *   4. Every field in the corporate-entity master shape has a control that can
 *      write it — see WHY RULE 4 below.
 *
 * Rule 3 has an escape hatch (`ALLOW_LOCAL_SCHEMA`) for a validator that
 * genuinely needs a local shape — a query-string parser, say — and each entry
 * carries its reason.
 *
 * WHY RULE 4
 *
 * Rules 1-3 prove a schema is IMPORTED by both sides. That is not the same as
 * being USABLE, and the difference cost the corporate-entity module twenty
 * fields. `entity-common.js` was imported by the client — for RELATIONSHIP_TYPES
 * and PERSON_ROLES — so rule 1 passed, while `share_capital`,
 * `share_capital_paid_up`, `incorporation_place`, `email`, `phone` and fifteen
 * others were accepted by PATCH /entities/:id, listed in the repo's WRITABLE
 * allow-list, and rendered on the dossier's Overview tab, with no input anywhere
 * in the client. They could only ever read `—`.
 *
 * That was not cosmetic. `rules.readiness()` requires `share_capital` and a
 * public email or phone before an entity "can print a compliant letterhead", so
 * the dossier's amber "not yet complete for statutory documents" callout was
 * permanently unsatisfiable through the UI; the letterhead's share-capital
 * block — "mandatory on French invoices" — could be switched on but never
 * filled; and the cap table's CAPITAL_MISMATCH check, which compares issued
 * shares against `share_capital`, could never fire.
 *
 * A field with no control is a field that does not exist to the person using the
 * system, however well the schema is shared. Hence: the shape is the checklist.
 *
 *   node scripts/check-schemas.mjs
 */
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, relative } from "node:path";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
const require = createRequire(import.meta.url);

/* ── what the package offers ──────────────────────────────────────────────── */

const shared = require(join(repoRoot, "packages", "shared", "index.js"));
/** `common` is primitives, consumed by the other schemas rather than directly. */
const INTERNAL = new Set(["common"]);
const domains = Object.keys(shared).filter((k) => !INTERNAL.has(k));

/* ── who imports it ───────────────────────────────────────────────────────── */

function filesUnder(dir, re) {
  return execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", dir],
    {
      cwd: repoRoot,
      encoding: "utf8",
    },
  )
    .split("\0")
    .filter((f) => f && re.test(f) && existsSync(join(repoRoot, f)));
}

const apiFiles = filesUnder("src", /\.js$/);
const clientFiles = filesUnder("client/src", /\.tsx?$/).filter(
  (f) => !/\.test\.tsx?$/.test(f),
);

/** Which domains a file names, from its `@praxis/shared` / `@shared` import. */
function importedDomains(text) {
  const found = new Set();

  /*
   * Form 1 — property access: `require("@praxis/shared").pwaDesign`.
   *
   * Usually written as `const { a, b } = require("@praxis/shared").pwaDesign`,
   * which reaches PAST the domain to destructure its members. That form is why
   * this branch exists: matching only the braces harvested `effectivePwa` and
   * `iconLayout` as though they were domains, and reported the domain that IS
   * imported — pwaDesign — as used by nobody. A gate that reports a false
   * failure gets an exemption added to shut it up, and then it is worth nothing.
   */
  for (const m of text.matchAll(
    /require\(\s*["']@(?:praxis\/)?shared["']\s*\)\s*\.\s*(\w+)/g,
  ))
    found.add(m[1]);

  /*
   * Form 2 — destructuring the package root: `const { ledger } = require(…)`,
   * `import { journalEntry } from "@shared"`. The negative lookahead excludes
   * form 1, whose braces name members rather than domains.
   */
  const re =
    /(?:const|import)\s*\{([^}]*)\}\s*(?:=\s*require\(|from\s*)["']@(?:praxis\/)?shared["'](?!\s*\)\s*\.)/g;
  for (const m of text.matchAll(re)) {
    for (const part of m[1].split(",")) {
      // `{ journalEntry: schemas }` and `{ ledger as rules }` both name the
      // domain on the LEFT. Split on a real `:` or a whole-word `as` — an
      // earlier version used the character class `[:as]`, which also split
      // inside identifiers ("journalEntry" contains an "a") and reported every
      // domain as unused. A leading `type` is TypeScript's inline type import.
      const name = part
        .trim()
        .replace(/^type\s+/, "")
        .split(/\s*(?::|\bas\b)\s*/)[0]
        .trim();
      if (name) found.add(name);
    }
  }
  return found;
}

const apiUses = new Set();
const clientUses = new Set();
for (const f of apiFiles)
  importedDomains(readFileSync(join(repoRoot, f), "utf8")).forEach((d) =>
    apiUses.add(d),
  );
for (const f of clientFiles)
  importedDomains(readFileSync(join(repoRoot, f), "utf8")).forEach((d) =>
    clientUses.add(d),
  );

/* ── rule 3: a migrated validator must not re-declare rules ───────────────── */

/**
 * Validators allowed to keep a local `z.object`, each with the reason.
 *
 * Rule 3 decides "migrated" by the presence of an `@praxis/shared` import,
 * which is the right proxy for a validator that was moved over wholesale and
 * the wrong one for a file that is PARTLY migrated — it consumes one shared
 * schema while the rest of its shape is still local. An entry here says which
 * of the two a file is, and what would earn its removal.
 */
const ALLOW_LOCAL_SCHEMA = {
  "src/modules/vault/signature_request/signature_request.validator.js":
    "Send for Signature: `signatory`, the person named in the window, is "
    + "`@praxis/shared` partySignatory.named, the rule every Send window and the "
    + "Signatories tab use; the choices of the email window are emailWindow.choice "
    + "(MAI-40). The rest of the request is this API's own, and the "
    + "override cap is read here by tests/security/signature-signing-wiring.",
  // The Learning library: every body is the shared schema. What is local is
  // the ids in the address and ?as=download, which no form posts.
  "src/modules/vault/reference/reference.validator.js":
    "Learning library: its bodies are @praxis/shared's; only the ids in the "
    + "address and the ?as= of a file are parsed here.",
  // Help Center PR 2. The only shared rule here is the manifest's slug
  // (`@praxis/shared/guide/manifest`'s SLUG_RE), imported so a slug in a URL is
  // judged exactly as a committed manifest is. The bodies are the platform
  // console's upload protocol (a kind and a byte count, a state), which no
  // tenant form posts, so there is nothing for a client to share.
  "src/modules/help/help-video.validator.js":
    "Help Center PR 2: imports the manifest's SLUG_RE from @praxis/shared; its "
    + "bodies are the console's upload protocol, which no client form shares.",
  "src/modules/platform/platform.validator.js":
    "LAN-01: reads the four families of papers and the two languages from "
    + "`@praxis/shared` paperLanguages, so the console accepts exactly what the "
    + "app prints by. Every body in it is the admin console's own (plans, "
    + "domains, features), which no tenant form posts.",
  // Partly migrated (PR-2): the call-summary contract (§4.10) IS
  // `@praxis/shared`'s callSummary — its limits are what bound the caller's
  // edit here — while the other ~25 shapes in this file (channels, messages,
  // scheduling, provider config) have never been shared. Remove this entry when
  // the Smart Comms shapes themselves move into packages/shared; until then the
  // file is a normal validator that happens to consume one shared rule.
  "src/modules/smartcomm/smartcomm.validator.js":
    "Partly migrated (PR-2). `callSummary.LIMITS` is the shared contract for "
    + "the caller's edited summary, and `systemEmail.senderFields` is the System "
    + "Email form's From, From Name and Reply-to; everything else in this "
    + "validator is local and unshared.",
  "src/modules/master/employees/employees.validator.js":
    "Partly migrated (13775). `work_schedule` is `@praxis/shared`'s "
    + "workSchedule.schema — the day vocabulary the form draws its checkboxes "
    + "from is the same list the API accepts. The other ~55 employee columns "
    + "have never been shared and are still declared here. Remove this entry "
    + "when the employee shape itself moves into packages/shared; until then "
    + "the file is a normal validator that happens to import one shared rule.",
  "src/modules/operations/service_type/service_type.validator.js":
    "Partly migrated (meeting 6, PR 2). The quote-form card and the Incoterms "
    + "a service offers are `@praxis/shared`'s vocabularies (serviceScope.MODES, "
    + "incoterms.CODES) — the Service types form offers exactly the list the API "
    + "accepts. The rest of the service-type shape (key, names, territory, "
    + "reference code, tier matrix) has never been shared. Remove this entry "
    + "when the service-type shape moves into packages/shared.",
  "src/modules/sales/public_intake/public_intake.validator.js":
    "Partly migrated (meeting 6, PR 2). The website's QUOTE shape is "
    + "`@praxis/shared` quoteRequest.publicQuote — one definition of a quote "
    + "request for the website, the portal and the desk. The contact shape "
    + "(and its spam trap) has never been shared and is still declared here.",
  "src/modules/commercial/quotation/quotation.validator.js":
    "Partly migrated (meeting 6, PR 4). \"Create quotation\" on a costing and "
    + "the per-document family order are `@praxis/shared` quotation.fromCosting / "
    + "familyOrder — the costing sheet and the quotation form send exactly what "
    + "the API accepts. The quotation's own create/update/transition shapes have "
    + "never been shared and are still declared here.",
  "src/modules/procurement/supplier_invoice/supplier_invoice.validator.js":
    "Partly migrated (BIL-06). Why a bill has no purchase order is "
    + "`@praxis/shared` billWithoutOrder.CODES: the form offers exactly the list "
    + "the API accepts. The bill's own shape (its lines, VAT, dates) has never "
    + "been shared and is still declared here. Remove this entry when it moves "
    + "into packages/shared.",
  "src/modules/costing/costing/costing.validator.js":
    "Partly migrated (meeting 6, PR 4). The costing's family order is "
    + "`@praxis/shared` quotation.familyOrder, the definition the quotation uses "
    + "for the same field. The rest of the costing shape (lines, VAT, the seal, "
    + "the unlock loop) has never been shared and is still declared here.",
  "src/modules/master/financial_dictionary/financial_dictionary.validator.js":
    "Partly migrated (services audit FD-01/FD-02/FD-13). A line's posting "
    + "rules are `@praxis/shared` dictionaryPosting.postingRule / postingRules / "
    + "refineBillableSale, the same checks the dictionary form runs before Save "
    + "and the import runs per row. The rest of the line's shape, the registry, "
    + "the import and the query strings have never been shared and are still "
    + "declared here. Remove this entry when the dictionary line moves into "
    + "packages/shared.",
  "src/modules/operations/transit_order/transit_order.validator.js":
    "Partly migrated (23/12/2026). Send for Approval and Send to Client are "
    + "`@praxis/shared` filePaper.approval / filePaper.send, the rules both "
    + "papers of a file share with their page. The order's own header, lines and "
    + "lifecycle bodies have never been shared and are still declared here.",
  "src/modules/operations/delivery_note/delivery_note.validator.js":
    "Partly migrated (23/12/2026). Send for Approval and Send to Client are "
    + "`@praxis/shared` filePaper.approval / filePaper.send, the rules both "
    + "papers of a file share with their page. The note's own header, goods, "
    + "containers and receipt bodies have never been shared and are still "
    + "declared here.",
  "src/modules/operations/operations_file/operations_file.validator.js":
    "Partly migrated (23/12/2026). Moving a file along and the closing check are "
    + "`@praxis/shared` fileClosing.transition / fileClosing.closing, the rules "
    + "the closing window follows. The file's own header has never been shared: "
    + "it is still declared here.",
  "src/modules/operations/milestone/milestone.validator.js":
    "Partly migrated (23/12/2026). Moving a milestone along and giving it its "
    + "document are `@praxis/shared` fileClosing.advance / "
    + "fileClosing.stageDocument. Templates, stages, the promised date and the "
    + "public details have never been shared and are still declared here.",
  "src/modules/hr/hr_contract/hr_contract.validator.js":
    "Partly migrated (MAI-40). What the sender chose at the top of the email "
    + "window (From, the conversation, the copies, the subject) is "
    + "`@praxis/shared` emailWindow.choice, the same for every window that "
    + "writes to somebody outside. The contract's own shapes (terms, clauses, "
    + "templates, signing) have never been shared and are still declared here.",
  "src/modules/sales/inbound_intake/inbound_intake.validator.js":
    "Partly migrated (MAI-40). The choices of the email window are "
    + "`@praxis/shared` emailWindow.choice. The website message's own shapes "
    + "have never been shared and are still declared here.",
  "src/modules/portal_auth/portal_auth.validator.js":
    "Partly migrated (meeting 6, PR 2). The portal's quote request and its "
    + "document upload are `@praxis/shared` quoteRequest.portalCreate / "
    + "portalDocumentUpload, the same definition the desk and the website use. "
    + "The other ~40 portal shapes (sign-in, passkeys, chat, billing, team, "
    + "notifications) have never been shared and are still declared here.",
};

const migratedValidators = apiFiles.filter(
  (f) =>
    /\.validator\.js$/.test(f) &&
    /@praxis\/shared/.test(readFileSync(join(repoRoot, f), "utf8")),
);
const regressed = migratedValidators.filter((f) => {
  if (ALLOW_LOCAL_SCHEMA[f]) return false;
  const text = readFileSync(join(repoRoot, f), "utf8")
    // Comments quote the pattern by design — this file's own header does.
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((l) => !/^\s*(\/\/|\*)/.test(l))
    .join("\n");
  return /z\.object\s*\(/.test(text);
});

/* ── rule 4: every entity master field has a control ──────────────────────── */

const ENTITY_FORM = "client/src/features/masterdata/entity-form-fields.ts";
const ENTITY_DOSSIER = "client/src/features/masterdata/entity-360.tsx";
/**
 * The letterhead designer is TWO files since 12760: the dossier's
 * `LetterheadTab` still owns the wording, brand and payment panels, and it
 * delegates the page itself to `LetterheadStudio` — the drag-and-drop canvas
 * where the block visibility, the layout and the mark's height are set.
 *
 * Rule 6 reads both. Reading only the tab would report every column the studio
 * owns as unreachable, which is the opposite of true and would push someone to
 * "fix" it by adding a second control beside the real one.
 */
const LETTERHEAD_STUDIO =
  "client/src/features/masterdata/letterhead-studio.tsx";

/**
 * Columns no form writes, and what writes them instead.
 *
 * An entry here is a claim that the field is reachable another way — not a
 * licence to skip it. Anything not listed and not in a form fails the build.
 */
const WRITTEN_ELSEWHERE = {
  bank_block:
    "legacy jsonb — treasury accounts replaced it (letterhead falls back to it for old data only)",
  // Written by their own endpoints rather than the PATCH body.
  logo_light_ref: "POST /entities/:id/logo, from the form's upload control",
  logo_dark_ref: "POST /entities/:id/logo, from the form's upload control",
};

/**
 * The keys of an object literal, one per line — enough for the two bodies below.
 *
 * Both `key: value` and the shorthand `key,` count. The shorthand branch is not
 * optional politeness: the first run of this gate reported `consolidates` as
 * unwritable purely because the Structure modal passes it shorthand, and a gate
 * that cries wolf is a gate someone switches off.
 */
const literalKeys = (src) =>
  [...src.matchAll(/^\s+([a-z_][a-z0-9_]*)\s*(?::|,\s*$)/gim)].map((m) => m[1]);

/**
 * Everything between `marker` and the first line that closes it at `depth` 0.
 *
 * `closer` may be a string or a RegExp. The regex form exists because a
 * whitespace-exact closer is a gate that a reformat silently switches off: the
 * documents builder closed with the literal `"\n  ], ["` until the formatter
 * moved the dependency array onto its own line, at which point `sliceBody`
 * returned null, rule 5 reported "could not find the field builder", and the
 * collection stopped being watched at all. A pattern survives the wrap.
 */
function sliceBody(text, marker, closer) {
  const start = text.indexOf(marker);
  if (start === -1) return null;
  if (closer instanceof RegExp) {
    const rest = text.slice(start);
    const at = rest.search(closer);
    return at === -1 ? null : rest.slice(0, at);
  }
  const end = text.indexOf(closer, start);
  return end === -1 ? null : text.slice(start, end);
}

const entityFormSrc = existsSync(join(repoRoot, ENTITY_FORM))
  ? readFileSync(join(repoRoot, ENTITY_FORM), "utf8")
  : "";
const dossierSrc = existsSync(join(repoRoot, ENTITY_DOSSIER))
  ? readFileSync(join(repoRoot, ENTITY_DOSSIER), "utf8")
  : "";
const studioSrc = existsSync(join(repoRoot, LETTERHEAD_STUDIO))
  ? readFileSync(join(repoRoot, LETTERHEAD_STUDIO), "utf8")
  : "";

// The form's PATCH/POST body. Its keys ARE what the form sends — `entityFormBody`
// is the single place the controls are mapped onto the request.
const formBody = sliceBody(
  entityFormSrc,
  "export function entityFormBody",
  "\n}",
);
// The Structure tab owns the four columns that describe the edge to the parent,
// because POST /structure emits its own audit event for a re-parenting.
const structureBody = sliceBody(
  dossierSrc,
  "api.setEntityStructure(",
  "\n      });",
);

const entityControls = new Set([
  ...literalKeys(formBody || ""),
  ...literalKeys(structureBody || ""),
]);
const masterKeys = shared.entityCommon?.masterShapeKeys ?? [];
const uncovered = masterKeys.filter(
  (k) => !entityControls.has(k) && !WRITTEN_ELSEWHERE[k],
);
// An exemption for a field that IS in a form is stale — it will outlive the
// reason it was written and quietly excuse the next gap.
const staleExemptions = Object.keys(WRITTEN_ELSEWHERE).filter((k) =>
  entityControls.has(k),
);

/* ── rule 5: the nested collections have controls too ─────────────────────── */

/**
 * Where each collection's `FieldSpec[]` is built, and what closes the slice.
 *
 * Documents are the odd one out: their fields depend on the chosen document
 * TYPE, so the list is assembled inside `DocumentsTab` rather than beside the
 * rest.
 */
const CHILD_BUILDERS = {
  people: ["const personFields = ", "\n];"],
  contacts: ["const contactFields = ", "\n];"],
  addresses: ["const addressFields = ", "\n];"],
  registrations: ["const registrationFields = ", "\n];"],
  "tax-registrations": ["const taxRegistrationFields = ", "\n];"],
  establishments: ["const establishmentFields = ", "\n];"],
  documents: ["const fields: FieldSpec[] = ", "\n  ];"],
};

/** Nested fields written by something other than a `FieldSpec`, and by what. */
const CHILD_WRITTEN_ELSEWHERE = {
  // A vault id is not typed, it is produced: the Documents tab uploads the scan
  // to MOD-64 and patches back the id it is given. A uuid text box would satisfy
  // this gate and help nobody.
  "documents.vault_id":
    "the Attach scan control — POST /documents, then a PATCH with the returned id",
};

/** `{ key: "x", … }` — the one form every FieldSpec is written in. */
const specKeys = (src) =>
  [...src.matchAll(/\bkey:\s*"([a-z_][a-z0-9_]*)"/g)].map((m) => m[1]);

const nestedShapes = shared.entityCommon?.nestedShapeKeys ?? {};
const childGaps = [];
const missingBuilders = [];
for (const [seg, keys] of Object.entries(nestedShapes)) {
  const [marker, closer] = CHILD_BUILDERS[seg] || [];
  const body = marker ? sliceBody(dossierSrc, marker, closer) : null;
  if (!body) {
    missingBuilders.push(seg);
    continue;
  }
  const have = new Set(specKeys(body));
  for (const k of keys) {
    if (!have.has(k) && !CHILD_WRITTEN_ELSEWHERE[`${seg}.${k}`])
      childGaps.push(`${seg}.${k}`);
  }
}

/* ── rule 6: the letterhead designer names every column it can save ───────── */

/**
 * Looser than rules 4 and 5, deliberately. The designer is not a `FieldSpec`
 * list — the wording and colours come from a draft object, the enums from
 * Selects that patch on change, and the block visibility and layout from the
 * studio's canvas — so this asserts only that each column is MENTIONED
 * somewhere a person can reach. That is enough to catch what actually
 * happened: six columns the API happily saved and the designer never named. A
 * stricter parser over hand-written JSX would break on reformatting, and a gate
 * that breaks on reformatting is a gate someone deletes.
 *
 * BOTH HALVES OF THE DESIGNER, since 12760. The studio is read whole rather
 * than sliced: it is the letterhead editor end to end, so there is no
 * surrounding code to exclude.
 */
const letterheadTab = sliceBody(dossierSrc, "function LetterheadTab(", "\n}\n");
const letterheadSrc = letterheadTab ? letterheadTab + studioSrc : null;
const letterheadKeys = shared.entityCommon?.letterheadKeys ?? [];
const letterheadGaps = letterheadSrc
  ? letterheadKeys.filter((k) => !new RegExp(`\\b${k}\\b`).test(letterheadSrc))
  : [];

/* ── report ───────────────────────────────────────────────────────────────── */

const oneSided = domains
  .map((d) => ({ d, api: apiUses.has(d), client: clientUses.has(d) }))
  .filter((r) => !r.api || !r.client);

console.warn(
  `\nShared schemas — ${domains.length} domain(s): ${domains.join(", ")}\n`,
);
for (const d of domains) {
  const api = apiUses.has(d) ? "API ✓" : "API ✗";
  const cl = clientUses.has(d) ? "client ✓" : "client ✗";
  console.warn(
    `  ${apiUses.has(d) && clientUses.has(d) ? "PASS" : "FAIL"}  ${d.padEnd(16)} ${api}   ${cl}`,
  );
}

let failed = 0;

if (oneSided.length) {
  failed += oneSided.length;
  console.error(
    `\n✗ ${oneSided.length} domain(s) are in packages/shared but not shared:\n`,
  );
  for (const r of oneSided) {
    const missing = !r.api
      ? "the API still validates with its own copy"
      : "the client still has its own rules";
    console.error(`    ${r.d} — ${missing}`);
  }
  console.error(
    "\n  A schema only one side imports is a THIRD definition, not a shared one.\n" +
      "  Either wire up the other side or move it back into that module.\n",
  );
}

if (regressed.length) {
  failed += regressed.length;
  console.error(
    `\n✗ ${regressed.length} migrated validator(s) declare their own schema again:\n`,
  );
  for (const f of regressed) console.error(`    ${relative(".", f)}`);
  console.error(
    "\n  A migrated validator is an ADAPTER: it maps the shared schema's result\n" +
      "  onto this API's error shape. A `z.object(...)` in it means a rule was\n" +
      "  added on one side only, which is the drift the package exists to stop.\n" +
      "  Put the rule in packages/shared, or add an ALLOW_LOCAL_SCHEMA entry with\n" +
      "  the reason.\n",
  );
}

if (!formBody || !structureBody) {
  failed += 1;
  console.error(
    "\n✗ Could not read the corporate-entity write surface:\n" +
      (formBody
        ? ""
        : `    ${ENTITY_FORM} — no \`export function entityFormBody\`\n`) +
      (structureBody
        ? ""
        : `    ${ENTITY_DOSSIER} — no \`api.setEntityStructure(\` call\n`) +
      "\n  Rule 4 reads those two bodies to learn which columns a person can\n" +
      "  actually write. If one was renamed, point this script at the new name —\n" +
      "  do not delete the check, or the twenty-field gap it was written for\n" +
      "  reopens silently.\n",
  );
}

if (uncovered.length) {
  failed += uncovered.length;
  console.error(
    `\n✗ ${uncovered.length} corporate-entity field(s) the API accepts but no control can write:\n`,
  );
  for (const k of uncovered) console.error(`    ${k}`);
  console.error(
    "\n  The dossier renders these, so each one reads `—` forever and the\n" +
      "  readiness checklist that asks for them can never be satisfied.\n" +
      "  Add a control in " +
      ENTITY_FORM +
      ", or — if something else\n" +
      "  writes it — say what, in WRITTEN_ELSEWHERE.\n",
  );
}

if (staleExemptions.length) {
  failed += staleExemptions.length;
  console.error(
    `\n✗ ${staleExemptions.length} WRITTEN_ELSEWHERE entr(y/ies) name a field that IS in a form now:\n`,
  );
  for (const k of staleExemptions)
    console.error(`    ${k} — ${WRITTEN_ELSEWHERE[k]}`);
  console.error(
    "\n  Drop the entry: an exemption nobody needs is one that excuses the next gap.\n",
  );
}

if (missingBuilders.length) {
  failed += missingBuilders.length;
  console.error(
    `\n✗ Could not find the field builder for ${missingBuilders.length} nested collection(s):\n`,
  );
  for (const s of missingBuilders)
    console.error(
      `    ${s} — expected \`${(CHILD_BUILDERS[s] || ["(unregistered)"])[0]}\` in ${ENTITY_DOSSIER}`,
    );
  console.error(
    "\n  Rule 5 reads those builders to learn which fields a person can set on a\n" +
      "  child record. Point CHILD_BUILDERS at the new name rather than removing\n" +
      "  the entry — an unwatched collection is how this drift started.\n",
  );
}

if (childGaps.length) {
  failed += childGaps.length;
  console.error(
    `\n✗ ${childGaps.length} nested field(s) the API accepts but no control can write:\n`,
  );
  for (const k of childGaps) console.error(`    ${k}`);
  console.error(
    "\n  Same failure as rule 4, one level down: the dossier renders these columns\n" +
      "  and nothing can fill them. Add a FieldSpec, or record what writes it in\n" +
      "  CHILD_WRITTEN_ELSEWHERE.\n",
  );
}

if (letterheadGaps.length) {
  failed += letterheadGaps.length;
  console.error(
    `\n✗ ${letterheadGaps.length} letterhead column(s) the designer never mentions:\n`,
  );
  for (const k of letterheadGaps) console.error(`    ${k}`);
  console.error(
    "\n  PUT /entities/:id/letterhead accepts these and the designer offers no way\n" +
      "  to reach them, so the stored value can only ever be the default.\n" +
      `  The designer is ${ENTITY_DOSSIER}'s LetterheadTab plus ${LETTERHEAD_STUDIO}.\n`,
  );
}

if (failed) process.exit(1);
const childCount = Object.values(nestedShapes).reduce(
  (n, ks) => n + ks.length,
  0,
);
console.warn(
  `\n✓ Every shared domain is consumed by both sides; ${migratedValidators.length} validator(s) are adapters.`,
);
console.warn(
  `✓ All ${masterKeys.length} corporate-entity master fields are writable (${Object.keys(WRITTEN_ELSEWHERE).length} outside the form, each with a reason).`,
);
console.warn(
  `✓ All ${childCount} nested fields across ${Object.keys(nestedShapes).length} collections have controls.`,
);
console.warn(
  `✓ All ${letterheadKeys.length} letterhead columns are reachable in the designer.\n`,
);
