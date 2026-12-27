/**
 * A road file has a route on every screen that draws one.
 *
 * It names no port: it runs from its place of collection to its place of
 * delivery. The Control Tower, the client portal, the portal's emails and a
 * file's card in the chat read the two ports only, so it had no route on any of
 * them (owner, 23/12/2026).
 */
"use strict";

const { routeFrom, routeTo, routeInWords, subjectInWords } = require("../../src/modules/operations/_shared/file-route");

const FILE = "11111111-1111-4111-8111-111111111111";
const FROM = "COALESCE(NULLIF(d.pol, ''), NULLIF(d.place_receipt, ''))";
const TO = "COALESCE(NULLIF(d.pod, ''), NULLIF(d.place_delivery, ''))";

/** A connection that records what it was asked and answers with one row. */
const client = (row = null) => {
  const sql = [];
  return { sql, query: async (text) => { sql.push(String(text)); return { rows: row ? [row] : [] }; } };
};

describe("the two ends of a file's route", () => {
  test("the port first, then the door; a blank port is no port", () => {
    expect(routeFrom("d")).toBe(FROM);
    expect(routeTo("d")).toBe(TO);
    expect(routeFrom("x")).toContain("x.place_receipt");
  });
});

describe("a paper says its route in words", () => {
  test("in the paper's language, and nothing hangs when an end is missing", () => {
    expect(routeInWords("Shanghai", "Douala", "en")).toBe("Shanghai to Douala");
    expect(routeInWords("Douala", "N'Djamena", "fr")).toBe("Douala vers N'Djamena");
    expect(routeInWords(null, "Douala", "fr")).toBe("Douala");
    expect(routeInWords("Shanghai", " ", "en")).toBe("Shanghai");
    expect(routeInWords(null, null, "en")).toBe("");
  });

  test("what it is about: the title somebody typed, else the service and its route", () => {
    const facts = { service: "Fret maritime import", from: "Shanghai", to: "Douala" };
    expect(subjectInWords(facts, "fr")).toBe("Fret maritime import, Shanghai vers Douala");
    expect(subjectInWords({ ...facts, title: " Machines pour l'usine " }, "fr")).toBe("Machines pour l'usine");
    expect(subjectInWords({ ...facts, from: null, to: null }, "fr")).toBe("Fret maritime import");
    expect(subjectInWords({}, "fr")).toBe("");
  });
});

describe("every screen that draws a route reads both ends", () => {
  const both = (c) => {
    const text = c.sql.join("\n");
    expect(text).toContain(FROM);
    expect(text).toContain(TO);
  };

  test("the Control Tower, and it hands over every stop", async () => {
    const repo = require("../../src/modules/dashboard/dashboard/dashboard.repo");
    const c = client({
      dossier_id: FILE, ref: "R-1", status: "OPEN", origin: "Douala", destination: "Yaoundé",
      pol: null, pod: null, place_receipt: "Douala", place_delivery: "Yaoundé",
    });
    const [file] = (await repo.controlTower(c)).live_shipments;
    both(c);
    expect(file).toMatchObject({
      origin: "Douala", destination: "Yaoundé", pol: null, pod: null, place_receipt: "Douala", place_delivery: "Yaoundé",
    });
  });

  test("the client portal: the list and one shipment", async () => {
    const repo = require("../../src/modules/portal/portal_client.repo");
    const list = client();
    await repo.shipments(list, "client-1");
    both(list);
    const one = client();
    await repo.shipmentCard(one, "client-1", FILE);
    both(one);
  });

  test("the portal's emails: a step done, and a reply sent by email", async () => {
    const repo = require("../../src/modules/portal/portal_notify.repo");
    const step = client();
    await repo.stages(step, { clientId: "client-1", ids: [FILE] });
    both(step);
    const reply = client();
    await repo.teamMessage(reply, { messageId: FILE });
    both(reply);
  });

  test("a quotation raised from the file, when its request names no places", async () => {
    const quotations = require("../../src/modules/portal/portal_quotation.service");
    const c = client();
    await quotations.list(c, { clientId: "client-1" });
    both(c);
    expect(c.sql.join("\n")).toContain("NULLIF(qr.origin_location, '')");
  });

  test("a file's card in the chat, found by search or by its id", async () => {
    const erp = require("../../src/modules/smartcomm/smartcomm.erp.service");
    const allow = new Set(erp.ALL_MODULES);
    const row = { id: FILE, ref: "R-1", status: "OPEN", origin: "Douala", destination: "Yaoundé", client_name: "Acme" };
    const found = client(row);
    const cards = await erp.search(found, { term: "R-1", allow, kinds: ["DOSSIER"], limit: 5 });
    both(found);
    expect(JSON.stringify(cards)).toContain("Acme · Douala → Yaoundé");
    const one = client(row);
    const card = await erp.resolve(one, { kind: "DOSSIER", id: FILE, allow });
    both(one);
    expect(card.subtitle).toBe("Acme · Douala → Yaoundé");
  });
});
