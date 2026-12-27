/**
 * The report of a file (OPS-3): "For Us" says everything and marks what the
 * client does not see; "For the Client" holds what their portal shows, and not
 * one word more. Neither holds money.
 */
"use strict";

jest.mock("../../src/modules/operations/shipment_details/shipment_details.service", () => ({ forDossier: jest.fn() }));
jest.mock("../../src/modules/operations/milestone/milestone.service", () => ({ chain: jest.fn(), takenOff: jest.fn(), resolvePolicy: jest.fn() }));
jest.mock("../../src/modules/documents/template/template.service", () => ({ resolveCfg: jest.fn() }));
jest.mock("../../src/shared/events/emit", () => ({ audit: jest.fn(), emitEvent: jest.fn() }));

const { compose } = require("../../src/modules/operations/operations_file/operations_file.report");
const shipmentDetails = require("../../src/modules/operations/shipment_details/shipment_details.service");
const milestones = require("../../src/modules/operations/milestone/milestone.service");
const templates = require("../../src/modules/documents/template/template.service");
const { audit } = require("../../src/shared/events/emit");
const { fileClosing } = require("../../packages/shared");
const kit = require("../../src/services/documents/templates/kit");
const blocks = require("../../src/services/documents/templates/letterhead-blocks");

const FILE = "00000000-0000-4000-8000-000000000001";
const entity = { legal_name: "Exemple Logistique SARL", address_lines: ["Douala"], letterhead_sources: { treasuryAccounts: [] } };
const words = (html) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");

const HEAD = {
  dossier_id: FILE, ref: "OPS-2026-0001", title: "Spare parts", status: "COMPLETED", created_at: "2026-11-28T08:00:00Z", closed_at: "2026-12-22T08:00:00Z",
  closing_reason: "Closed before the empty came back.", promised_delivery_date: "2026-12-18", entity_id: null, client_id: "c1", client_name: "Exemple Import SA",
  preferred_language: null, service_fr: "Import maritime", service_en: "Sea Import", in_charge: "Jean Mballa",
};
/** The stages as the file keeps them; the portal's own reading of them is made from the same rows. */
const STAGES = [
  // 23:30 in London is already the next day in Douala: the report counts the company's days.
  { milestone_instance_id: "m1", code: "VESSEL", stage_seq: 1, label: "Navire arrivé", label_en: "Vessel Arrived", status: "DONE", planned_due: "2026-12-05", completed_at: "2026-12-06T23:30:00Z", is_client_visible: true, public_progress_note: "A call was added at Kribi.", team_note: "Call the agent again.", way_back: null },
  { milestone_instance_id: "m2", code: "DUTY", stage_seq: 2, label: "Droits payés", label_en: "Duties Paid", status: "DONE", planned_due: "2026-12-11", completed_at: "2026-12-11T09:00:00Z", is_client_visible: false, public_progress_note: null, team_note: null, evidence_missing_reason: "The receipt comes by courier.", way_back: null },
  { milestone_instance_id: "m3", code: "DELIVERY", stage_seq: 3, label: "Livraison", label_en: "Delivery", status: "DONE", planned_due: "2026-12-25", completed_at: "2026-12-17T09:00:00Z", is_client_visible: true, is_target_lock: true, is_promised: true, public_progress_note: null, team_note: null, way_back: null },
];
const TICKETS = [{ q_ticket_id: "q1", subject: "Collection", body: "When can we collect?", created_at: "2026-12-07T08:00:00Z", raised_by: "Awa Mbarga", stage_fr: "Droits payés", stage_en: "Duties Paid", stage_shown: false }];
const REPLIES = [
  { q_ticket_id: "q1", body: "Check with customs first.", created_at: "2026-12-07T09:00:00Z", is_from_client: false, is_internal: true, author_name: "Jean Mballa" },
  { q_ticket_id: "q1", body: "On 13 December.", created_at: "2026-12-07T10:00:00Z", is_from_client: false, is_internal: false, author_name: "Jean Mballa" },
];
const MESSAGES = [{ message_id: "g1", direction: "CLIENT", body: "Is the seal intact?", created_at: "2026-12-06T08:00:00Z", client_author: "Awa Mbarga", stage_fr: "Navire arrivé", stage_en: "Vessel Arrived", stage_shown: true }];

let head;
const client = () => {
  const asked = [];
  return {
    asked,
    query: jest.fn(async (sql, params) => {
      asked.push([sql, params]);
      if (/FROM q_ticket_reply/.test(sql)) return { rows: REPLIES };
      if (/FROM q_ticket t/.test(sql)) return { rows: TICKETS };
      if (/FROM client_message_attachment/.test(sql)) return { rows: [{ message_id: "g1", kind: "IMAGE", file_name: "seal.jpg" }] };
      if (/FROM client_message m/.test(sql)) return { rows: MESSAGES };
      if (/c\.preferred_language/.test(sql)) return { rows: head ? [head] : [] };
      // The portal's reading of the file (portal.repo.clientDossierChain).
      if (/WHERE d\.dossier_id = \$1 AND d\.client_id = \$2/.test(sql)) return { rows: [{ dossier_id: FILE, promised_delivery_date: head.promised_delivery_date }] };
      if (/FROM milestone_instance/.test(sql) && /is_client_visible ORDER BY/.test(sql)) {
        return { rows: STAGES.filter((s) => s.is_client_visible).map((s) => ({ code: s.code, label: s.label, label_en: s.label_en, is_delivery: s.is_target_lock === true, status: s.status, completed_at: s.completed_at, stage_seq: s.stage_seq, progress_note: s.public_progress_note })) };
      }
      return { rows: [] };
    }),
  };
};

beforeEach(() => {
  jest.clearAllMocks();
  head = { ...HEAD };
  milestones.chain.mockResolvedValue(STAGES);
  milestones.takenOff.mockResolvedValue([{ label_fr: "Inspection", label_en: "Customs Inspection", reason: "Not asked for by customs." }]);
  milestones.resolvePolicy.mockResolvedValue({ showForecastToClient: false });
  shipmentDetails.forDossier.mockResolvedValue({
    facets: { TRANSPORT_REF: { label: "BL No", value: "MSKU7781204" }, ARRIVAL_DATE: { label: "Arrival", value: "2026-12-05" }, FINAL_DELIVERY: { label: "Final Delivery", value: "N'Djamena" } },
    facet_order: ["TRANSPORT_REF", "ARRIVAL_DATE"],
    containers: { enabled: true, lines: [{ qty: 2, container_type_fr: "40' HC", container_type_en: "40' HC", units: [] }, { qty: 1, container_type_en: "20' Dry", units: [{ container_no: "MSKU1234567", seal_no: "SL-1", out_of_port_on: "2026-12-14", returned_on: null }] }] },
  });
  templates.resolveCfg.mockImplementation(async (_c, _type, _entity, _over, { language }) => ({
    cfg: kit.mergeCfg({ accent: "#F5821F" }, { language: language || "en", letterhead: blocks.compose({ entity, addresses: [] }, language || "en"), base_currency: "XAF", currencies: {}, time_zone: "Africa/Douala" }),
    entity,
  }));
});

const report = async (over = {}) => {
  const c = client();
  const out = await compose(c, { id: FILE, reader: "us", lang: "en", whole: true, actor: { user_id: "u1" }, ...over });
  return { ...out, text: words(out.html), asked: c.asked };
};

/** LAN-01: a company may send its clients English and read its own report in French. */
test("each version follows the family of whoever reads it", async () => {
  const { familyOf } = require("../../src/services/documents/templates/families");
  const askedFor = async (reader) => {
    templates.resolveCfg.mockClear();
    await report({ reader });
    return familyOf(templates.resolveCfg.mock.calls[0][1]);
  };
  expect(await askedFor("client")).toBe("BUSINESS");
  expect(await askedFor("us")).toBe("INTERNAL");
});

describe("For Us", () => {
  test("holds every milestone with its two dates, its notes, and what the client does not see is marked", async () => {
    const { text, filename } = await report();
    expect(filename).toBe("OPS-2026-0001-report-internal.pdf");
    expect(text).toContain("Vessel Arrived A call was added at Kribi. Internal: Call the agent again. 05/12/2026 07/12/2026 2 days late");
    expect(text).toContain("Duties Paid Internal Internal: Completed without its document: The receipt comes by courier. 11/12/2026 11/12/2026 On time");
    // The delivery is measured against what was promised, not against the plan it started with.
    expect(text).toContain("Delivery 18/12/2026 17/12/2026 1 day early");
    expect(text).toContain("Taken Off This File Customs Inspection Not asked for by customs.");
    expect(text).toContain("Closed before the empty came back.");
    expect(text).toContain("Internal document, not for the client");
  });

  test("holds the questions and the answers, the oldest first, with who said them", async () => {
    const { text } = await report();
    const at = (s) => text.indexOf(s);
    expect(text).toContain("06/12/2026 09:00 · Awa Mbarga · Vessel Arrived [Photo: seal.jpg] Is the seal intact?");
    expect(text).toContain("07/12/2026 10:00 · Jean Mballa · Duties Paid · Internal Check with customs first.");
    expect(at("Is the seal intact?")).toBeLessThan(at("When can we collect?"));
    expect(at("When can we collect?")).toBeLessThan(at("On 13 December."));
  });

  test("says the shipment's facts, the dates day-first, with a door the usual order does not name, and its containers", async () => {
    const { text } = await report();
    for (const said of ["MSKU7781204", "05/12/2026", "N'Djamena", "2 x 40' HC", "MSKU1234567", "14/12/2026"]) expect(text).toContain(said);
  });

  test("somebody without the Client Inbox reads only the messages that name a milestone", async () => {
    const sent = async (whole) => (await report({ whole })).asked.find(([sql]) => /FROM client_message m/.test(sql));
    expect((await sent(false))[1]).toEqual([FILE, "c1", false]);
    expect((await sent(false))[0]).toMatch(/\$3::boolean OR m\.milestone_instance_id IS NOT NULL/);
  });
});

describe("For the Client", () => {
  test("holds nothing of ours: no internal milestone, note, answer, name, reason or delay", async () => {
    const { text } = await report({ reader: "client" });
    for (const kept of ["Duties Paid", "Call the agent", "Check with customs", "courier", "Internal", "Customs Inspection", "Taken Off", "Closed before", "Person in Charge", "late", "early"]) {
      expect(text).not.toContain(kept);
    }
    expect(text).toContain("Vessel Arrived A call was added at Kribi.");
    expect(text).toContain("Delivery 18/12/2026 17/12/2026");
    expect(text).toContain("When can we collect?");
    expect(text).toContain("On 13 December.");
    expect(shipmentDetails.forDossier).toHaveBeenCalledWith(expect.anything(), FILE, { lang: "en", clientVisibleOnly: true });
    expect(milestones.chain).not.toHaveBeenCalled();
  });

  test("is in the client's language when it is known, else in the one of whoever downloads it", async () => {
    head.preferred_language = "fr";
    const theirs = await report({ reader: "client" });
    expect(theirs.text).toContain("Rapport du dossier");
    expect(theirs.text).toContain("Navire arrivé");
    expect(theirs.text).not.toMatch(/File Report|Milestone|Vessel Arrived/);
    expect(theirs.filename).toBe("OPS-2026-0001-rapport.pdf");
    // Ours stays in our reader's language.
    expect((await report()).text).toContain("File Report");
  });

  test("a file without a client has no report for one, and says so", async () => {
    head.client_id = null;
    await expect(report({ reader: "client" })).rejects.toMatchObject({ code: "NO_CLIENT", status: 422 });
    expect((await report()).asked.some(([sql]) => /FROM client_message m/.test(sql))).toBe(false);
  });
});

test("a closed file says when it was closed: the view of the files does not hold it, the table does", async () => {
  const { text, asked } = await report();
  expect(text).toContain("Completed 22/12/2026");
  expect(asked.find(([sql]) => /d\.closed_at/.test(sql))[0]).not.toMatch(/dossier_visible/);
});

test("neither reads a cost, a price or a margin", async () => {
  for (const reader of ["us", "client"]) {
    const { asked } = await report({ reader });
    expect(asked.map(([sql]) => sql).join("\n")).not.toMatch(/costing|invoice|margin|amount|price|dossier_cost/i);
  }
});

test("who took the report out, and for whom, is kept", async () => {
  await report({ reader: "client" });
  expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "dossier.report", actorUserId: "u1", after: { for: "client", language: "en" } }));
});

test("a file that does not exist is said so, and the address must say for whom", async () => {
  head = null;
  await expect(report()).rejects.toMatchObject({ status: 404 });
  expect(fileClosing.report.safeParse({ for: "everybody" }).success).toBe(false);
  expect(fileClosing.report.safeParse({ for: "us", lang: "fr" }).success).toBe(true);
});
