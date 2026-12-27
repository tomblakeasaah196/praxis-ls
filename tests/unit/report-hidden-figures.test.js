"use strict";

/**
 * What a role hides stays hidden on a report, whichever way it leaves: on
 * screen, in a file, on paper. The file's own page masked its margin; the same
 * figures went out whole through the reports.
 */

const mockMasked = jest.fn();
jest.mock("../../src/shared/cache/identity-cache", () => ({
  ...jest.requireActual("../../src/shared/cache/identity-cache"),
  getMaskedFieldKeys: (...a) => mockMasked(...a),
  getGrants: async () => [{ can_read: true }],
}));
jest.mock("../../src/services/spreadsheet", () => ({
  ...jest.requireActual("../../src/services/spreadsheet"),
  resolveContext: async (client) => { mockAsked.push(client.schema); return null; },
}));
const mockAsked = [];

const controller = require("../../src/modules/vault/report/report.controller");
const service = require("../../src/modules/vault/report/report.service");
const templates = require("../../src/modules/documents/template/template.service");
const library = require("../../src/modules/vault/document_vault/document_vault.library");
const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const { text } = require("../helpers/printed-paper");

const FILES = [
  { dossier_id: "d-1", ref: "OPS-1", status: "OPEN", billed_ttc: 1100, billed_ht: 1000, actual_cost: 389, gross_margin: 611, margin_percent: 61.1 },
  { dossier_id: "d-2", ref: "OPS-2", status: "OPEN", billed_ttc: 550, billed_ht: 500, actual_cost: 278, gross_margin: 222, margin_percent: 44.4 },
];
const ONE_FILE = { dossier: { ref: "OPS-1", status: "OPEN" }, money: { service_ht: 1000, actual_cost: 389, dossier_margin: 611, margin_percent: 61.1 } };
/** Every way of writing the margins above. 833 is their total. */
const MARGINS = /61\.1|44\.4|\b611\b|\b222\b|\b833\b/;

/** A request with the app's one connection: whichever of the two asks last decides which schema answers. */
function request(over = {}) {
  let open = null;
  const lane = (name, schema) => async (fn) => {
    if (open) throw new Error(`${name} asked inside ${open}: both now answer from one schema`);
    open = name;
    try { return await fn({ schema, query: async () => ({ rows: [] }) }); } finally { open = null; }
  };
  return { user: { user_id: "u-1", role_ids: ["r-1"] }, env: "sandbox", params: {}, query: {}, body: {}, tenantDb: lane("tenantDb", "sandbox"), identityDb: lane("identityDb", "live"), ...over };
}

/** What a handler answers: the JSON it sends, or the file. */
const answer = (handler, req) => new Promise((resolve, reject) => {
  const res = { status: () => res, setHeader: () => res, json: resolve, send: (buffer) => resolve(buffer.toString("utf8")) };
  handler(req, res, reject);
});

let printed;
beforeEach(() => {
  mockAsked.length = 0;
  printed = null;
  mockMasked.mockResolvedValue(["dossier.margin"]);
  jest.spyOn(service, "run").mockImplementation(async (_c, { reportKey, params }) => ({ report_key: reportKey, params, data: reportKey === "dossier_360" ? ONE_FILE : FILES }));
  jest.spyOn(service, "runSaved").mockImplementation(async () => ({ report_key: "dossier_margin_portfolio", params: {}, data: FILES }));
  jest.spyOn(templates, "renderPdfFromData").mockImplementation(async (_c, { docType, data }) => {
    printed = text(registry.get(docType).build(data, { ...kit.defaults(), language: "en" }, { legal_name: "Exemple Logistique SARL" }, null));
    return { doc_id: "v-1" };
  });
});
afterEach(() => jest.restoreAllMocks());

const WAYS = [
  ["run on screen", "run", { params: { key: "dossier_margin_portfolio" } }],
  ["one file's summary", "run", { params: { key: "dossier_360" }, query: { dossier_id: "d-1" } }],
  ["a saved one", "runSaved", { params: { id: "s-1" } }],
  ["a spreadsheet", "runExport", { params: { key: "dossier_margin_portfolio" }, query: { format: "csv" } }],
];

describe("a margin a role does not see", () => {
  test.each(WAYS)("is blank: %s", async (_, handler, over) => {
    const said = JSON.stringify(await answer(controller[handler], request(over)));
    expect(said).not.toMatch(MARGINS);
    expect(said).toMatch(/OPS-1/);
    expect(said).toMatch(/1000/); // what was billed is not what is hidden
  });

  test.each(WAYS)("is there for whoever may see it: %s", async (_, handler, over) => {
    mockMasked.mockResolvedValue([]);
    expect(JSON.stringify(await answer(controller[handler], request(over)))).toMatch(MARGINS);
    // The managing director is never masked, whatever the setting says.
    mockMasked.mockResolvedValue(["dossier.margin"]);
    expect(JSON.stringify(await answer(controller[handler], request({ ...over, user: { user_id: "u-2", is_ceo: true } })))).toMatch(MARGINS);
  });

  test("on paper it is an empty cell, in the total too, and never a margin of 0", async () => {
    await answer(controller.runPdf, request({ params: { key: "dossier_margin_portfolio" } }));
    expect(printed).not.toMatch(MARGINS);
    expect(printed).toMatch(/OPS-1 Open 1 000 389 OPS-2 Open 500 278 Total 1 500 667(?! 0)/);

    await answer(controller.runPdf, request({ params: { key: "dossier_360" } }));
    expect(printed).toMatch(/Actual Cost 389/);
    expect(printed).not.toMatch(/File Margin|61\.1|611/);
  });

  test("on paper it is there for whoever may see it, with its total", async () => {
    mockMasked.mockResolvedValue([]);
    await answer(controller.runPdf, request({ params: { key: "dossier_margin_portfolio" } }));
    expect(printed).toMatch(/Total 1 500 667 833/);
  });

  // The paper is filed with the reports, where a second reader of them could open it.
  test("a print filed by someone who sees margins does not open for someone who does not", async () => {
    const reach = await library.reachFor({}, { user_id: "u-1", role_ids: ["r-1"] });
    expect(reach.marginHidden).toBe(true);
    const kept = /COALESCE\(dv\.doc_type, ''\) <> ALL\(([^)]*)\)/;
    const [, types] = kept.exec(library.readable(reach, []));
    expect(types.match(/\w+(?=')/g).sort()).toEqual(["balance_sheet", "dossier_360", "dossier_margin_portfolio", "income_statement"]);
    expect(library.readable({ ...reach, marginHidden: false }, [])).not.toMatch(kept);
  });
});

// Asked in the middle of the other, the rights re-pinned the connection to LIVE, and a TEST export wore LIVE's brand.
test("an export asks for the reader's rights before it reads the brand, and reads it where the figures are", async () => {
  await answer(controller.runExport, request({ params: { key: "dossier_margin_portfolio" }, query: { format: "csv" } }));
  expect(mockAsked).toEqual(["sandbox"]);
});
