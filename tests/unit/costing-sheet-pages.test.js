"use strict";

/**
 * The costing sheet, as the owner specified it on 28 Sep 2026 after
 * SBX-CST-2026-0001 printed six seals, two languages and a page and a half.
 *
 *   1. Never two languages on one sheet; English unless French is picked.
 *   2. Up to 17 lines on ONE page. More than that stays on one while it can be
 *      read (22/12/2026: a paper goes past one page only on rare occasions),
 *      then goes on under the same headings.
 *   3. One box per approver in the chain, and no other (CST-08, 22/12/2026).
 *   4. One line about pass-throughs, not one per line.
 *   5. A fuller client block, and the header's VALUES in bold.
 *   6. Each shipment fact once (the first render printed Carrier twice, and
 *      the arrival date a second time in ISO).
 *
 * The sheet works out its own pages from the heights of its blocks; that those
 * heights are the browser's is proven by scripts/dev/measure-costing.js, which
 * prints for real. What is pinned here is what it decides, and everything a
 * reader can see in the HTML.
 */

const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const doc = require("../../src/services/documents/templates/costing-document");
const { shipmentFacts } = require("../../src/services/documents/templates/shipment-block");
const { READABLE } = require("../../src/services/documents/templates/sheet");
const paper = require("../helpers/printed-paper");
const fixture = require("../fixtures/costing-sheet.fixture");

jest.mock("../../src/config/logger", () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
const templateSvc = require("../../src/modules/documents/template/template.service");

const TPL = registry.get("COSTING");
const render = (n, language = "en", opts = {}) =>
  TPL.build(fixture.costing(n, { language, qrSvg: "<svg></svg>", ...opts }), kit.mergeCfg({}, { language }), fixture.ENTITY, null);
// The visible text, tags and the stylesheet stripped.
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("one page, and what happens past it", () => {
  const sheets = (html) => html.split('<div class="sheet"').slice(1);
  const size = (html) => Number(/--k:([\d.]+)/.exec(html)[1]);
  const OWN = { url: "https://co.example/v/TFQB5KV05XY2", code: "TFQB5KV05XY2", qrSvg: "<svg></svg>" };
  const STAMP = "data:image/png;base64,AAAA";
  /** Every way a sheet can be heavier: long names, several approvers, unsigned with its own code, stamped. */
  const CASES = [
    {}, { steps: 3 }, { steps: 5 }, { long: true }, { long: true, steps: 3 },
    { seals: false }, { seals: false, steps: 5 }, { seals: false, long: true, steps: 3 },
    { stamped: true, steps: 3 }, { stamped: true, long: true, steps: 4 },
  ];
  const print = (n, language, { stamped = false, ...opts } = {}) => {
    const data = fixture.costing(n, { language, qrSvg: "<svg></svg>", ...opts });
    if (stamped) data.seals = data.seals.map((x) => ({ ...x, companySealB64: STAMP, nameStampB64: STAMP }));
    return TPL.build(data, kit.mergeCfg({ logo_url: STAMP }, { language }), fixture.ENTITY, opts.seals === false ? OWN : null);
  };

  test.each(["en", "fr"])("up to 17 lines stay on one page, whatever else the sheet carries (%s)", (language) => {
    for (const opts of CASES) {
      for (const n of [1, 5, 12, 17]) {
        const html = print(n, language, opts);
        expect({ n, opts, pages: sheets(html).length }).toEqual({ n, opts, pages: 1 });
        expect(size(html)).toBeGreaterThanOrEqual(READABLE);
      }
    }
  });

  test("a longer one goes on under its headings, the totals and the boxes once, on the last page", () => {
    for (const n of [30, 40, 60, 120]) {
      const html = print(n, "en", { steps: 3 });
      const pages = sheets(html);
      expect(pages.length).toBeGreaterThan(1);
      const last = pages[pages.length - 1];
      for (const page of pages) expect(page.match(/<thead>/g)).toHaveLength(1);
      expect(html.match(/class="s-sum"/g)).toHaveLength(1);
      expect(html.match(/class="strip"/g)).toHaveLength(1);
      expect(last).toContain('class="s-sum"');
      expect(last).toContain('class="strip"');
      expect(text(last)).toContain(`Page ${pages.length} / ${pages.length}`);
      // Never a page that holds the totals alone, nor a line lost between two.
      expect(paper.priceRows(last).length).toBeGreaterThan(1);
      expect(paper.priceRows(html)).toHaveLength(n);
    }
  });
});

describe("one language per sheet", () => {
  const FRENCH = ["Désignation", "Sous-total", "TVA", "débours", "Débours", "Transporteur", "Arrêté", "Statut", "Approuvé", "Dédouanement"];
  const ENGLISH = ["Description", "Subtotal", "VAT", "disbursement", "Disbursement", "Carrier", "CFA FRANCS", "Status", "Approved", "Customs Clearance"];

  test("English: no French word on the page", () => {
    const t = text(render(11, "en"));
    for (const w of FRENCH) expect(t).not.toContain(w);
    for (const w of ["Description", "Subtotal, Before VAT", "Total Estimate, VAT Included (XAF)", "Approved", "Customs Clearance"]) expect(t).toContain(w);
  });

  test("French: no English word on the page — descriptions included", () => {
    const t = text(render(11, "fr"));
    for (const w of ENGLISH) expect(t).not.toContain(w);
    // The Dictionary's French name, not the English copy the line was saved with.
    expect(t).toContain("Dédouanement");
    expect(t).toContain("Frais de manutention terminal (THC), 45' HC");
    expect(t).not.toContain("FT45HC");
  });

  test("a description somebody typed over the Dictionary name prints as typed", () => {
    // Written before the charge was named "(Client Account)": still its name, printed as it was.
    const renamed = { en: "Customs Clearance (Client Account)", fr: "Dédouanement (pour compte client)" };
    expect(doc.lineName({ label: "Customs Clearance", label_i18n: renamed }, "fr")[0]).toBe("Dédouanement");
    expect(doc.lineName({ label: "Customs Clearance", label_i18n: renamed }, "en")[0]).toBe("Customs Clearance");
    const [name] = doc.lineName({ label: "Clearance, 2 boxes", label_i18n: { en: "Customs Clearance", fr: "Dédouanement" } }, "fr");
    expect(name).toBe("Clearance, 2 boxes");
  });

  test("no bilingual slash pairs anywhere", () => {
    expect(text(render(11, "en"))).not.toMatch(/Costing \/ Cotation|Cotation \/ Costing|Total estimé \(TTC\) \//);
  });

  test("a costing defaults to English even when the company's default is French; a pick still wins", () => {
    expect(templateSvc.resolveDocLanguage(null, {}, "fr", "COSTING")).toBe("en");
    expect(templateSvc.resolveDocLanguage(null, { language: "fr" }, "fr", "COSTING")).toBe("en");
    expect(templateSvc.resolveDocLanguage("fr", {}, "en", "COSTING")).toBe("fr");
    // Other documents keep the company's default.
    expect(templateSvc.resolveDocLanguage(null, {}, "fr", "INVOICE")).toBe("fr");
  });
});

describe("approval boxes: one per approver", () => {
  const boxes = (html) => paper.signers(html).filter((name) => name === "Approved By").length;

  test.each([1, 2, 3, 5])("a chain of %i prints that many boxes, signed or not", (steps) => {
    expect(boxes(render(5, "en", { steps }))).toBe(steps);
    expect(boxes(render(5, "en", { steps, seals: false }))).toBe(steps);
  });

  test("the seals twice over still print no box more", () => {
    const data = fixture.costing(5, { qrSvg: "<svg></svg>" });
    data.seals = data.seals.concat(data.seals.map((s) => ({ ...s, code: s.code + "X" })));
    expect(boxes(TPL.build(data, kit.mergeCfg({}, { language: "en" }), fixture.ENTITY, null))).toBe(1);
  });

  test("with four or five to sign, the seal keeps the room its QR and its name need", () => {
    for (const steps of [4, 5]) {
      const widths = [...render(5, "en", { steps }).matchAll(/<div class="sb" style="flex:([\d.]+) 1 0">/g)].map((m) => Number(m[1]));
      expect(widths).toHaveLength(steps);
      expect(widths[steps - 1]).toBe(56);
      expect(new Set(widths.slice(0, -1)).size).toBe(1);
    }
  });

  test("three steps name three people in order, the QR in the last alone", () => {
    const html = render(5, "en", { steps: 3 });
    const t = text(html);
    const at = ["Paul Ndjock ESSOMBA", "Marthe Eyenga FOUDA", "Jean-Baptiste SANDJONG"].map((n) => t.indexOf(n));
    expect(at.every((x) => x > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(t).toContain("03 Sept 2026, 16:47 UTC+1");
    expect(html.match(/class="vfy"/g)).toHaveLength(1);
    expect(html.indexOf('class="vfy"')).toBeGreaterThan(html.indexOf("Marthe Eyenga FOUDA"));
  });
});

describe("remarks: one line about disbursements, never (PT)", () => {
  test("nine débours lines, one remark line", () => {
    const t = text(render(11));
    expect(t.match(/Disbursements are re-billed at cost/g)).toHaveLength(1);
    expect(t).not.toContain("(PT)");
  });

  test("a sheet with no débours has no (PT) remark", () => {
    const data = fixture.costing(4, { qrSvg: "" });
    data.lines = data.lines.map((l) => ({ ...l, is_disbursement: false, tax: 19.25 }));
    const html = TPL.build(data, kit.mergeCfg({}, { language: "en" }), fixture.ENTITY, null);
    expect(text(html)).not.toContain("(PT) Disbursements");
  });
});

describe("the header", () => {
  test("date, file, status and who prepared it, each under its own heading", () => {
    const html = render(3);
    expect(["Date", "File", "Status", "Prepared By"].map((label) => paper.box(html, label)))
      .toEqual(["03/09/2026", "SL3213P44RG55ZSM", "Approved", "Clarisse Ebongue Mandengue"]);
  });

  test("a costing made for a request names it, where there is no file yet", () => {
    const data = { ...fixture.costing(2), dossier_ref: null, request_ref: "QR-2026-0044" };
    const html = TPL.build(data, kit.mergeCfg({}, { language: "en" }), fixture.ENTITY, null);
    expect(paper.box(html, "Request")).toBe("QR-2026-0044");
    expect(paper.box(html, "File")).toBeUndefined();
  });

  test("the client block carries code, identifiers, address, PO box, phone, email and Attn", () => {
    const t = text(render(3));
    for (const v of ["Exemple Trading SARL", "Code CL-0004", "NIU M0100CL0004", "12 rue de l'Exemple, Douala, Cameroon", "PO Box 1323", "+237 200 000 011", "logistics@trading.example", "Attention Awa Mbarga"]) {
      expect(t).toContain(v);
    }
  });
});

describe("the shipment facts, once each", () => {
  test("carrier, B/L, ETA and incoterm print once, and no date prints in ISO", () => {
    const facts = shipmentFacts(fixture.costing(1), "en");
    const labels = facts.map(([l]) => (typeof l === "string" ? l : l.en));
    for (const l of ["Carrier", "B/L · AWB", "ETA", "Incoterm"]) {
      expect(labels.filter((x) => x === l)).toHaveLength(1);
    }
    expect(labels).not.toContain("Transport Reference");
    expect(labels).not.toContain("Arrival");
    for (const [, v] of facts) expect(v).not.toMatch(/^\d{4}-\d{2}-\d{2}/);
    expect(facts.find(([l]) => l.en === "ETA")[1]).toBe("21/09/2026");
  });

  test("a facet the file's columns do not cover still prints", () => {
    const labels = shipmentFacts(fixture.costing(1), "en").map(([l]) => (typeof l === "string" ? l : l.en));
    expect(labels).toEqual(expect.arrayContaining(["Commodity", "Weight", "Customs Regime", "Declaration"]));
  });
});
