"use strict";

const { extract, certain, referencesIn, waybillsIn, iso6346Valid } = require("../../src/modules/mail/binding/binding.extract");

describe("ISO 6346 check digit", () => {
  test("CSQU3054383 is a known-valid container", () => {
    expect(iso6346Valid("CSQU3054383")).toBe(true);
  });
  test("a wrong check digit produces no suggestion", () => {
    expect(iso6346Valid("CSQU3054380")).toBe(false);
  });
  test("a short token is refused", () => {
    expect(iso6346Valid("ABCD123")).toBe(false);
  });
});

describe("extract", () => {
  const world = {
    dossiers: [{ dossier_id: "d1", ref: "SLAS-2026-0042", container_no: "CSQU3054383", bl_awb: "123-45678901" }],
    invoices: [{ invoice_id: "i1", doc_number: "INV-2026-0311" }],
    contacts: [{ email: "ops@maersk.cm", entity_ref: "client:c1", label: "Maersk" }],
    domains: [{ domain: "agent.net", entity_ref: "client:c2", label: "Shared agent" }],
  };

  test("a dossier ref in the subject is 0.97 and does not invent a binding", () => {
    const s = extract({ subject: "Re: SLAS-2026-0042 demurrage" }, world);
    const hit = s.find((x) => x.signal === "DOSSIER_REF");
    expect(hit).toMatchObject({ entity_ref: "dossier:d1", confidence: 0.97, matched_text: "SLAS-2026-0042" });
  });

  test("a container that fails the check digit produces no CONTAINER_NO suggestion", () => {
    const s = extract({ subject: "CSQU3054380 sitting at the gate" }, world);
    expect(s.filter((x) => x.signal === "CONTAINER_NO")).toHaveLength(0);
  });

  test("a valid container that resolves to a dossier is 0.90", () => {
    const s = extract({ subject: "CSQU3054383 arrived" }, world);
    expect(s.find((x) => x.signal === "CONTAINER_NO")).toMatchObject({
      entity_ref: "dossier:d1", confidence: 0.9,
    });
  });

  test("quoted history is down-weighted", () => {
    const s = extract({
      body_text: "Thanks.\n> Please quote SLAS-2026-0042",
    }, world);
    const hit = s.find((x) => x.signal === "DOSSIER_REF");
    expect(hit.confidence).toBeLessThan(0.97);
    expect(hit.confidence).toBe(0.582);
  });

  test("sender domain is deliberately weak (0.55)", () => {
    const s = extract({ from_address: "x@agent.net" }, world);
    expect(s.find((x) => x.signal === "SENDER_DOMAIN").confidence).toBe(0.55);
  });

  test("exact sender address is 0.85", () => {
    const s = extract({ from_address: "ops@maersk.cm" }, world);
    expect(s.find((x) => x.signal === "SENDER_ADDRESS").confidence).toBe(0.85);
  });

  test("an already-bound thread inherits at 0.99", () => {
    const s = extract({ subject: "hello" }, { existingBinding: { entity_ref: "client:c1", entity_label: "Maersk" } });
    expect(s[0]).toMatchObject({ signal: "THREAD_HISTORY", confidence: 0.99, entity_ref: "client:c1" });
  });
});

describe("a number is read whole", () => {
  test("A NUMBER WITH A COMPANY PREFIX IS FOUND, which the old pattern never did", () => {
    const s = extract(
      { subject: "Re:ACME-SQ-2026-0004, our request" },
      { quotes: [{ doc_number: "ACME-SQ-2026-0004", entity_ref: "lead:l1", label: "Kribi Foods" }] },
    );
    expect(s).toEqual([expect.objectContaining({ signal: "QUOTE_REF", entity_ref: "lead:l1", matched_text: "ACME-SQ-2026-0004" })]);
  });

  test("the longest reading wins, so a prefixed number is not also its own tail", () => {
    expect(referencesIn("ACME-SQ-2026-0004")[0][0].text).toBe("ACME-SQ-2026-0004");
    const s = extract(
      { subject: "ACME-SQ-2026-0004" },
      { quotes: [
        { doc_number: "SQ-2026-0004", entity_ref: "lead:other" },
        { doc_number: "ACME-SQ-2026-0004", entity_ref: "lead:l1" },
      ] },
    );
    expect(s.map((x) => x.entity_ref)).toEqual(["lead:l1"]);
  });

  test("words glued around a number do not hide it", () => {
    const s = extract({ filenames: ["Quotation-ACME-QT-2026-0007-signed.pdf"] }, { quotes: [{ doc_number: "ACME-QT-2026-0007", entity_ref: "client:c1" }] });
    expect(s).toHaveLength(1);
  });

  test("whatever separator the company chose, and whatever a file name made of it", () => {
    const quotes = [{ doc_number: "ACME/QT/2026/0007", entity_ref: "client:c1" }];
    for (const typed of ["ACME/QT/2026/0007", "ACME-QT-2026-0007", "acme_qt_2026_0007.pdf", "ACMEQT20260007"]) {
      expect(extract({ subject: `About ${typed}` }, { quotes }).map((x) => x.entity_ref)).toEqual(["client:c1"]);
    }
  });

  test("two numbers in one word are two numbers, and a link is not one", () => {
    const quotes = [{ doc_number: "ACME-QT-2026-0007", entity_ref: "client:c1" }, { doc_number: "ACME-QT-2026-0008", entity_ref: "client:c2" }];
    expect(extract({ subject: "ACME-QT-2026-0007/ACME-QT-2026-0008" }, { quotes })).toHaveLength(2);
    expect(referencesIn("see https://track.example/x-2026-0007/99-1234 today")).toEqual([]);
  });

  test("an air waybill is one number however it is spaced", () => {
    for (const typed of ["123-45678901", "123-4567 8901", "12345678901"]) expect(waybillsIn(`AWB ${typed} landed`)).toContain("12345678901");
  });
});

describe("certain: what links a conversation without asking (LED-02)", () => {
  const number = (entity_ref, over = {}) => ({ signal: "QUOTE_REF", entity_ref, confidence: 0.92, party_ref: null, ...over });
  const from = (entity_ref) => ({ signal: "SENDER_ADDRESS", entity_ref, confidence: 0.85 });

  test("one number, or one known address, is enough", () => {
    expect(certain([number("lead:l1")]).entity_ref).toBe("lead:l1");
    expect(certain([from("client:c1")]).entity_ref).toBe("client:c1");
    expect(certain([number("lead:l1"), from("lead:l1")]).entity_ref).toBe("lead:l1");
  });

  test("the file, not its client, when a message names both", () => {
    const file = { signal: "DOSSIER_REF", entity_ref: "dossier:d1", confidence: 0.97, party_ref: "client:c1" };
    expect(certain([file, number("client:c1", { signal: "INVOICE_REF" }), from("client:c1")]).entity_ref).toBe("dossier:d1");
  });

  test("SEVERAL MATCHES ARE A QUESTION FOR A PERSON", () => {
    expect(certain([number("lead:l1"), number("lead:l2")])).toBeNull();
    expect(certain([from("client:c1"), from("lead:l2")])).toBeNull();
    expect(certain([from("client:c1"), from("supplier:s1")])).toBeNull();
  });

  test("one client's number from another client's address is a question too", () => {
    expect(certain([number("lead:l1"), from("client:c9")])).toBeNull();
    const file = { signal: "DOSSIER_REF", entity_ref: "dossier:d1", confidence: 0.97, party_ref: "client:c1" };
    expect(certain([file, from("client:c9")])).toBeNull();
    // The carrier writing about the file is exactly who should be filed under it.
    expect(certain([file, from("supplier:s1")]).entity_ref).toBe("dossier:d1");
  });

  test("a guess stays a guess: a shared domain, a supplier, a number in the quoted history", () => {
    expect(certain([{ signal: "SENDER_DOMAIN", entity_ref: "client:c1", confidence: 0.55 }])).toBeNull();
    expect(certain([from("supplier:s1")])).toBeNull();
    expect(certain([number("lead:l1", { confidence: 0.552 })])).toBeNull();
    expect(certain([])).toBeNull();
  });
});
