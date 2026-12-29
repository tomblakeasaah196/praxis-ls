/**
 * EVERY PAPER ON ONE PAGE (owner, 22/12/2026: "a document goes beyond one page
 * only on very rare occasions"). doc/DOCUMENT_TEMPLATES_PLAN.md §0.
 *
 * Each kind of document is laid out from its own example, in French and in
 * English, unsigned and signed, under a full letterhead with a logo, and with a
 * dozen of whatever it lists. It must hold one page, at a size of type that can
 * be read. The heights are worked out, not measured, so this needs no browser;
 * `scripts/dev/measure-instrument.js` checks the sum against a real print.
 *
 * WHEN IT FAILS: make room in the document. Only what is truly long goes on to a
 * second page, and is named in LONG with what makes it long.
 */
"use strict";

const { TEMPLATES } = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const blocks = require("../../src/services/documents/templates/letterhead-blocks");
const { READABLE } = require("../../src/services/documents/templates/sheet");
const { sampleIn } = require("../../src/services/documents/templates/sample-language");
const { signableDocTypes } = require("../../src/modules/vault/document_vault/document_vault.types");

const DOZEN = 12;
/** Papers a dozen of something makes truly long, or that are long by nature. */
const LONG = {
  COMMS_CERTIFIED_EXPORT: "a whole conversation, with what proves it",
  "EMPLOYMENT_CONTRACT.articles": "the wording of an agreement",
  "SIGNATURE_CERTIFICATE.parties": "the evidence of a dozen signers",
  "SIGNATURE_CERTIFICATE.acts": "the evidence of a dozen signers",
  "SIGNATURE_CERTIFICATE.challenges": "the evidence of a dozen signers",
};
/** The payslip has its own height model and floor: its look is the approved one, and is not touched. */
const floorOf = (type) => (type === "PAYSLIP" ? kit.FIT_FLOOR : READABLE);

const ACCOUNT = {
  treasury_account_id: "t", is_primary: true, show_on_documents: true, status: "ACTIVE", is_active: true, kind: "BANK", currency: "XAF",
  bank_name: "Example Bank", holder_name: "Exemple Logistique SARL", account_number: "10005 00001 00000000000 00", iban: "CM21 1000 5000 0100 0000 0000 000", swift_bic: "EXAMCMCX",
};
const entity = {
  legal_name: "Exemple Logistique SARL", legal_form: "SARL", share_capital: 100000000, share_capital_currency: "XAF",
  niu: "M000000000000X", rccm: "RC/DLA/2020/B/0000", email: "info@example.com", phone: "+237 200 000 000", website: "www.example.com",
  address_lines: ["1000, Avenue des Exemples, Akwa", "BP 1000, Douala"], letterhead_sources: { treasuryAccounts: [ACCOUNT] },
};
const logo = "data:image/png;base64,x";
const cfgIn = (language) => kit.mergeCfg({ accent: "#F5821F", logo_url: logo }, {
  language, letterhead: blocks.compose({ entity, addresses: [], logo_url: logo }, language), base_currency: "XAF", currencies: { XAF: { decimals: 0 }, EUR: { decimals: 2 } },
});
const VERIFY = { url: "https://erp.example.com/v/A4B7K92MXQ1P", code: "A4B7K92MXQ1P", qrSvg: "<svg></svg>" };
/** Who signs each paper, and as what. Any other is signed by us and by the other side. */
const SIGNED_AS = {
  ACCOUNT_OPENING: ["REVIEWED_ACCEPTED"], CASH_REQUEST: ["REQUESTED", "APPROVED_PAYMENT", "DISBURSED"], CASH_PAYMENT_RECEIPT: ["DISBURSED", "CASH_RECEIVED"],
  COSTING: ["ACKNOWLEDGED", "APPROVED_DISPATCH"], PAYSLIP: ["ISSUED", "ACKNOWLEDGED"],
  // Our own books: whoever approved it, and nobody outside.
  BANK_RECONCILIATION: ["APPROVED_DISPATCH"], CASH_COUNT_SHEET: ["APPROVED_DISPATCH"], RECONCILIATION_STATEMENT: ["APPROVED_DISPATCH"],
  // What has already happened, by the same rule.
  ...Object.fromEntries(["PAYMENT_RECEIPT", "GOODS_RECEIVED", "GRN", "CYCLE_COUNT_SHEET", "TRIP_SHEET", "WORK_ORDER", "DEPOSIT_INVOICE", "REGIE_ADVANCE", "SOP_DOCUMENT"].map((type) => [type, ["APPROVED_DISPATCH"]])),
};
const THEIRS = new Set(["REVIEWED_ACCEPTED", "CASH_RECEIVED"]);
const sealsOf = (type) => (SIGNED_AS[type] || ["APPROVED_DISPATCH", "REVIEWED_ACCEPTED"]).map((reasonCode, i) => ({
  party: THEIRS.has(reasonCode) ? "EXTERNAL" : "INTERNAL", forParty: "Exemple", signerName: ["Jean Mballa", "Awa Mbarga", "Paul Ngando"][i], signerRole: "Directeur général",
  // The company's own seal and the signer's name stamp beside it: the tallest a signature gets.
  reasonCode, reason: "Approuvé", signedAt: "22/12/2026", contentHash: "7c72bd0a", companySealB64: "eA==", nameStampB64: "eA==", ...VERIFY,
}));

const copyOf = (value) => JSON.parse(JSON.stringify(value));
const pages = (html) => html.split('class="sheet"').length - 1;
const size = (html) => Number(/class="doc" style="--k:([\d.]+)/.exec(html)[1]);

/** Every list of records in an example, as `[path, a copy of the example with a dozen of them]`. */
function* dozens(sample) {
  if (Array.isArray(sample)) return;
  const lists = Object.entries(sample).flatMap(([key, value]) => {
    if (Array.isArray(value)) return [[[key], value]];
    return value && typeof value === "object" ? Object.entries(value).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [[key, k], v]) : [];
  }).filter(([, list]) => list.length && list.length < DOZEN && typeof list[0] === "object");
  for (const [path, list] of lists) {
    const copy = copyOf(sample);
    const holder = path.slice(0, -1).reduce((o, k) => o[k], copy);
    holder[path.at(-1)] = Array.from({ length: DOZEN }, (_, i) => copyOf(list[i % list.length]));
    yield [path.join("."), copy];
  }
}

const signable = new Set(signableDocTypes());
const types = Object.keys(TEMPLATES).filter((type) => !LONG[type]);

describe.each(types)("%s", (type) => {
  test.each(["fr", "en"])("%s: one page, readable, with a dozen of whatever it lists", (language) => {
    const cfg = cfgIn(language);
    const print = (data, seals) => TEMPLATES[type].build(seals ? { ...data, seals } : data, cfg, entity, seals ? VERIFY : null);
    const sample = sampleIn(TEMPLATES[type].sampleData, language);
    const cases = [["as in its example", sample], ...[...dozens(sample)].filter(([path]) => !LONG[`${type}.${path}`])];
    const said = [];
    for (const [what, data] of cases) {
      for (const seals of signable.has(type) ? [null, sealsOf(type)] : [null]) {
        const html = print(data, seals);
        if (pages(html) !== 1 || size(html) < floorOf(type)) said.push(`${what}${seals ? ", signed" : ""}: ${pages(html)} page(s), size ${size(html)}`);
      }
    }
    expect(said).toEqual([]);
  });
});

test("what is allowed a second page still exists", () => {
  for (const key of Object.keys(LONG)) {
    const [type, list] = key.split(".");
    expect(TEMPLATES[type]).toBeDefined();
    if (list) expect(Array.isArray(TEMPLATES[type].sampleData[list])).toBe(true);
  }
});
