"use strict";

/**
 * The transit order is a ONE-PAGE, MONOLINGUAL, SIGNED instrument, printed on
 * the approved design (sheet.js, the payslip's and the quotation's).
 *
 * Those are contracts, not preferences, and each has been broken in production:
 *
 *   · the rendered order ran to two pages, putting the signature boxes alone on
 *     page 2, so the sheet the client stamped and returned carried no cargo, no
 *     declared value and no customs regime on it;
 *   · a tenant configured `fr` still received "Ordre de transit / Transit
 *     order", because the projection pre-joined both languages before the
 *     template could pick one;
 *   · an air order printed its flight under "Vessel" and its air waybill under
 *     "Bill of lading", whatever carried the goods.
 *
 * Every assertion here reads the OUTPUT. What the page measures on real paper is
 * checked by eye and by printing (scripts/dev/measure-instrument.js); what is
 * pinned here is the page count and the scale the sheet itself works out.
 */

const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const rules = require("../../src/modules/operations/transit_order/transit_order.rules");

const TPL = registry.get("TRANSIT_ORDER");

/**
 * The entity as the RENDERER receives it: derived lines, not raw columns.
 *
 * `address_lines` and `identifiers` are assembled by
 * `modules/master/entity-letterhead.service` from the entity's structured
 * `entity_address` and registration rows — the same function the entity
 * dossier previews with. The legacy `address` / `rccm` / `niu` columns are
 * kept here to prove the fallback still renders for an unmigrated tenant.
 */
const ENTITY = {
  legal_name: "EXEMPLE LOGISTIQUE SARL",
  address_lines: ["1000, Avenue des Exemples, Akwa", "PO Box 1000, Douala, Cameroun"],
  identifiers: [
    { kind: "RCCM", number: "RC/DLA/2019/B/1234" },
    { kind: "NIU", number: "M0123456789A" },
  ],
  address: "1000, Avenue des Exemples, Akwa\nPO Box 1000, Douala, Cameroun",
  city: "Douala",
  rccm: "RC/DLA/2019/B/1234",
  niu: "M0123456789A",
  email: "operations@example.com",
  phone: "+237 233 000 000",
  bank_block: { bank: "BANQUE EXEMPLE DOUALA", account: "10005-00001-12345678901-23" },
};

const VERIFY = {
  url: "https://example.com/v/A4B7K92MXQ1P",
  code: "A4B7K92MXQ1P",
  qrSvg: '<svg id="verify-qr"></svg>',
};

const SEAL = {
  forParty: ENTITY.legal_name,
  position: { n: 1, of: 1 },
  reason: "Approuvé pour expédition",
  signerName: "Jean Mbarga",
  signerRole: "Directeur Commercial",
  signedAt: "27 juil. 2026, 14:35 WAT",
  method: "Vérifié par code e-mail",
  docRef: "DEMO-TRO-2026-0019",
  contentHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  code: "A4B7K92MXQ1P",
  qrSvg: '<svg id="seal-qr"></svg>',
};

const cfgFor = (language, extra = {}) => kit.mergeCfg({}, { language, ...extra });
const dataWith = (patch = {}) => ({ ...JSON.parse(JSON.stringify(TPL.sampleData)), ...patch });

/** Cargo lines with a description long enough to wrap, the realistic worst case. */
const lines = (n) =>
  Array.from({ length: n }, (_, i) => ({
    marks: `SCC/2026/${40 + i}`,
    packages: String(10 + i),
    label: "Sacs de ciment EXEMPLE 50kg palettisés, film étirable",
    weight: `${2 + i} t`,
    value_amount: 1000000 * (i + 1),
  }));

/**
 * The document WITHOUT its stylesheet.
 *
 * `kit.shell` inlines the whole sheet stylesheet, and that stylesheet
 * legitimately contains English words in its comments. A grep over the raw
 * string therefore finds "Import" on a French document that never prints it —
 * the assertion inverted. Everything below is a claim about what PRINTS.
 */
const body = (html) => String(html).replace(/<style>[\s\S]*?<\/style>/g, "");
/** The pages of the print, and the scale each is set at. */
const pages = (html) => body(html).split('<div class="sheet"').length - 1;
const scale = (html) => Number(String(html).match(/--k:([\d.]+)/)[1]);

/* ── 1. One page ─────────────────────────────────────────────────────────── */

describe("the sheet is one page, by construction", () => {
  test("the sheet is exactly the printable height, less the rounding guard", () => {
    // 297mm of A4 less two 16mm margins is 265mm; the sheet claims 264mm.
    // The missing millimetre is not slack — layout happens in 96dpi pixels and
    // a sheet built to exactly the page height measured 265.1mm and paginated
    // to two pages, the second carrying a tenth of a millimetre of nothing.
    expect(kit.sheetHeightMm({ paper: "A4", margin_mm: 16 })).toBe(265);
    expect(kit.fitBudgetMm({ paper: "A4", margin_mm: 16 })).toBe(264);
    expect(body(TPL.build(dataWith(), cfgFor("fr"), ENTITY, VERIFY)))
      .toContain('class="sheet"');
  });

  test("the sheet's height follows the paper and the margin", () => {
    expect(kit.sheetHeightMm({ paper: "LETTER", margin_mm: 16 })).toBe(247.4);
    expect(kit.sheetHeightMm({ paper: "A4", margin_mm: 10 })).toBe(277);
    // An unknown paper falls back to A4 rather than to NaN, which would emit
    // `min-height: NaNmm` and silently un-pin the foot.
    expect(kit.sheetHeightMm({ paper: "TABLOID", margin_mm: 16 })).toBe(265);
  });

  test("a fuller order is set tighter, never truncated", () => {
    const at = (n) => {
      const html = TPL.build(dataWith({ lines: lines(n), seals: [SEAL] }), cfgFor("fr"), ENTITY, VERIFY);
      return Number(String(html).match(/--k:([\d.]+)/)[1]);
    };
    const one = at(1);
    const twenty = at(20);
    expect(one).toBeGreaterThan(twenty);
    expect(one).toBeLessThanOrEqual(1);
    // Every line still prints. This is the assertion that stops a future
    // "just cap the table at 12 rows" from passing the page-count test.
    const html = body(TPL.build(dataWith({ lines: lines(20), seals: [SEAL] }), cfgFor("fr"), ENTITY, VERIFY));
    for (const l of lines(20)) expect(html).toContain(l.marks);
  });

  test("the scale is clamped, and a nonsense estimate lands on a readable page", () => {
    expect(kit.fitScale(100, 264)).toBe(1);         // fits: never enlarged
    expect(kit.fitScale(528, 264)).toBe(0.5);       // twice too tall
    expect(kit.fitScale(100000, 264)).toBe(kit.FIT_FLOOR);
    expect(kit.fitScale(0, 264)).toBe(1);
    expect(kit.fitScale(NaN, 264)).toBe(1);
    expect(kit.fitScale(264, 0)).toBe(1);
  });

  test("blocks that cannot shrink are solved for, not scaled", () => {
    // A seal keeps its type sizes and a QR keeps its millimetres, so 29mm of
    // seal is still 29mm at k = 0.5. Folding them into one total and solving
    // `budget / content` assumes they shrink; the page then comes out ~2mm over,
    // which is a second sheet. `budget = fixed + scaling · k` is exact.
    expect(kit.fitScale(235, 264, 29)).toBe(1);       // 235 + 29 = 264 exactly
    expect(kit.fitScale(470, 264, 29)).toBe(0.5);     // (264 − 29) / 470
    // Naively dividing would have said this fits at 0.53 and it does not.
    expect(kit.fitScale(470, 264)).toBeGreaterThan(kit.fitScale(470, 264, 29));
    // Unshrinkable blocks alone over the budget: the floor, and an honest spill.
    expect(kit.fitScale(200, 264, 300)).toBe(kit.FIT_FLOOR);
    expect(kit.fitScale(200, 264, NaN)).toBe(1);
  });

  test("the emitted scale is a bare number — cfg reaches the stylesheet", () => {
    // `cfg` is merged from a tenant-saved settings row, and `--k` is
    // interpolated into a stylesheet that themes every document. A string that
    // survived to the output would be a CSS injection point.
    const html = kit.shell("x", "<i></i>", { fit: "1;} body{display:none} .x{a:b" });
    expect(html).toMatch(/--k:1"/);
    expect(html).not.toContain("display:none");
  });

  test("the signature strip may not be split across a page break", () => {
    // The one block whose whole purpose is to come back stamped.
    const css = String(kit.shell("x", "", {}));
    expect(css).toMatch(/\.strip \{[^}]*break-inside: avoid/);
    expect(css).toMatch(/\.strip \{[^}]*page-break-inside: avoid/);
  });

  test.each(["fr", "en"])("%s: a full order prints on one page, unsigned, signed and stamped", (language) => {
    const full = {
      lines: lines(8), customs_regime_other: "IM5, admission temporaire",
      instructions: "Livraison directe sous escorte douanière.\nPrévenir le client 24 heures avant.",
      declaration_ref: "D-4471/2026", lodged_date: "2026-08-01",
    };
    for (const seals of [[], [SEAL], [{ ...SEAL, companySealB64: "data:image/png;base64,AAA", nameStampB64: "data:image/png;base64,BBB" }]]) {
      const html = TPL.build(dataWith({ ...full, seals }), cfgFor(language), ENTITY, VERIFY);
      expect(pages(html)).toBe(1);
      // Never below the size the approved design calls readable.
      expect(scale(html)).toBeGreaterThanOrEqual(0.7);
    }
  });

  test("an order with more cargo than a page can hold takes another, and loses nothing", () => {
    const html = TPL.build(dataWith({ lines: lines(60) }), cfgFor("en"), ENTITY, VERIFY);
    expect(pages(html)).toBeGreaterThan(1);
    for (const l of lines(60)) expect(html).toContain(l.marks);
    expect(body(html)).toContain("Page 2 / ");
  });

  test("an optional block costs height only when it is rendered", () => {
    const k = (data) => Number(String(TPL.build(data, cfgFor("fr"), ENTITY, VERIFY)).match(/--k:([\d.]+)/)[1]);
    const bare = dataWith({ lines: lines(8), seals: [SEAL], instructions: null, declaration_ref: null });
    const full = { ...bare, instructions: "Livraison sous escorte.", declaration_ref: "D-4471/2026", lodged_date: "2026-08-01" };
    expect(k(full)).toBeLessThan(k(bare));
  });

  test("a company seal or name stamp is paid for in the estimate (14800)", () => {
    // In this half-width box a seal's stamps take a row above the signature,
    // and that row keeps its millimetres. A template that prints it must also
    // count it, or a signer who ticks "Add Company Seal" gets a second page.
    const at = (d) => Number(String(TPL.build(d, cfgFor("fr"), ENTITY, VERIFY)).match(/--k:([\d.]+)/)[1]);
    expect(at(dataWith({ lines: lines(8), seals: [{ ...SEAL, companySealB64: "data:image/png;base64,AAA" }] }))).toBeLessThan(at(dataWith({ lines: lines(8), seals: [SEAL] })));
  });

  test("the Document Templates stamp image no longer prints: the company seal replaced it", () => {
    const html = String(TPL.build(dataWith({ lines: lines(8), seals: [SEAL] }), cfgFor("fr", { signature: { image_url: "data:image/png;base64,OLDSTAMP" } }), ENTITY, VERIFY));
    expect(html).not.toContain("OLDSTAMP");
  });

  test("an unsigned copy reserves the signature box", () => {
    const html = String(TPL.build(dataWith({ lines: lines(8), seals: [] }), cfgFor("fr"), ENTITY, null));
    expect(html).toContain('class="seal-reserve"');
  });
});

/* ── 2. One language ─────────────────────────────────────────────────────── */

describe("the document comes out in ONE language", () => {
  const FRENCH_ONLY = ["Ordre de transit", "Marques et numéros", "Désignation de la marchandise", "Pièces jointes", "Facture", "Régime douanier sollicité", "Mise à la consommation", "Valeur déclarée"];
  const ENGLISH_ONLY = ["Transit Order", "Marks and Numbers", "Cargo Description", "Attached Documents", "Invoice", "Requested Customs Regime", "Home Use", "Declared Value"];

  test("a French render contains no English label, and no slash pair", () => {
    const html = body(TPL.build(dataWith({ seals: [SEAL] }), cfgFor("fr"), ENTITY, VERIFY));
    for (const word of FRENCH_ONLY) expect(html).toContain(word);
    for (const word of ENGLISH_ONLY) expect(html).not.toContain(word);
    // The specific shape the tenant complained about.
    expect(html).not.toContain("Ordre de transit / Transit");
    expect(html).not.toContain("Facture / Invoice");
  });

  test("an English render contains no French label", () => {
    const html = body(TPL.build(dataWith({ seals: [SEAL] }), cfgFor("en"), ENTITY, VERIFY));
    for (const word of ENGLISH_ONLY) expect(html).toContain(word);
    for (const word of FRENCH_ONLY) expect(html).not.toContain(word);
  });

  test("the status is a pair from the lifecycle, not a pre-joined string", () => {
    // The projection used to hand the renderer "Émis / Issued" as ONE value, so
    // `cfg.language` was powerless over it. One vocabulary, two sides, and the
    // screen and the sheet read it from the same place.
    expect(rules.statusWords("ISSUED")).toEqual({ fr: "Émis", en: "Issued" });
    expect(rules.statusWords("LODGED")).toEqual({ fr: "Déclaré", en: "Lodged" });
    // An unknown state degrades to itself rather than to undefined — a document
    // must print SOMETHING in the status box.
    expect(rules.statusWords("WAT")).toEqual({ fr: "WAT", en: "WAT" });
    expect(rules.statusWords(null)).toEqual({ fr: "", en: "" });
  });

  test("every attached-document label carries both languages, joined by neither", () => {
    for (const d of rules.SUBMITTED_DOC_TYPES) {
      expect(d.label_fr).toBeTruthy();
      expect(d.label_en).toBeTruthy();
      expect(d.label_fr).not.toContain(" / ");
      expect(d.label_en).not.toContain(" / ");
    }
  });

  test("the checklist prints EVERY field the form offers", () => {
    // The legacy form offered five boxes and its print template checked a sixth
    // it could never tick. All eight print, ticked or not: an unticked box is
    // information — it says the document was asked for and is not attached.
    const html = body(TPL.build(dataWith(), cfgFor("fr"), ENTITY, VERIFY));
    for (const d of rules.SUBMITTED_DOC_TYPES) expect(html).toContain(d.label_fr);
    // The sample must show the same checklist the real projection builds, or
    // the Studio preview under-reports the form an operator is about to send.
    expect(TPL.sampleData.documents.map((d) => d.code))
      .toEqual(rules.SUBMITTED_DOC_TYPES.map((d) => d.code));
  });

  test.each([
    ["fr", "Autre\u00a0: ", "Certificat de conformité des marchandises, établi par le laboratoire du port de chargement et visé par la douane du pays d'origine, avec la liste des lots contrôlés avant leur mise en conteneur"],
    ["en", "Other: ", "Certificate of conformity of the goods, given by the laboratory of the port of loading and stamped by the customs of the country of origin, with the list of the lots checked before they were loaded"],
  ])("%s: \"Other\" prints the name it was given, however long, still on one page (TRO-06)", (language, label, name) => {
    const documents = TPL.sampleData.documents.map((x) => (x.code === "OTHER" ? { ...x, on: true, name } : x));
    for (const patch of [{ documents }, { documents, seals: [SEAL], lines: lines(12) }]) {
      const html = TPL.build(dataWith(patch), cfgFor(language), ENTITY, VERIFY);
      expect(body(html)).toContain(`${label}${kit.esc(name)}</span>`);
      expect(pages(html)).toBe(1);
      expect(scale(html)).toBeGreaterThan(0.7);
    }
    // Ticked without a name, as an order approved before it was asked for.
    const unnamed = TPL.sampleData.documents.map((x) => (x.code === "OTHER" ? { ...x, on: true } : x));
    expect(body(TPL.build(dataWith({ documents: unnamed }), cfgFor(language), ENTITY, VERIFY))).toContain(`<span>${language === "fr" ? "Autres" : "Other"}</span>`);
  });

  test("a legacy 'bilingual' setting prints English alone: no document carries both (LNG-01)", () => {
    const html = body(TPL.build(dataWith(), cfgFor("bilingual"), ENTITY, VERIFY));
    expect(html).toContain("Transit Order");
    expect(html).not.toContain("Ordre de transit");
    // An election never stacks its French under the English either.
    expect(html).toContain("NOT covered by");
    expect(html).not.toContain("NON couverte");
  });

  test.each(["fr", "en"])("%s: dates are day-first and nothing the client reads carries a long dash", (language) => {
    const html = body(TPL.build(dataWith({ seals: [SEAL] }), cfgFor(language), ENTITY, VERIFY));
    expect(html).toContain("27/07/2026");
    expect(html).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(html).not.toMatch(/[\u2013\u2014]/);
  });
});

/* ── 2b. What the client authorises ──────────────────────────────────────── */

describe("the order says what is authorised, in the file's own words", () => {
  const print = (patch, language = "en") => body(TPL.build(dataWith(patch), cfgFor(language), ENTITY, VERIFY));

  test("the conveyance and its paper carry the names the file gives them", () => {
    const sea = print({});
    expect(sea).toContain("Vessel / Voyage");
    expect(sea).toContain("Bill of Lading");
    const air = {
      conveyance: "AF 946", conveyance_label: { fr: "N° de vol", en: "Flight No" },
      transport_ref: "057-1234 5675 / HAWB 88", transport_ref_label: { fr: "MAWB / HAWB", en: "MAWB / HAWB" },
    };
    expect(print(air)).toContain("Flight No");
    expect(print(air, "fr")).toContain("N° de vol");
    for (const word of ["Vessel", "Bill of Lading"]) expect(print(air)).not.toContain(word);
  });

  test("a fact the file does not hold is left out, never printed as a dash", () => {
    const html = print({ conveyance: null, transport_ref: null, departure_date: null, place_of_delivery: null });
    for (const word of ["Vessel", "Bill of Lading", "Departure Date", "Place of Delivery"]) expect(html).not.toContain(word);
  });

  test("the regime asked for prints on one line, under both its codes, and no other does", () => {
    const html = print({});
    expect(html).toContain("IMP (IM4) Home Use");
    expect(print({}, "fr")).toContain("IMP (IM4) Mise à la consommation");
    for (const other of ["IM7", "EX1"]) expect(html).not.toContain(other);
    // One of their own is written in, and an order that names none leaves the line to write on.
    const own = print({ regime_code: null, regime_words: null, customs_regime_other: "S130, special procedure" });
    expect(own).toContain("S130, special procedure");
    expect(own).not.toContain("Home Use");
    expect(print({ regime_code: null, regime_words: null, customs_regime_other: null })).toContain("Requested Customs Regime");
  });

  test("an order signed with the whole list still names the one that was ticked", () => {
    const html = print({
      regime_code: undefined, regime_words: undefined,
      regimes: [{ code: "IM4", label: { fr: "Mise à la consommation", en: "Home Use" }, on: false }, { code: "EX2", label: { fr: "Exportation temporaire", en: "Temporary Export" }, on: true }],
    });
    expect(html).toContain("EX2 Temporary Export");
    expect(html).not.toContain("Home Use");
  });

  test("the declared value stands in figures, in words and in francs", () => {
    const html = print({});
    expect(html).toContain("Declared Value (EUR)");
    expect(html).toContain("FORTY-SEVEN THOUSAND TWO HUNDRED FIFTY");
    expect(html).toContain("Equivalent");
    // In francs already: no second figure that says the same thing.
    expect(print({ currency: "XAF", declared_value: 45000000, declared_value_xaf: null })).not.toContain("Equivalent");
  });

  test("the HS codes stand in a column of their own, one that is not there when no line has a code", () => {
    const html = print({});
    expect(html).toContain("HS Code</th>");
    expect(html).toContain('class="code ink">2523.29</td>');
    expect(print({}, "fr")).toContain("Code SH</th>");
    expect(print({ lines: [{ label: "Personal effects", packages: "4", weight: "310 KG", value_amount: 500 }] })).not.toContain("HS Code");
  });

  test("a draft says so, and a cancelled order can never be taken for one", () => {
    const draft = print({ number: null, status: "DRAFT" });
    expect(draft).toContain('<div class="ref">Draft</div>');
    // Opened again to be corrected: the number stays, and nobody takes it for the approved order.
    expect(print({ number: "TRO-2026-0019", status: "DRAFT" })).toContain('<div class="ref">TRO-2026-0019 · Draft</div>');
    expect(print({ number: "TRO-2026-0019", status: "ISSUED" })).toContain('<div class="ref">TRO-2026-0019</div>');
    const cancelled = print({ status: "CANCELLED", cancel_reason: "Raised on the wrong file" });
    expect(cancelled).toContain("CANCELLED");
    expect(cancelled).toContain("Raised on the wrong file");
    expect(print({ status: "CANCELLED" }, "fr")).toContain("ANNULÉ");
  });
});

/* ── 3. The signatory box ────────────────────────────────────────────────── */

describe("the signatory box, and the engine behind it", () => {
  test("both boxes print, signed or not", () => {
    const html = body(TPL.build(dataWith(), cfgFor("fr"), ENTITY, VERIFY));
    expect(html).toContain(`Pour ${ENTITY.legal_name}`);
    expect(html).toContain("Pour Exemple Trading SARL");
    expect(html).toContain('class="strip"');
  });

  test("each party's seal stands in its own box", () => {
    const theirs = { ...SEAL, party: "EXTERNAL", signerName: "Awa Ndiaye", forParty: "Exemple Trading SARL" };
    const html = body(TPL.build(dataWith({ seals: [{ ...SEAL, party: "INTERNAL" }, theirs] }), cfgFor("en"), ENTITY, VERIFY));
    const strip = html.slice(html.indexOf('class="strip"'));
    const client = strip.indexOf("For Exemple Trading SARL");
    expect(strip.indexOf("Jean MBARGA")).toBeLessThan(client);
    expect(strip.indexOf("Awa NDIAYE")).toBeGreaterThan(client);
  });

  test("signed on paper: who signed and when, under the client's line", () => {
    const html = body(TPL.build(dataWith({ signed_date: "2026-07-29", signed_by_name: "Awa Ndiaye" }), cfgFor("en"), ENTITY, VERIFY));
    expect(html).toContain("Awa Ndiaye, 29/07/2026");
  });

  test("a signed order carries the seal, with the evidence on it", () => {
    const html = body(TPL.build(dataWith({ seals: [SEAL] }), cfgFor("fr"), ENTITY, VERIFY));
    expect(html).toContain('class="seal"');
    expect(html).toContain("Jean MBARGA");
    expect(html).toContain("Directeur commercial");
    expect(html).toContain("Approuvé pour expédition");
    // The method is on the verification page, not the paper (14800).
    expect(html).not.toContain("Vérifié par code e-mail");
    expect(html).toContain('<svg id="seal-qr">');
    expect(html).toContain("A4B7-K92M-XQ1P");
  });

  test("an UNSIGNED order carries no seal and no QR anywhere", () => {
    // The honest answer: there is nothing to verify, and a symbol resolving to
    // a 404 teaches readers that our marks do not work.
    const html = body(TPL.build(dataWith({ seals: [] }), cfgFor("fr"), ENTITY, null));
    expect(html).not.toContain('class="seal"');
    expect(html).not.toContain("A4B7-K92M-XQ1P");
  });

  test("the verification QR is printed exactly once", () => {
    // The seal carries it. The foot would carry the SAME code at the same size,
    // costing ~15mm of the height this whole rebuild exists to find.
    const signed = body(TPL.build(dataWith({ seals: [SEAL] }), cfgFor("fr"), ENTITY, VERIFY));
    expect(signed.match(/A4B7-K92M-XQ1P/g)).toHaveLength(1);
    expect(signed).toContain('<svg id="seal-qr">');
    expect(signed).not.toContain('<svg id="verify-qr">');
  });

  test("a seal inside a titled box does not print the party name twice", () => {
    const inBox = kit.sealBlock(SEAL, { language: "fr" }, { titled: true });
    expect(inBox).not.toContain(`Pour ${ENTITY.legal_name}`);
    // …and the default is unchanged, because a seal standing alone must declare
    // its side (SIGNATURE_ENGINEERING_GUIDE §3.12).
    expect(kit.sealBlock(SEAL, { language: "fr" })).toContain(`Pour ${ENTITY.legal_name}`);
  });

  test("the position in the chain survives the titled variant", () => {
    // A box header can say whose side it is. It cannot say "2 of 3".
    const two = { ...SEAL, position: { n: 2, of: 3 } };
    expect(kit.sealBlock(two, { language: "en" }, { titled: true })).toContain("2 of 3");
  });

  test("the seal never prints a verdict or an IP, wherever it sits", () => {
    // §3.12 and §3.13. A static PDF cannot know it is still valid, and this
    // page travels through a warehouse and a border post.
    const html = body(TPL.build(dataWith({ seals: [SEAL] }), cfgFor("fr"), ENTITY, VERIFY));
    for (const forbidden of ["VALID", "VALIDE", "AES_OTP", "197.210", "Vérifié ✓"]) {
      expect(html).not.toContain(forbidden);
    }
  });

  test("the company seal prints inside the signer's seal, as uploaded (14800)", () => {
    const stamped = body(TPL.build(dataWith({ seals: [{ ...SEAL, companySealB64: "data:image/png;base64,IMAGEBYTES" }] }), cfgFor("fr"), ENTITY, VERIFY));
    expect(stamped).toContain('class="cseal"');
    expect(stamped).toContain("IMAGEBYTES");
    expect(body(TPL.build(dataWith({ seals: [SEAL] }), cfgFor("fr"), ENTITY, VERIFY))).not.toContain('class="cseal"');
  });
});

/* ── 4. The letterhead and the foot ──────────────────────────────────────── */

describe("the letterhead and the foot", () => {
  test("the head says how to reach us; the foot says who we are legally", () => {
    // The legacy transit order printed no letterhead at all, which is the thing
    // clients actually complained about. But the first rebuild printed the
    // legal name, the address, RCCM and NIU at BOTH ends — a quarter of the
    // identity block on the page was duplication, on a document whose entire
    // problem is height. Head and foot now share nothing.
    //
    // 12760 replaced the sheet's own `.lh2`/`.ifoot` pair with the SHARED
    // shell — `.lhz` (a twelve-column grid) and `.sfoot` — now composed from
    // `letterhead-blocks` and used by every document this product prints, not
    // just this one. The anatomy this test guards is unchanged, which is the
    // point of the migration; only the class names moved.
    const html = body(TPL.build(dataWith(), cfgFor("fr"), ENTITY, VERIFY));
    const head = html.slice(html.indexOf('class="lhz"'), html.indexOf('class="dname"'));
    const foot = html.slice(html.indexOf('class="sfoot"'));

    expect(head).toContain(ENTITY.legal_name);
    expect(head).toContain("1000, Avenue des Exemples, Akwa");
    expect(head).toContain("PO Box 1000, Douala, Cameroun");
    expect(head).toContain("+237 233 000 000 · operations@example.com");
    expect(head).not.toContain("RCCM");
    expect(head).not.toContain("NIU");

    // One line since 14140 (meeting 5): "RCCM: … · NIU: …".
    expect(foot).toContain("RCCM\u00a0: RC/DLA/2019/B/1234 · NIU\u00a0: M0123456789A");
    expect(foot).not.toContain(ENTITY.legal_name);
    expect(foot).not.toContain("Avenue des Exemples");
  });

  test("the address prints as the structured lines the entity holds", () => {
    const html = body(TPL.build(dataWith(), cfgFor("fr"), ENTITY, VERIFY));
    expect(html).toContain('<div class="ln">1000, Avenue des Exemples, Akwa</div>');
    expect(html).toContain('<div class="ln">PO Box 1000, Douala, Cameroun</div>');
  });

  test("an entity with no structured address still prints its legacy column", () => {
    // The documents were the LAST surface reading `corporate_entity.address`.
    // A tenant that has never filled in the structured row must keep the
    // letterhead it has, so the fallback is load-bearing, not decoration.
    const legacy = { ...ENTITY, address_lines: undefined, address: "Bonabéri\nDouala, Cameroun" };
    const html = body(TPL.build(dataWith(), cfgFor("fr"), legacy, VERIFY));
    expect(html).toContain('<div class="ln">Bonabéri</div>');
    expect(html).toContain('<div class="ln">Douala, Cameroun</div>');
  });

  test("the identifiers are whatever the jurisdiction requires", () => {
    // Two hardcoded labels are correct in exactly one country. A French entity
    // carries SIREN and TVA; the foot prints what the entity's registration
    // rows actually hold.
    const french = {
      ...ENTITY,
      identifiers: [{ kind: "SIREN", number: "552 100 554" }, { kind: "TVA", number: "FR40552100554" }],
    };
    const html = body(TPL.build(dataWith(), cfgFor("fr"), french, VERIFY));
    expect(html).toContain("SIREN\u00a0: 552 100 554 · TVA\u00a0: FR40552100554");
    expect(html).not.toContain("RCCM");
  });

  test("an entity with no registration rows falls back to niu and rccm", () => {
    const legacy = { ...ENTITY, identifiers: [] };
    const html = body(TPL.build(dataWith(), cfgFor("fr"), legacy, VERIFY));
    expect(html).toContain("RCCM\u00a0: RC/DLA/2019/B/1234 · NIU\u00a0: M0123456789A");
  });

  test("identifiers_inline: false puts each identifier on its own line", () => {
    const html = body(TPL.build(dataWith(), { ...cfgFor("fr"), letterhead_config: { identifiers_inline: false } }, ENTITY, VERIFY));
    expect(html).toContain('<div class="ln">RCCM RC/DLA/2019/B/1234</div>');
    expect(html).toContain('<div class="ln">NIU M0123456789A</div>');
  });

  test("bank details are not printed on an authorisation", () => {
    // They belong on a document somebody is meant to PAY. This one travels
    // through a warehouse, a border post and a customer's filing cabinet.
    const html = body(TPL.build(dataWith(), cfgFor("fr"), ENTITY, VERIFY));
    expect(html).not.toContain("BANQUE EXEMPLE DOUALA");
    expect(html).not.toContain("10005-0006");
  });

  test("the logo is drawn when branding has one, the name when it does not", () => {
    const withLogo = body(TPL.build(dataWith(), cfgFor("fr", {
      logo: { url: "data:image/png;base64,LOGOBYTES", show: true, height_mm: 15 },
    }), ENTITY, VERIFY));
    expect(withLogo).toContain("LOGOBYTES");
    expect(body(TPL.build(dataWith(), cfgFor("fr"), ENTITY, VERIFY))).toContain('class="wordmark"');
  });

  test("the mark is sized by an explicit height, not by max-height alone", () => {
    // An <img> constrained only by max-height contributes ZERO to a flex item's
    // max-content width in Chrome, so the letterhead collapsed to 0×0 and every
    // document rendered with a logo that had loaded and was invisible.
    const css = String(kit.shell("x", "", {}));
    expect(css).toMatch(/\.lhb img\.mark \{[^}]*height: \d+mm/);
  });

  test("the foot claims the page, and says what the document is", () => {
    // "Page 1 / 1" is a literal, and it is true by construction — the sheet is
    // one page. If that ever stops holding, the label is wrong on the paper as
    // well as in the layout, which is the loud failure a silent second sheet
    // never gave anybody.
    const fr = body(TPL.build(dataWith(), cfgFor("fr"), ENTITY, VERIFY));
    expect(fr).toContain("Page 1 / 1");
    expect(fr).toContain("Autorisation de transit");
    expect(body(TPL.build(dataWith(), cfgFor("en"), ENTITY, VERIFY)))
      .toContain("Transit authorisation");
  });

  test("the reference sits under the title, and only there", () => {
    const html = body(TPL.build(dataWith(), cfgFor("fr"), ENTITY, VERIFY));
    expect(html).toContain('<div class="ref">TRO-2026-0019</div>');
    // Once on the page. It used to be under the title AND in the identity row,
    // which is the duplication the head/foot split had just removed elsewhere.
    expect(html.slice(html.indexOf("<body")).match(/TRO-2026-0019/g)).toHaveLength(1);
    expect(html).not.toContain("N° d'ordre");
    // …and the strapline is no longer competing with it for the same slot.
    const title = html.slice(html.indexOf('class="dname"'), html.indexOf('class="blk"'));
    expect(title).not.toContain("Autorisation de transit");
  });

  test("an unsigned document's foot carries the QR, since no seal holds one", () => {
    const html = body(TPL.build(dataWith({ seals: [] }), cfgFor("fr"), ENTITY, VERIFY));
    expect(html).toContain('<svg id="verify-qr">');
    expect(html).toContain("A4B7-K92M-XQ1P");
  });
});
