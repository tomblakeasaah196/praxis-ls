"use strict";

/**
 * The cash request and its payment receipt AS DOCUMENTS — what they must say,
 * and what they must never claim.
 *
 * WHAT THESE PIN, and why each is a defect that has already happened once in
 * this codebase or in the system it replaces.
 *
 * 1. BOTH DOC TYPES ARE REGISTERED. `COSTING` had a template and a projection
 *    and was never in `DOC_TYPES`, so `assertDocType` threw 422 and
 *    `document_vault.capture()` refused the one document its module made: the
 *    sheet could be previewed and printed and could never be FILED. A registry
 *    test is the only thing that keeps that from coming back, and this module
 *    now ships two documents rather than one.
 *
 * 2. THE VOUCHER SHOWS THE BUDGET IT DRAWS ON. A cash request is a draw
 *    against an approved costing (12771). Without the columns the approving
 *    authority signs an amount with no way to know whether the file has it —
 *    which is the whole reason the budget ledger was built.
 *
 * 3. AND OMITS THEM WHEN THERE IS NO BUDGET. An overhead request has no
 *    costing; three columns of dashes teach the reader to skip the block on
 *    the requests that do have it.
 *
 * 4. NO RAW ENUM ON A4. The legacy printed `SUBMITTED_FOR_VALIDATION` at a
 *    person. Statuses leave the rules as a {fr, en} pair.
 *
 * 5. THE JUSTIFICATION OBLIGATION IS ON THE PAPER. Whoever takes cash against
 *    a ticked line owes a receipt back (Q17), and that duty belongs on the
 *    page they sign, not only on the screen it was raised from.
 *
 * 6. THREE SEALS, NOT FOUR. The owner's rule: the requestor, the approving
 *    authority and the disbursing authority. Validating is a visa.
 *
 * 7. THE SEAL ATTESTS TO THE BUDGET LINK AND THE OBLIGATION, AND NOT TO THE
 *    LIVE LEDGER. Re-pointing an approved claim at a different budget line
 *    moves no figure on the page; clearing a justification tick erases a duty
 *    somebody signed for. Both must break the seal. What the file has LEFT
 *    changes as other requests are approved, so hashing it would report an
 *    untouched voucher as amended on somebody else's action.
 *
 * 8. THE RECEIPT CARRIES THE BALANCE, AND IT IS ATTESTED. A receipt whose
 *    balance could be restated afterwards proves nothing about what is owed.
 *
 * Every assertion reads the OUTPUT of a template or the RETURN of a pure
 * function. Reading the plumbing is what let an unregistered doc type survive.
 */

const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const { PERSON } = require("../../src/services/documents/templates/sample-records");
const canonical = require("../../src/services/signatures/canonical");
const rules = require("../../src/modules/costing/cash_request/cash_request.rules");
const service = require("../../src/modules/costing/cash_request/cash_request.service");
const {
  DOC_TYPES,
  isDocType,
  assertDocType,
  moduleKeyForDocType,
  signaturePolicyFor,
} = require("../../src/modules/vault/document_vault/document_vault.types");
const { text, boxes, box, summary, signers } = require("../helpers/printed-paper");

const VOUCHER = registry.get("CASH_REQUEST");
const RECEIPT = registry.get("CASH_PAYMENT_RECEIPT");

/** The entity as the RENDERER receives it — derived lines, not raw columns. */
const ENTITY = {
  legal_name: "EXEMPLE LOGISTIQUE SARL",
  address_lines: ["1000, Avenue des Exemples, Akwa", "PO Box 1000, Douala, Cameroun"],
  identifiers: [{ kind: "RCCM", number: "RC/DLA/2019/B/1234" }, { kind: "NIU", number: "M0123456789A" }],
  city: "Douala",
  niu: "M0123456789A",
};

const cfgFor = (language, extra = {}) => kit.mergeCfg({}, { language, ...extra });

/**
 * The document WITHOUT its stylesheet. `kit.shell` inlines a stylesheet whose
 * comments are legitimately in English, so a grep over the raw string finds
 * English words on a French document that never prints one.
 */
const body = (html) => String(html).replace(/<style>[\s\S]*?<\/style>/g, "");

/**
 * Money is formatted with `toLocaleString("fr-FR")`, whose thousands separator
 * is U+202F (narrow no-break space) — not the space a test literal contains.
 */
const norm = (html) => String(html).replace(/[\u00a0\u202f\u2009]/g, " ");

const draw = (tpl) => (patch = {}, language = "en") =>
  norm(body(tpl.build({ ...JSON.parse(JSON.stringify(tpl.sampleData)), ...patch }, cfgFor(language), ENTITY, null)));
/** What a line's row says, by the heading over each figure. */
const cells = (html, label) => {
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(([, r]) => [...r.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((c) => c[1].replace(/<[^>]*>/g, "").trim()));
  const head = rows.find((r) => r.includes("Requested"));
  const row = rows.find((r) => r[0].endsWith(label));
  return Object.fromEntries(["Requested", "Budget", "Claimed", "Remaining After"].filter((h) => head.includes(h)).map((h) => [h, row[head.indexOf(h)]]));
};
const voucher = draw(VOUCHER);
const receipt = draw(RECEIPT);

/** A seal as `seal-view.build` hands it to a template: `reason` is a resolved
 *  string, not a {fr, en} pair — the templates must accept both. */
const seal = (reasonCode, reason, name) => ({
  forParty: "EXEMPLE LOGISTIQUE SARL",
  party: "INTERNAL",
  position: { n: 1, of: 3 },
  reason, reasonCode,
  signerName: name,
  signerRole: "Finance Director",
  signedAt: "27 July 2026",
  method: "Signed from your account",
  docRef: "DF-2026-0007",
  contentHash: "a".repeat(64),
  code: "ABCD-1234",
  qrSvg: "<svg></svg>",
});

/* ── 1. The doc types exist ─────────────────────────────────────────────── */

describe("the cash request and its receipt are registered doc types", () => {
  test("the vault accepts both — capture() refuses anything unregistered", () => {
    expect(isDocType("CASH_REQUEST")).toBe(true);
    expect(isDocType("CASH_PAYMENT_RECEIPT")).toBe(true);
    expect(assertDocType("CASH_PAYMENT_RECEIPT")).toBe("CASH_PAYMENT_RECEIPT");
  });

  test("reading a receipt follows its parent's grant, not the Settings grant", () => {
    // `moduleKeyForDocType` falls back to MOD-70 for anything unregistered, so
    // an unregistered receipt would be readable only by whoever administers the
    // application — and by everyone who does.
    expect(moduleKeyForDocType("CASH_PAYMENT_RECEIPT")).toBe("MOD-49");
    expect(moduleKeyForDocType("CASH_REQUEST")).toBe("MOD-49");
    expect(DOC_TYPES.CASH_PAYMENT_RECEIPT.module).toBe("costing/cash_request");
  });

  test("both are signable and wet-signable", () => {
    for (const dt of ["CASH_REQUEST", "CASH_PAYMENT_RECEIPT"]) {
      const p = signaturePolicyFor(dt);
      expect(p.signable).toBe(true);
      // Money changes hands at a window, sometimes against paper — unlike a
      // costing, which never leaves the building.
      expect(p.allowsWet).toBe(true);
    }
  });

  test("a document with no canonical payload cannot be sealed at all", () => {
    expect(canonical.isSignable("CASH_REQUEST")).toBe(true);
    expect(canonical.isSignable("CASH_PAYMENT_RECEIPT")).toBe(true);
  });
});

/* ── 2. The status is said out loud ─────────────────────────────────────── */

describe("the enum never reaches the page", () => {
  test("the rules answer with a pair, never a joined string", () => {
    expect(rules.statusWords("PARTIALLY_DISBURSED")).toEqual({ fr: "Partiellement payée", en: "Part paid" });
    // An unknown status echoes rather than resolving to a blank: a request in a
    // state nobody has named must still print something a reader can report.
    expect(rules.statusWords("WHAT")).toEqual({ fr: "WHAT", en: "WHAT" });
  });

  test("the English half is word-for-word the register's own label", () => {
    // A request the list calls "Part paid" must not print "Partially
    // disbursed" on the paper the same person signs.
    expect(rules.statusWords("APPROVED").en).toBe("To disburse");
    expect(rules.statusWords("CLOSED_SHORT").en).toBe("Settled short");
  });

  test("before it is submitted it has no number: the page says Draft, never a piece of its id", () => {
    const html = voucher({ number: "7f3a9c1e", draft: true, status: "DRAFT", status_words: rules.statusWords("DRAFT") });
    expect(html).not.toContain("7f3a9c1e");
    expect(text(html)).toContain("Payment Request Draft");
  });

  test("the voucher prints the words and not the code", () => {
    const html = voucher({ status: "PARTIALLY_DISBURSED", status_words: rules.statusWords("PARTIALLY_DISBURSED") });
    expect(html).toContain("Part paid");
    expect(html).not.toContain("PARTIALLY_DISBURSED");
  });
});

/* ── 3. The budget on every row ─────────────────────────────────────────── */

describe("the voucher shows the budget it draws on", () => {
  test("the owner's three lines, with what each leaves behind", () => {
    const html = voucher();
    // Said once over the figures, so a row holds figures only.
    expect(html).toContain("Requested Expenses, VAT Included (XAF)");
    // The first line's 150 000 is claimed in full against a 150 000 budget line.
    expect(cells(html, "Frais portuaires")).toEqual({ Requested: "150 000", Budget: "150 000", Claimed: "0", "Remaining After": "0" });
    expect(cells(html, "Droits de douane").Requested).toBe("2 500 000");
    expect(cells(html, "Manutention au terminal").Budget).toBe("198 000");
  });

  test("an over-claim prints its negative balance rather than hiding it", () => {
    // The figure the approver must refuse. `assertFundable` enforces it; the
    // paper has to SHOW it, or the refusal arrives with no explanation.
    const html = voucher({
      lines: [{
        label: "Port charges", qty: 1, unit: 200000, tax: null, amount: 200000, claim: 200000,
        justification_required: false,
        budget: { approved: 150000, committed: 0, remaining: 150000, after: -50000 },
      }],
    });
    expect(cells(html, "Port charges")["Remaining After"]).toBe("-50 000");
  });

  test("an overhead request drops the block entirely rather than printing dashes", () => {
    const html = voucher({
      category: "OVH", costing_ref: null,
      lines: [{ label: "Office supplies", qty: 1, unit: 40000, tax: 19.25, amount: 40000, claim: 47700, justification_required: false, budget: null }],
    });
    expect(html).not.toContain("Remaining After");
    expect(html).not.toContain("Claimed");
    // The claim itself still prints — dropping the budget must not drop the money.
    expect(html).toContain(">47 700<");
  });

  test("the costing reference and its revision are on the page", () => {
    // The legacy's COSTING REF row: a reader who queries a figure needs to know
    // which sheet it came from, and which version of it was approved.
    expect(box(voucher(), "Costing")).toBe("CST-2026-0012 · rev. 2");
    expect(box(voucher({}, "fr"), "Chiffrage")).toBe("CST-2026-0012 · rév. 2");
    // Revision 1 is the only revision — printing "rev. 1" is noise.
    expect(box(voucher({ costing_revision: 1 }), "Costing")).toBe("CST-2026-0012");
  });
});

/* ── 4. The requisitioner ───────────────────────────────────────────────── */

describe("the legacy's requisitioner grid, kept", () => {
  test("name, matricule, department and job title", () => {
    expect(boxes(voucher())[0]).toEqual({ label: "Requested By", value: PERSON, sub: "EMP-137 · Chef de quai · Opérations" });
  });

  test("the name is printed once, not twice", () => {
    // Once among the facts; the box they sign in is the only other place.
    const said = boxes(voucher()).filter((b) => b.value.includes(PERSON));
    expect(said.map((b) => b.label)).toEqual(["Requested By"]);
  });

  test("a requester with no employee record prints their name and nothing under it", () => {
    // Never three dashes at a cashier who is trying to match a face to a row.
    const html = voucher({ party: { name: "Autre Nom", lines: [] }, requisitioner: { name: "Autre Nom", staff_no: null, department: null, job_title: null } });
    expect(boxes(html)[0]).toEqual({ label: "Requested By", value: "Autre Nom" });
  });
});

/* ── 5. The justification obligation ────────────────────────────────────── */

describe("the justification tick reaches the paper", () => {
  test("a dagger on the line and one sentence at the foot", () => {
    const html = voucher();
    expect(html).toContain("‡ Frais portuaires");
    expect(html).toContain("must bring back the third party");
    // The line that owes nothing carries no mark.
    expect(html).toContain(">Manutention au terminal<");
  });

  test("no obliged line, no note — the sentence is not boilerplate", () => {
    const html = voucher({
      lines: [{ label: "Port charges", qty: 1, unit: 150000, tax: null, amount: 150000, claim: 150000, justification_required: false, budget: null }],
    });
    expect(html).not.toMatch(/third party|‡/);
  });

  test("the dictionary answers only where nobody has", async () => {
    // It inverts silently: swap the condition and either nothing is filled in,
    // or the box a person unticked comes back.
    const asked = [];
    const client = {
      query: async (_sql, [ids]) => ({
        rows: asked.push(ids) && [
          { dictionary_item_id: "always", receipt_requirement: "ALWAYS_REQUIRED", requires_justification: false },
          { dictionary_item_id: "maybe", receipt_requirement: "CONDITIONALLY_REQUIRED", requires_justification: false },
        ],
      }),
    };
    const out = await service.applyCatalogueObligations(client, [
      // A line that says nothing takes the dictionary's answer.
      { dictionary_item_id: "always" },
      { dictionary_item_id: "always", justification_required: null },
      // "It depends" is not an obligation — a flag raised on a maybe is noise.
      { dictionary_item_id: "maybe" },
      // Unticked by a person, though the dictionary always wants a receipt.
      { dictionary_item_id: "always", justification_required: false },
      // Ticked by a person on a maybe.
      { dictionary_item_id: "maybe", justification_required: true },
      // No charge of the dictionary: a free-typed line keeps what it was given.
      { dictionary_item_id: null, justification_required: true },
    ]);
    expect(out.map((l) => l.justification_required)).toEqual([true, true, false, false, true, true]);
    expect(asked).toEqual([["always", "maybe"]]);
  });

  test("lines that all say yes or no are not looked up", async () => {
    const client = { query: async () => { throw new Error("nothing to ask"); } };
    const lines = [{ dictionary_item_id: "always", justification_required: false }, { dictionary_item_id: "maybe", justification_required: true }];
    await expect(service.applyCatalogueObligations(client, lines)).resolves.toEqual(lines);
  });

  test("no dictionary items means no query and the lines come back untouched", async () => {
    let called = false;
    const client = { query: async () => { called = true; return { rows: [] }; } };
    const lines = [{ dictionary_item_id: null, justification_required: false }];
    await expect(service.applyCatalogueObligations(client, lines)).resolves.toEqual(lines);
    expect(called).toBe(false);
  });
});

/* ── 5b. The order the lines are read in ────────────────────────────────── */

describe("lines and payments come back in a meaningful order", () => {
  const repo = require("../../src/modules/costing/cash_request/cash_request.repo");
  /** A client that records the SQL rather than running it. */
  const spy = () => { const sql = []; return { sql, query: async (q) => { sql.push(q); return { rows: [] }; } }; };

  test("lines are ordered by line_no, not by uuid", async () => {
    // This read was `ORDER BY cash_request_line_id` — a uuid: stable, and
    // meaningless. It is not only cosmetic: `applySpend` falls back to matching
    // BY POSITION when a caller sends no line ids, so under the old ordering
    // spend could be recorded against the wrong line, silently, in the one
    // workflow where the numbers are the point.
    const c = spy();
    await repo.listLines(c, "id");
    expect(c.sql[0]).toContain("ORDER BY line_no, cash_request_line_id");
  });

  test("payments carry a tie-break, because the receipt is numbered from it", async () => {
    // `paid_on` is a DATE. Two instalments released on one day would order
    // arbitrarily, and two receipts could each claim to be the second — with
    // two different balances, both sealed.
    const c = spy();
    await repo.listPayments(c, "id");
    expect(c.sql[0]).toContain("ORDER BY p.paid_on, p.created_at, p.cash_request_payment_id");
  });
});

/* ── 6. The payments ────────────────────────────────────────────────────── */

describe("a part-paid request says so on paper", () => {
  test("the tranche, the running balance and whether it was acknowledged", () => {
    const html = voucher();
    expect(html).toContain("Disbursements (XAF)");
    // The balance runs DOWN the column so nobody has to subtract.
    expect(html).toMatch(/>1 000 000<\/td><td[^>]*>1 848 000</);
    expect(summary(html).slice(-2)).toEqual([["Already Disbursed", "1 000 000"], ["Balance to Disburse (XAF)", "1 848 000"]]);
  });

  test("an unacknowledged tranche is named as one — it is what the treasurer chases", () => {
    const html = voucher({
      payments: [{ no: 1, paid_on: "2026-07-28", amount: 1000000, balance: 1848000, received_at: null, received_ack_kind: null }],
    });
    expect(html).toContain("Pending");
  });

  test("an unpaid voucher does not restate its total twice", () => {
    const html = voucher({ payments: [], paid_total: 0, balance: 2848000 });
    expect(html).not.toContain("Already Disbursed");
    expect(html).not.toContain("Disbursements");
    expect(summary(html)).toEqual([["Total Payable (XAF)", "2 848 000"]]);
  });
});

/* ── 7. The seals ───────────────────────────────────────────────────────── */

describe("three seals on the voucher, and ruled boxes when there are none", () => {
  test("an unsealed voucher can still be signed — by hand, in three places", () => {
    const html = voucher({ seals: [] });
    // Validating is a visa, not a signature (owner Q20). A fourth box would
    // misdescribe who decided.
    expect(signers(html)).toEqual(expect.arrayContaining(["Requested By", "Approved By", "Disbursed By"]));
    expect(html).not.toContain("Validated By");
  });

  test("the seals replace the ruled lines and each names its own decision", () => {
    const html = voucher({
      seals: [seal("DISBURSED", "Disbursed", "Troisième Nom"), seal("REQUESTED", "Requested", "Prénom Nom"), seal("APPROVED_PAYMENT", "Approved for payment", "Autre Nom")],
    });
    // Each in the box of what they did, whatever the order they signed in.
    const strip = html.slice(html.indexOf('class="strip"'));
    const at = ["Requested By", "Prénom NOM", "Approved By", "Autre NOM", "Disbursed By", "Troisième NOM"].map((w) => strip.indexOf(w));
    expect(at.every((n) => n > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(strip).toContain("Approved for payment");
    expect(strip).not.toContain("Name, signature");
  });

  test("the transitions that seal are the requestor and the approver, and nobody else", () => {
    // Guards the MAP itself, because adding a key is a one-line change that
    // puts a fourth signature on every voucher this tenant ever prints.
    expect(rules.TRANSITION_SEAL).toEqual({ SUBMITTED: "REQUESTED", APPROVED: "APPROVED_PAYMENT" });
    // VALIDATED is a real state — this is not passing because the status is
    // misspelt. It simply does not sign.
    expect(Object.keys(rules.NEXT)).toContain("VALIDATED");
    expect(rules.TRANSITION_SEAL.VALIDATED).toBeUndefined();
    // The third signatory signs by DISBURSING, not by a status change: money
    // has to actually leave, and the seal belongs to that act.
    expect(rules.DISBURSE_SEAL).toBe("DISBURSED");
    expect(rules.RECEIPT_SEAL).toBe("CASH_RECEIVED");
  });

  test("every reason the code signs under is one the migration seeds", () => {
    // `signInternal` refuses an unlisted `sign_reason` with 422, and the seal
    // is best-effort — so a code that never reached `signature_reason` would
    // lose every signature silently, with one line in the log.
    const sql = require("fs").readFileSync(
      require("path").join(__dirname, "../../migrations/tenant/12773_cash_request_signature_policy.sql"),
      "utf8",
    );
    const used = [...Object.values(rules.TRANSITION_SEAL), rules.DISBURSE_SEAL, rules.RECEIPT_SEAL];
    for (const code of used) {
      // APPROVED_PAYMENT ships with 10772; the other three are seeded here.
      if (code === "APPROVED_PAYMENT") continue;
      expect(sql).toContain(`'${code}'`);
    }
  });
});

/* ── 8. What the voucher's seal attests to ──────────────────────────────── */

describe("the voucher's canonical payload", () => {
  const doc = () => ({
    number: "DF-2026-0007", date: "2026-07-27", status: "APPROVED",
    dossier_ref: "SBX-2026-0001", currency: "XAF", category: "OPS",
    beneficiary: "DHL", cost_center: null, method: "BANK",
    costing_id: "c-1", costing_ref: "CST-2026-0012", costing_revision: 2,
    party: { name: "Jean Mballa", lines: [] },
    lines: [{ label: "Port charges", costing_line_id: "cl-1", qty: 1, unit: 150000, tax: null, justification_required: true, amount: 150000 }],
    totals: { subtotal: 2848000, vat_total: 0, total_payable: 2848000 },
  });

  test("re-pointing a claim at a different budget line breaks the seal", () => {
    // It moves no figure on the page and changes which budget it consumes.
    const before = canonical.hash("CASH_REQUEST", doc());
    const after = doc();
    after.lines[0].costing_line_id = "cl-2";
    expect(canonical.hash("CASH_REQUEST", after)).not.toBe(before);
  });

  test("clearing a justification tick breaks the seal", () => {
    // It erases a duty somebody signed for.
    const before = canonical.hash("CASH_REQUEST", doc());
    const after = doc();
    after.lines[0].justification_required = false;
    expect(canonical.hash("CASH_REQUEST", after)).not.toBe(before);
  });

  test("the live budget and the payments are NOT attested", () => {
    // What the file has left changes as OTHER requests are approved, and each
    // instalment is attested by its own receipt. Hashing either would report an
    // untouched voucher as amended on somebody else's action.
    const before = canonical.hash("CASH_REQUEST", doc());
    const after = doc();
    after.lines[0].budget = { approved: 1, committed: 2, remaining: 3, after: 4 };
    after.payments = [{ no: 1, amount: 1000000 }];
    after.budget_totals = { remaining: 0 };
    expect(canonical.hash("CASH_REQUEST", after)).toBe(before);
  });

  test("a repriced line breaks the seal", () => {
    const before = canonical.hash("CASH_REQUEST", doc());
    const after = doc();
    after.lines[0].unit = 160000;
    expect(canonical.hash("CASH_REQUEST", after)).not.toBe(before);
  });

  test("the STATUS is not attested, where the costing's is", () => {
    /*
     * The one place these two documents must differ, and getting it wrong is
     * silent. A costing ENDS at APPROVED_LOCKED, so hashing its status is
     * hashing a fact that never moves again. A cash request goes on to
     * PARTIALLY_DISBURSED, DISBURSED and JUSTIFIED, days or weeks after the
     * approver signed — so with `status` in the payload every seal on every
     * voucher in the product reads AMENDED the moment the first franc moves.
     *
     * That is not hypothetical: it was the behaviour, found by walking a
     * request through two instalments against a real database. All three seals
     * went AMENDED on the second one.
     */
    const before = canonical.hash("CASH_REQUEST", doc());
    for (const status of ["PARTIALLY_DISBURSED", "DISBURSED", "JUSTIFIED", "CLOSED_SHORT"]) {
      expect(canonical.hash("CASH_REQUEST", { ...doc(), status })).toBe(before);
    }
    // The costing keeps its own, and this is the assertion that says the
    // asymmetry is deliberate rather than an oversight in one of the two.
    const costing = { number: "C-1", date: "2026-01-01", status: "APPROVED_LOCKED", lines: [], totals: {} };
    expect(canonical.hash("COSTING", { ...costing, status: "REJECTED" }))
      .not.toBe(canonical.hash("COSTING", costing));
  });
});

/* ── 9. The receipt ─────────────────────────────────────────────────────── */

describe("the payment receipt", () => {
  test("it carries the request, the approval date, what was paid and what is left", () => {
    const html = receipt();
    expect(box(html, "Payment Request")).toBe("DF-2026-0007");
    // Documents print dd/mm/yyyy — the 27th of July, as a Douala accountant
    // reads it. The stored value is still the ISO "2026-07-27" above.
    expect(box(html, "Approved On")).toBe("27/07/2026");
    expect(summary(html)).toEqual([["Amount Disbursed (XAF)", "1 000 000"], ["Request Total", "2 848 000"], ["Disbursed to Date", "1 000 000"], ["Balance to Disburse (XAF)", "1 848 000"]]);
  });

  test("a request paid in one tranche does not print '1 / 1'", () => {
    const html = receipt({ instalment_count: 1, instalment_no: 1 });
    expect(html).not.toContain("Instalment");
  });

  test("two signatures, not three — the requestor already signed the request", () => {
    expect(signers(receipt({ seals: [] })).slice(-2)).toEqual(["Disbursed By", "Received By"]);
    expect(receipt({ seals: [] })).not.toContain("Approved By");
  });

  test("the balance is attested — a receipt whose balance can be restated proves nothing", () => {
    const doc = {
      number: "DF-2026-0007 / R1", date: "2026-07-28", currency: "XAF",
      dossier_ref: "SBX-2026-0001", request_number: "DF-2026-0007",
      request_approved_at: "2026-07-27", party: { name: "Jean Mballa", lines: [] },
      amount: 1000000, request_total: 2848000, paid_to_date: 1000000, balance: 1848000,
      method: "CASH", treasury_account: "Caisse principale",
    };
    const before = canonical.hash("CASH_PAYMENT_RECEIPT", doc);
    expect(canonical.hash("CASH_PAYMENT_RECEIPT", { ...doc, balance: 0 })).not.toBe(before);
    expect(canonical.hash("CASH_PAYMENT_RECEIPT", { ...doc, amount: 999999 })).not.toBe(before);
  });

  test("its number is derived from the request's, so the two read as one file", () => {
    expect(receipt()).toContain("DF-2026-0007 / R1");
  });
});

/* ── 10. Both documents print in French without an English word ─────────── */

describe("a French document prints no English", () => {
  test("the voucher", () => {
    const html = voucher({}, "fr");
    expect(html).toContain("Demande de décaissement");
    expect(html).toContain("Reste après");
    expect(html).not.toMatch(/Remaining After|Total Payable|Requested By/);
  });

  test("the receipt", () => {
    const html = receipt({}, "fr");
    expect(html).toContain("Reçu de décaissement");
    expect(html).toContain("Reste à décaisser");
    expect(html).not.toMatch(/Balance to Disburse|Received By/);
  });
});
