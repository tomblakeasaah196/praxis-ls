"use strict";

/**
 * The costing sheet as a DOCUMENT — what it must say, and what it must not.
 *
 * WHAT THESE PIN, and why each is a defect that has already happened once.
 *
 * 1. THE DOC TYPE IS REGISTERED. `COSTING` had a template and a projection and
 *    was never in `DOC_TYPES`, so `assertDocType` threw 422 UNKNOWN_DOC_TYPE
 *    and `document_vault.capture()` refused it: the sheet could be previewed
 *    and printed and could never be FILED. Nothing failed loudly — the capture
 *    is best-effort at every call site — so no approved costing in any tenant
 *    has a vault copy of what was approved. A registry test is the only thing
 *    that keeps that from coming back.
 *
 * 2. NO RAW ENUM ON A4. The legacy sheet printed `SUBMITTED_FOR_VALIDATION` at
 *    a person. Statuses leave the rules as a {fr, en} pair and the template
 *    picks a side.
 *
 * 3. VAT IS AN AMOUNT, AND A DÉBOURS SAYS WHY IT HAS NONE. The legacy column
 *    was a percentage, so a mispriced line could only be found with a
 *    calculator; and its VAT box defaulted to ticked, which is how its sample
 *    sheet charges 19.25% VAT on a customs duty.
 *
 * 4. UPSTREAM VAT IS DISCLOSED AND IN NO TOTAL. The Maersk case: we pay
 *    119,250, we re-bill 119,250, and the 19,250 inside it was never ours.
 *
 * 5. THE EQUIPMENT IS IN THE DESCRIPTION. Demurrage is one line per container
 *    type, so without it the sheet prints "Demurrage" twice with two different
 *    amounts and no way to tell which box is which.
 *
 * 6. THE SEAL ATTESTS TO THE BUDGET. Line identity in the canonical payload
 *    includes the container type, and nature includes `is_disbursement` —
 *    editing either after approval must invalidate the seal.
 *
 * Every assertion reads the OUTPUT of the template or the RETURN of a pure
 * function. Reading the plumbing is what let an unregistered doc type survive.
 */

const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const paper = require("../helpers/printed-paper");
const canonical = require("../../src/services/signatures/canonical");
const rules = require("../../src/modules/costing/costing/costing.rules");
const {
  DOC_TYPES,
  isDocType,
  assertDocType,
  moduleKeyForDocType,
  signaturePolicyFor,
} = require("../../src/modules/vault/document_vault/document_vault.types");

const TPL = registry.get("COSTING");

/** The entity as the RENDERER receives it — derived lines, not raw columns. */
const ENTITY = {
  legal_name: "EXEMPLE LOGISTIQUE SARL",
  address_lines: ["12 rue de l'Exemple", "PO Box 4521, Douala, Cameroon"],
  identifiers: [{ kind: "RCCM", number: "RC/DLA/2019/B/1234" }, { kind: "NIU", number: "M0209SBX0001" }],
  city: "Douala",
  niu: "M0209SBX0001",
};

const cfgFor = (language, extra = {}) => kit.mergeCfg({}, { language, ...extra });
const dataWith = (patch = {}) => ({ ...JSON.parse(JSON.stringify(TPL.sampleData)), ...patch });

/**
 * The document WITHOUT its stylesheet. `kit.shell` inlines a stylesheet whose
 * comments are legitimately in English, so a grep over the raw string finds
 * English words on a French document that never prints one.
 */
const body = (html) => String(html).replace(/<style>[\s\S]*?<\/style>/g, "");

/**
 * Money is formatted with `toLocaleString("fr-FR")`, whose thousands separator
 * is U+202F (narrow no-break space) — not the space a test literal contains.
 * An assertion written with a plain space fails against a page that is
 * correct, so every space-like character is normalised here rather than
 * pasting invisible ones into the expectations below.
 */
const norm = (html) => String(html).replace(/[\u00a0\u202f\u2009]/g, " ");
const render = (patch = {}, language = "en") =>
  norm(body(TPL.build(dataWith(patch), cfgFor(language), ENTITY, null)));

/* ── 1. The doc type exists ──────────────────────────────────────────────── */

describe("COSTING is a registered doc type", () => {
  test("the vault accepts it — capture() used to refuse the only document this module makes", () => {
    expect(isDocType("COSTING")).toBe(true);
    expect(assertDocType("COSTING")).toBe("COSTING");
  });

  test("reading it follows MOD-46, not the Settings grant", () => {
    // `moduleKeyForDocType` falls back to MOD-70 for anything unregistered, so
    // an unregistered costing was readable only by whoever administered the
    // application — and by everyone who did.
    expect(moduleKeyForDocType("COSTING")).toBe("MOD-46");
    expect(DOC_TYPES.COSTING.module).toBe("costing/costing");
  });

  test("it is signable, but not wet", () => {
    const p = signaturePolicyFor("COSTING");
    expect(p.signable).toBe(true);
    // The wet path cannot be applied by a transition at all.
    expect(p.allowsWet).toBe(false);
  });
});

/* ── 2. Statuses in words ────────────────────────────────────────────────── */

describe("the status is said out loud", () => {
  test("the rules answer with a pair, never a joined string", () => {
    expect(rules.statusWords("APPROVED_LOCKED")).toEqual({ fr: "Approuvé", en: "Approved" });
    // An unknown status echoes rather than resolving to a blank: a sheet in a
    // state nobody has named must still print something the reader can report.
    expect(rules.statusWords("WHAT")).toEqual({ fr: "WHAT", en: "WHAT" });
  });

  test("the enum never reaches the page", () => {
    const html = render({ status: "SUBMITTED_FOR_VALIDATION", status_words: rules.statusWords("SUBMITTED_FOR_VALIDATION") });
    expect(html).toContain("To validate");
    expect(html).not.toContain("SUBMITTED_FOR_VALIDATION");
  });

  test("a French sheet prints French alone", () => {
    const html = render({ status_words: rules.statusWords("APPROVED_LOCKED") }, "fr");
    expect(html).toContain("Approuvé<");
    expect(html).not.toContain("Approved");
  });
});

/* ── A charge nobody has priced yet (15842) ──────────────────────────────── */

describe("a charge with no price says so, and never reads as one that costs nothing", () => {
  const lines = [
    { label: "Haulage", qty: 1, unit: 150000, amount: 150000 },
    { label: "Toll", qty: 2, unit: 0, amount: 0, price_missing: true },
    { label: "Escort", qty: 1, unit: 0, amount: 0 },
  ];
  const patch = { lines, totals: { total_ht: 150000, vat_total: 0, total_ttc: 150000 } };
  /** The figures of one line, as its row prints them. */
  const cells = (html, name) => [...html.split("<tr").find((r) => r.includes(name)).matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)]
    .slice(-4).map(([, cell]) => cell.replace(/<[^>]+>/g, "").trim());

  test("in English and in French, with nothing in its totals and its VAT; a typed 0 is a price", () => {
    const en = render(patch);
    expect(cells(en, "Toll")).toEqual(["No price yet", "", "", ""]);
    expect(cells(en, "Escort")).toEqual(["0", "0", "0", "0"]);
    expect(en).toContain("1 line has no price yet: the total does not count it.");
    const fr = render(patch, "fr");
    expect(cells(fr, "Toll")).toEqual(["Pas encore de prix", "", "", ""]);
    expect(fr).toContain("1 ligne n'a pas encore de prix : le total ne la compte pas.");
  });

  test("a sheet with every price says nothing of it", () => {
    expect(render({ ...patch, lines: lines.filter((l) => !l.price_missing) })).not.toContain("no price yet");
  });

  test("the list of what changed since the approval says it too", () => {
    const amendment = {
      has_changes: true, removed: [], changed: [{ label: "Toll", was_amount: 5000, amount: 0, price_missing: true }],
      added: [{ label: "Weighing", amount: 0, price_missing: true }],
    };
    expect(render({ ...patch, amendment })).toContain("Toll 5 000 → No price yet · + Weighing No price yet");
  });
});

/* ── 3. VAT is an amount, with no word beside it ─────────────────────────── */

describe("the VAT column is an amount and nothing else", () => {
  test("a service of ours shows no VAT: what we sell it at is the quotation's (owner, 31/12/2026)", () => {
    // 2 × 500,000, sold at 19.25%.
    const row = render().split("<tr").find((r) => r.includes("Sea freight") && r.includes("1 000 000"));
    expect(row).toMatch(/>1 000 000<[\s\S]*>0<[\s\S]*>1 000 000</);
    expect(row).not.toContain("192 500");
  });

  test("the VAT its supplier bills on a service of ours is said beside it, and in the cash, never in the cost", () => {
    const lines = TPL.sampleData.lines.map((l) => (l.is_disbursement ? l : { ...l, upstream_vat: 192500 }));
    const totals = { ...TPL.sampleData.totals, recoverable_vat: 192500, cash_budget: 1631750 };
    for (const [language, said] of [
      ["en", ["Supplier's VAT we recover: 192 500", "Cash budget: 1 631 750 XAF. It counts the supplier's VAT we recover, which is not a cost: 192 500 XAF."]],
      ["fr", ["TVA fournisseur récupérée : 192 500", "Budget de trésorerie : 1 631 750 XAF. Il compte la TVA fournisseur que nous récupérons, qui n'est pas un coût : 192 500 XAF."]],
    ]) {
      const html = render({ lines, totals }, language);
      for (const words of said) expect(paper.text(html)).toContain(words);
      expect(paper.boxes(html).find((b) => /^(Total Planned Cost|Coût prévu total)/.test(b.label))).toMatchObject({ value: "1 439 250" });
    }
    expect(paper.text(render())).not.toMatch(/Cash budget|we recover/);
  });

  test("a company that recovers no VAT has it in the cost, and nothing to recover (16642)", () => {
    const lines = TPL.sampleData.lines.map((l) => (l.is_disbursement ? l : { ...l, upstream_vat: 192500, vat_in_cost: true }));
    const totals = { ...TPL.sampleData.totals, vat_total: 211750, upstream_vat_total: 211750, total_ttc: 1631750 };
    for (const [language, said] of [["en", "Supplier VAT in the Cost 211 750"], ["fr", "TVA fournisseur dans le coût 211 750"]]) {
      const text = paper.text(render({ lines, totals, amount_in_words: 1631750 }, language));
      expect(text).toContain(said);
      expect(text).toContain("1 192 500");
      expect(text).not.toMatch(/we recover|récupér|Cash budget|Budget de trésorerie/);
    }
  });

  test.each(["en", "fr"])("a débours shows its supplier VAT as a figure, no word in brackets (CST-07, %s)", (language) => {
    // 45'HC surestaries: 100,000 net, 19,250 supplier VAT, re-billed at cost.
    const html = render({}, language);
    expect(html).toContain(">19 250<");
    for (const word of ["(supplier)", "(fournisseur)", "(PT)"]) expect(html).not.toContain(word);
    // Whose VAT it is stays said once, beside the total.
    expect(html).toContain(language === "fr" ? "TVA fournisseur sur débours" : "Supplier VAT on Disbursements");
  });

  test("a débours with no VAT shows 0, an amount like every other line (owner, 23/12/2026)", () => {
    for (const [language, name, words] of [["en", "Customs duties &amp; taxes", "No VAT"], ["fr", "Droits et taxes de douane", "Sans TVA"]]) {
      const html = render({}, language);
      expect(html).not.toContain(words);
      const row = html.split("<tr").find((r) => r.includes(name));
      expect(row).toMatch(/>0</);
      expect(row).not.toContain("%");
    }
  });

  test("the débours sub-total sits inside the totals — at cost, not 'untaxed'", () => {
    const html = render();
    expect(paper.text(html)).toContain("Subtotal, Before VAT 1 420 000 of which disbursements, at cost: 420 000");
    // The old label claimed débours were untaxed; they are budgeted now.
    expect(html).not.toContain("untaxed");
  });
});

/* ── 3b. One currency per sheet (meeting 5) ───────────────────────────────── */

describe("the sheet has ONE currency: named over its columns and on the total", () => {
  test("the headings name the currency; lines and sub-totals carry bare figures", () => {
    const html = render();
    for (const heading of ["Unit Price (XAF)", "Total HT (XAF)", "Supplier's VAT (XAF)", "Cost (XAF)", "Total Planned Cost (XAF)"]) expect(html).toContain(`>${heading}<`);
    // A line amount, a line unit and the sub-total: no currency beside them.
    expect(html).toContain(">1 000 000<");
    expect(html).toContain(">500 000<");
    expect(html).toContain(">1 420 000<");
    expect(html).not.toMatch(/1 000 000 XAF|500 000 XAF|1 420 000 XAF/);
  });

  test("the total is written out, in the currency's own words", () => {
    const html = render();
    expect(paper.boxes(html).find((b) => b.label.startsWith("Total Planned Cost"))).toMatchObject({ value: "1 439 250", words: "ONE MILLION FOUR HUNDRED THIRTY-NINE THOUSAND TWO HUNDRED FIFTY CFA FRANCS" });
    expect(html.match(/XAF/g)).toHaveLength(5);
  });

  test("a sheet in another currency prints its one rate to XAF under the total", () => {
    const eur = { currency: "EUR", exchange_rate: 655.957 };
    const html = render(eur);
    expect(html).toContain(">Total Planned Cost (EUR)<");
    expect(html).toContain("1 EUR = 655.957 XAF");
    expect(render(eur, "fr")).toContain("1 EUR = 655,957 XAF");
    // A sheet in francs has no rate to say.
    expect(render()).not.toContain("1 XAF =");
  });
});

/* ── 4. The supplier's VAT is budgeted into the total ─────────────────────── */

describe("débours VAT is in the total, and named", () => {
  test("the cost is before VAT, and the VAT suppliers charge on what is paid for the client", () => {
    expect(paper.text(render())).toContain("Supplier VAT on Disbursements 19 250");
  });

  test("a sheet signed when our own VAT was counted prints as it did", () => {
    const old = { with_our_vat: true, totals: { ...TPL.sampleData.totals, vat_total: 211750, total_ttc: 1631750 }, amount_in_words: 1631750 };
    const html = render(old);
    for (const words of [">192 500<", ">211 750<", ">VAT (XAF)<", ">Total TTC (XAF)<", "of which supplier VAT on disbursements"]) expect(html).toContain(words);
    expect(paper.boxes(html).find((b) => b.label.startsWith("Total Estimate, VAT Included"))).toMatchObject({ value: "1 631 750" });
    expect(render({ ...old, totals: { ...old.totals, upstream_vat_total: 0 } })).not.toContain("of which supplier VAT on disbursements");
  });

  test("ONE remark line explains disbursements, however many — then the pricer's own note", () => {
    // Owner decision, 28 Sep 2026: a sentence per pass-through line was nine
    // near-identical lines on SBX-CST-2026-0001. One line says what (PT) means.
    const html = render();
    expect(html.match(/Disbursements are re-billed at cost/g)).toHaveLength(1);
    expect(html).toContain("Carrier rate confirmed on 25/07");
    expect(html.indexOf("Carrier rate confirmed")).toBeGreaterThan(html.indexOf("Disbursements are re-billed"));
  });
});

/* ── 5. The equipment, and the facts ─────────────────────────────────────── */

describe("the sheet names what it is pricing", () => {
  test("a per-container charge names its box", () => {
    // Two demurrage lines that differ only by equipment are unreadable without
    // it — and demurrage IS one line per container type.
    expect(render()).toContain("Demurrage, 45' HC");
    expect(render({}, "fr")).toContain("Surestaries, 45' HC");
  });

  test("the shipment facts print, and an empty one is omitted rather than dashed", () => {
    const html = render();
    expect(html).toContain(TPL.sampleData.bl_mawb);
    expect(html).toContain("Antwerp");
    const bare = render({ bl_mawb: null, pol: null, pod: null, eta: null, incoterm: null, carrier: null });
    expect(bare).not.toContain("B/L");
    // A page of dashes reads as a broken render, not as a file with less on it.
    expect(bare).not.toContain("Port of loading");
  });

  test("the counterparty is named — the payload the portal reads", () => {
    expect(paper.box(render(), "Client")).toBe(TPL.sampleData.party.name);
  });

  test("a quantity is grouped like the amounts beside it, and a file's own words stay as typed", () => {
    const facts = { CARGO_WEIGHT: { label: "Weight", value: "54,000 kg" }, CARGO_PACKAGES: { label: "Packages", value: "1,250" }, CARGO_MARKS: { label: "Marks", value: "LOT 12,500 A" } };
    const html = render({ shipment: { facets: facts, facet_order: Object.keys(facts) } });
    expect([paper.box(html, "Weight"), paper.box(html, "Packages"), paper.box(html, "Marks")]).toEqual(["54 000 kg", "1 250", "LOT 12,500 A"]);
  });

  test("the place of collection prints before the origin, once (OPS-4)", () => {
    const facets = { COLLECTION: { label: "Place of Collection", value: "Suzhou" }, FINAL_DELIVERY: { label: "Place of Delivery", value: "Yaound\u00e9", parts: [{ key: "place_delivery", value: "Yaound\u00e9" }] } };
    const html = render({ shipment: { facets, facet_order: Object.keys(facets) } });
    expect(paper.box(html, "Place of Collection")).toBe("Suzhou");
    expect(html.indexOf("Suzhou")).toBeLessThan(html.indexOf("Antwerp"));
    expect(html.split("Yaound\u00e9").length).toBe(2);
    expect(render({ shipment: { facets: { COLLECTION: { label: "Place of Collection", value: "Antwerp" } } } })).not.toContain("Place of Collection");
  });

  test("an Incoterm frozen with an older form's words prints in today's", () => {
    const html = render({ incoterm: "DAP", shipment: { facets: { INCOTERM: { label: "Incoterm", value: "DAP \u2014 Delivered At Place" } } } });
    expect(paper.box(html, "Incoterm")).toBe("DAP (Delivered at Place)");
  });
});

/* ── 5b. The shipment, in the service's own words ────────────────────────── */

describe("the shipment and the client read like a person wrote them", () => {
  const AIR = (fr) => ({
    facets: {
      ORIGIN: { label: fr ? "Origine" : "Origin", value: "Shanghai, China", parts: [{ key: "origin_airport", label: fr ? "Aéroport de départ" : "Origin airport", value: "Shanghai, China" }] },
      DESTINATION: { label: "Destination", value: "Douala, Cameroon", parts: [
        { key: "dest_airport", label: fr ? "Aéroport d'arrivée" : "Destination airport", value: "Douala, Cameroon" },
        { key: "place_delivery", label: "Place of delivery", value: "0b5c3cd8-d8c2-462f-bc02-be79e18d1336" },
      ] },
    },
    groups: [{ code: "TRANSPORT", fields: [{ key: "place_delivery", value: "0b5c3cd8-d8c2-462f-bc02-be79e18d1336", display: "Rue Pau, Akwa, Douala" }] }],
  });
  const sheet = (lang) => render({
    pol: "Shanghai, China", pod: "Douala, Cameroon", incoterm: "FCA", carrier: null, bl_mawb: null, eta: null,
    shipment: { ...AIR(false), facets_fr: AIR(true).facets },
    client_block: { name: "Baobab Trading", address: "Rue Pau, Douala", country: { en: "Cameroon", fr: "Cameroun" } },
  }, lang);

  test("an air file names airports, never ports of loading, and says where the goods are delivered", () => {
    const en = sheet("en");
    expect(en).toContain("Origin airport");
    expect(en).toContain("Destination airport");
    expect(en).not.toMatch(/Port of (loading|discharge)/);
    // The address in words, never the place's id.
    expect(en).toContain("Rue Pau, Akwa, Douala");
    expect(en).not.toContain("0b5c3cd8");
    expect(sheet("fr")).toContain("Aéroport de départ");
  });

  test("the Incoterm and the country are named, in the sheet's language", () => {
    expect(sheet("en")).toContain("FCA (Free Carrier)");
    expect(sheet("en")).toContain("Rue Pau, Douala, Cameroon");
    expect(sheet("fr")).toContain("FCA (Franco transporteur)");
    expect(sheet("fr")).toContain("Rue Pau, Douala, Cameroun");
  });
});

/* ── 6. The seals ────────────────────────────────────────────────────────── */

describe("the seals", () => {
  const SEAL = (reason) => ({
    forParty: ENTITY.legal_name,
    reason,
    signerName: "Jean Mbarga",
    signerRole: "Operations Officer",
    signedAt: "28 juil. 2026, 09:12 WAT",
    method: "Session",
    docRef: "CST-2026-0012",
    contentHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    code: "A4B7K92MXQ1P",
    qrSvg: '<svg id="seal-qr"></svg>',
  });

  const APPROVED = ["Approved By"];

  test("one approver, one box: the approval's seal, and not the submission's (CST-08)", () => {
    const html = render({
      seals: [{ ...SEAL("Accusé de réception"), reasonCode: "ACKNOWLEDGED", signerName: "Awa Preparer" }, { ...SEAL("Approuvé pour expédition"), reasonCode: "APPROVED_DISPATCH" }],
    });
    // In a costing's own words, not the signature's (E2E-59).
    expect(paper.signers(html).filter((t) => /By$/.test(t))).toEqual(APPROVED);
    expect(html).not.toContain("Accusé de réception");
    // Whoever submitted it is named at the top instead.
    expect(paper.box(html, "Prepared By")).toBe("Awa Preparer");
  });

  test("a seal with no reason code (an older row) fills the last box, never one more", () => {
    const html = render({ seals: [SEAL("Approuvé pour expédition")] });
    expect(html.match(/class="seal/g)).toHaveLength(1);
    expect(html).toContain("Jean MBARGA");
  });

  test("a validator's seal from before that step was retired still prints", () => {
    const html = render({
      seals: [{ ...SEAL("Examiné et accepté"), reasonCode: "REVIEWED_ACCEPTED" }, { ...SEAL("Approuvé pour expédition"), reasonCode: "APPROVED_DISPATCH" }],
    });
    expect(paper.signers(html).filter((t) => /By$/.test(t))).toEqual(["Checked By", "Approved By"]);
  });

  test("an unsealed sheet still offers somewhere to sign, and says whose it is", () => {
    // A DRAFT printed for a desk review has nobody to seal it yet, and a page
    // with neither seals nor signature lines cannot be signed at all.
    const html = render({ seals: [] }, "fr");
    expect(html.match(/class="seal-reserve"/g)).toHaveLength(1);
    // In a costing's own words (E2E-59), and whose box it is.
    expect(paper.signers(html)).toContain("Approuvé par");
    expect(html).toContain('<div class="ln">Operations Manager</div>');
    expect(paper.box(html, "Préparé par")).toBe("Jean Mballa");
  });

  test("a line manager's box is named in the sheet's language", () => {
    const approvals = [{ kind: "VALIDATE", by_line_manager: true }, { kind: "APPROVE", role: "Operations Manager" }];
    expect(render({ approvals })).toContain("Line manager");
    const fr = render({ approvals }, "fr");
    expect(fr).toContain("Responsable hiérarchique");
    expect(fr).toContain("Vérifié par");
  });

  test("a sheet whose projection says nothing of a chain still prints one box, and no empty preparer", () => {
    const html = render({ approvals: undefined, prepared_by: null, seals: [] });
    expect(paper.signers(html).filter((t) => /By$/.test(t))).toEqual(APPROVED);
    expect(html).not.toContain("Prepared By");
  });

  test("names off the record are escaped", () => {
    const html = render({ prepared_by: "<b>x</b>", approvals: [{ kind: "APPROVE", name: "<i>y</i>", title: "<u>z</u>", at: { en: "03 Sep 2026", fr: "03 sept. 2026" } }] });
    for (const raw of ["<b>x</b>", "<i>y</i>", "<u>z</u>"]) expect(html).not.toContain(raw);
  });

  test("whoever approved without a seal is named, with their function and the moment", () => {
    const html = render({ seals: [], approvals: [{ kind: "APPROVE", role: "Finance Manager", name: "Marthe Eyenga", title: "Chief Accountant", at: { en: "03 Sept 2026, 16:47", fr: "03 sept. 2026, 16:47" } }, { kind: "APPROVE", role: "Operations Manager" }] });
    expect(paper.text(html)).toContain("Approved By Marthe EYENGA Chief accountant 03 Sept 2026, 16:47 Approved By Operations Manager");
  });

  test("the company's seal and the signer's stamp print when they put them on", () => {
    const html = render({ seals: [{ ...SEAL("Approuvé pour expédition"), reasonCode: "APPROVED_DISPATCH", companySealB64: "data:image/png;base64,AAAA", nameStampB64: "data:image/png;base64,BBBB" }] });
    expect(html).toContain('class="cseal" src="data:image/png;base64,AAAA"');
    expect(html).toContain('class="nstamp" src="data:image/png;base64,BBBB"');
  });

  test("one QR a page: the approval's seal, else the sheet's own while it waits", () => {
    const own = { url: "https://co.example/v/A4B7K92MXQ1P", code: "A4B7K92MXQ1P", qrSvg: '<svg id="own-qr"></svg>' };
    const page = (seals) => body(TPL.build(dataWith({ seals }), cfgFor("en"), ENTITY, own));
    const waiting = page([{ ...SEAL("Acknowledged"), reasonCode: "ACKNOWLEDGED" }]);
    expect(waiting).toContain("own-qr");
    expect(waiting).not.toContain("seal-qr");
    const approved = page([{ ...SEAL("Approved for dispatch"), reasonCode: "APPROVED_DISPATCH" }]);
    expect(approved).toContain("seal-qr");
    expect(approved).not.toContain("own-qr");
  });

  test("a sealed step reads in a costing's words, not the seal's generic reason (E2E-59)", () => {
    const sealed = (reasonCode, reason) => render({ seals: [{ ...SEAL(reason), reasonCode }] }, "fr");
    expect(sealed("APPROVED_DISPATCH", "Approuvé pour expédition")).toContain("Approuvé par");
    expect(sealed("APPROVED_DISPATCH", "Approuvé pour expédition")).not.toContain("Approuvé pour expédition");
    expect(sealed("REVIEWED_ACCEPTED", "Examiné et accepté")).toContain("Vérifié par");
    // A signature given for another reason keeps its own words.
    expect(sealed("OTHER", "Lu et approuvé")).toContain("Lu et approuvé");
  });
});

/* ── 7. What the seal attests to ─────────────────────────────────────────── */

describe("the canonical payload", () => {
  const base = {
    number: "CST-1", date: "2026-07-27", status: "APPROVED_LOCKED", dossier_ref: "SBX-1",
    currency: "XAF", exchange_rate: 1, party: { name: "Exemple Trading SARL", lines: [] },
    carrier: "Exemple Line", incoterm: "CIF", bl_mawb: "EXLU1", pol: "Antwerp", pod: "Douala", eta: "2026-08-14",
    lines: [
      { label: "Surestaries", container_type: "40'DRY", qty: 1, unit: 100000, tax: null, is_disbursement: true, upstream_vat: 0, amount: 100000 },
      { label: "Surestaries", container_type: "20'DRY", qty: 1, unit: 60000, tax: null, is_disbursement: true, upstream_vat: 0, amount: 60000 },
    ],
    totals: { total_ht: 160000, vat_total: 0, total_ttc: 160000, disbursement_total: 160000, upstream_vat_total: 0 },
  };
  const h = (d) => canonical.hash("COSTING", d);

  test("swapping two per-container amounts changes the hash", () => {
    // Without `container_type` in the line, these two payloads are the same
    // multiset of labels and amounts, and moving the 40' price onto the 20'
    // would leave a signed sheet reading as unchanged.
    const swapped = {
      ...base,
      lines: [
        { ...base.lines[0], unit: 60000, amount: 60000 },
        { ...base.lines[1], unit: 100000, amount: 100000 },
      ],
    };
    expect(h(swapped)).not.toBe(h(base));
  });

  test("the box's printed name is NOT attested, its code is", () => {
    // Every sheet sealed before the name was printed must still read as intact.
    const [first, second] = base.lines;
    const named = { ...first, container: { en: "40' Dry", fr: "40' Dry" } };
    expect(h({ ...base, lines: [named, second] })).toBe(h(base));
    expect(h({ ...base, lines: [{ ...first, container_type: "45'HC" }, second] })).not.toBe(h(base));
  });

  test("flipping a line's nature changes the hash, though no amount moved", () => {
    const reclassified = {
      ...base,
      lines: [{ ...base.lines[0], is_disbursement: false }, base.lines[1]],
    };
    expect(h(reclassified)).not.toBe(h(base));
  });

  test("changing the shipment changes the hash — the same charges, a different commitment", () => {
    expect(h({ ...base, pod: "Kribi" })).not.toBe(h(base));
  });

  test("the exchange rate is attested — a foreign-currency budget has an XAF value", () => {
    expect(h({ ...base, exchange_rate: 600 })).not.toBe(h(base));
  });

  test("the remarks are NOT attested — a note to the validator is not a term", () => {
    expect(h({ ...base, remarks: "anything at all" })).toBe(h(base));
  });

  test("the amendment summary is NOT attested — it is a derived view, not the commitment", () => {
    // Hashing it would make every seal read AMENDED the moment somebody
    // touched a line, which is the opposite of what the status means.
    expect(h({ ...base, amendment: { has_changes: true, added: [], changed: [], removed: [] } })).toBe(h(base));
  });
});
