"use strict";
/**
 * What a client reads when a transit order or a delivery note arrives: what the
 * paper is, the one thing we need from them, and the facts that let them know
 * which shipment it is. One language, the document's; nothing unknown printed
 * as a blank.
 */
const { covering, numbered, subjectFor } = require("../../src/modules/operations/_shared/paper-mail");
const { whereTo } = require("../../src/modules/operations/delivery_note/delivery_note.document");

const ORDER = {
  status: "ISSUED", number: "TRO-1", dossier_ref: "F-1", origin: "Shanghai", destination: "Douala",
  conveyance: "MV Test", conveyance_label: { en: "Vessel", fr: "Navire" }, transport_ref: "BL-9",
  lines: [{ label: "Tiles" }, { label: "Glue" }, { label: "Paint" }], packages_total: 1,
  gross_weight: "1 250 kg", declared_value: 1500000, currency: "XAF", arrival_date: "2027-01-05", declaration_ref: null,
};
const NOTE = {
  status: "ISSUED", number: "DN-1", dossier_ref: "F-1", delivery_date: "2027-01-09", delivery_address: "Quai 4, Douala",
  containers: ["A", "B", "C", "D", "E"].map((n) => ({ container_no: `MSCU${n}`, container_type: "40'HC", qty: 1 })), lines: [],
};
const mail = (docType, data, more = {}) => covering({ docType, data, language: "en", ...more });
const said = (m) => Object.fromEntries(m.facts.map((f) => [f.label, f.value]));
const all = (m) => [m.heading, m.preheader, ...m.lead, ...m.facts.flatMap((f) => [f.label, f.value]), ...m.notes].join("\n");

describe("a transit order", () => {
  test("waits for a signature: says why, and asks for the signed copy back", () => {
    const m = mail("TRANSIT_ORDER", ORDER);
    expect(m.heading).toBe("Transit order TRO-1");
    expect(m.lead.join(" ")).toMatch(/^Dear /);
    expect(m.lead.join(" ")).toContain("the formalities cannot start without your signature");
    expect(m.lead.join(" ")).toContain("send it back by replying to this email");
    expect(m.action).toBeUndefined();
  });

  test("its facts are the document's, under the names the file's own form gives them", () => {
    const facts = said(mail("TRANSIT_ORDER", ORDER));
    expect(facts).toMatchObject({
      File: "F-1", Route: "Shanghai → Douala", Vessel: "MV Test", Goods: "Tiles, Glue and 1 more",
      "Packages and weight": "1 package, 1 250 kg", "Expected arrival": "05/01/2027",
    });
    expect(facts).not.toHaveProperty("Customs declaration");
  });

  test("can be signed from the email: the button, until when, and that the link is theirs alone", () => {
    const m = mail("TRANSIT_ORDER", ORDER, { sign: { url: "https://x.test/sign/t", until: "2027-01-06" } });
    expect(m.action).toEqual({ href: "https://x.test/sign/t", label: "Check and Sign" });
    expect(said(m)["Sign before"]).toBe("06/01/2027");
    expect(m.notes[0]).toMatch(/do not forward it/);
  });

  test("once signed it only informs", () => {
    const m = mail("TRANSIT_ORDER", { ...ORDER, status: "SIGNED" });
    expect(m.lead.join(" ")).toContain("for your records");
    expect(m.lead.join(" ")).not.toMatch(/sign /);
    expect(subjectFor({ docType: "TRANSIT_ORDER", status: "SIGNED", number: "TRO-1", language: "EN" })).toBe("Transit order // TRO-1");
  });

  test("what the sender typed replaces our opening, never what we ask", () => {
    const m = mail("TRANSIT_ORDER", ORDER, { message: "Dear Ama,\n\nAs agreed this morning." });
    // Their words whole, empty lines included (MAI-39), and one greeting.
    expect(m.lead.filter((p) => /^Dear /.test(p))).toEqual(["Dear Ama,\n\nAs agreed this morning."]);
    expect(m.lead.join(" ")).not.toContain("Please find attached");
    expect(m.lead.join(" ")).toContain("sign and stamp it");
  });
});

describe("a delivery note", () => {
  test("on its way: check the goods, write any reservation, sign", () => {
    const m = mail("DELIVERY_NOTE", NOTE);
    expect(m.lead.join(" ")).toContain("on their way to you");
    expect(said(m)).toMatchObject({ "Delivery address": "Quai 4, Douala", "Delivery day": "09/01/2027" });
    expect(said(m).Goods).toBe("MSCUA (40'HC), MSCUB (40'HC), MSCUC (40'HC) and 2 more");
  });

  test("delivered: who received it, and what they wrote on it", () => {
    const m = mail("DELIVERY_NOTE", { ...NOTE, status: "DELIVERED", received_by_name: "Ama Client", received_at: "2027-01-10", reservations: "One box wet" });
    expect(said(m)).toMatchObject({ "Delivered on": "10/01/2027", "Received by": "Ama Client", "Your reservations": "One box wet" });
    expect(said(m)).not.toHaveProperty("Delivery day");
  });

  test.each([
    [{ address: "Quai 4", city_zone: "Douala" }, "Quai 4, Douala"],
    [{ address: "Quai 4, DOUALA", city_zone: "Douala" }, "Quai 4, DOUALA"],
    [{ address: "Douala", city_zone: "Douala" }, "Douala"],
    [{ address: null, city_zone: "Douala" }, "Douala"],
    [{ address: "Quai 4", city_zone: null }, "Quai 4"],
    [{ address: null, city_zone: null }, null],
  ])("never says the town twice: %j", (row, line) => { expect(whereTo(row)).toBe(line); });
});

test("French is French throughout, and nothing carries a dash a client would read", () => {
  for (const m of [
    covering({ docType: "TRANSIT_ORDER", data: ORDER, language: "fr", sign: { url: "https://x.test/s", until: "2027-01-06" } }),
    covering({ docType: "DELIVERY_NOTE", data: NOTE, language: "FR" }),
  ]) {
    expect(m.lead[0]).toMatch(/Madame/);
    expect(all(m)).not.toMatch(/\b(please|goods|file|and|sign)\b/i);
    expect(all(m)).not.toMatch(/[–—]|--/);
  }
  expect(said(covering({ docType: "TRANSIT_ORDER", data: ORDER, language: "fr" }))).toMatchObject({ Navire: "MV Test", "Colis et poids": "1 colis, 1 250 kg" });
});

test("the subject takes the number the send gave the paper", () => {
  expect(numbered("Transit order, file F-1: signature required", "TRO-1", "TRANSIT_ORDER")).toBe("Transit order TRO-1, file F-1: signature required");
  expect(numbered("Bon de livraison : votre commande", "DN-1", "DELIVERY_NOTE")).toBe("Bon de livraison DN-1 : votre commande");
  expect(numbered("Your papers", "DN-1", "DELIVERY_NOTE")).toBe("Your papers (DN-1)");
  expect(numbered("Your papers DN-1", "DN-1", "DELIVERY_NOTE")).toBe("Your papers DN-1");
});
