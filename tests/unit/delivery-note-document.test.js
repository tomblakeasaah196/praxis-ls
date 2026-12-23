"use strict";

/**
 * The delivery note is a ONE-PAGE, MONOLINGUAL, SIGNED instrument on the
 * approved design (sheet.js), and the one document that has to say WHERE IN THE
 * FILE IT SITS.
 *
 * `transit-order-document.test.js` holds the kit's own primitives (the sheet
 * height, the fit solver, the CSS injection guard) and they are not repeated
 * here. What IS pinned here is what the delivery note does that no other
 * document does:
 *
 *   · a list of containers which must never truncate. The legacy stopped at 18
 *     and silently dropped the rest, which on a proof of delivery is data loss
 *     wearing a layout bug's clothes;
 *   · the count of a PARTIAL delivery. A sea file's twelve boxes clear over
 *     three weeks and each run gets its own note, so a note that says only what
 *     is in it leaves the driver and the client's gatekeeper unable to tell
 *     whether more is coming;
 *   · the RE-DELIVERY reason, printed, because the note is the only place
 *     anyone will look for it six months later;
 *   · the space for the client's reservations, on every copy.
 *
 * Every assertion reads the OUTPUT of the template or the RETURN of a pure rule.
 */

const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const rules = require("../../src/modules/operations/delivery_note/delivery_note.rules");

const TPL = registry.get("DELIVERY_NOTE");

/** The entity as the RENDERER receives it — derived lines, not raw columns. */
const ENTITY = {
  legal_name: "SMART LOGISTICS AND SERVICES LTD",
  address_lines: ["1030, Avenue Douala Manga Bell, Bali", "PO Box 5120, Douala, Cameroun"],
  identifiers: [
    { kind: "RCCM", number: "RC/DLA/2021/B/2060" },
    { kind: "NIU", number: "M042116033580Q" },
  ],
  address: "1030, Avenue Douala Manga Bell, Bali\nPO Box 5120, Douala, Cameroun",
  city: "Douala",
  rccm: "RC/DLA/2021/B/2060",
  niu: "M042116033580Q",
  email: "operations@smartls.cm",
  phone: "+237 233 420 281",
};

const VERIFY = {
  url: "https://smartls.cm/v/A4B7K92MXQ1P",
  code: "A4B7K92MXQ1P",
  qrSvg: '<svg id="verify-qr"></svg>',
};

const SEAL = {
  forParty: ENTITY.legal_name,
  position: { n: 1, of: 1 },
  reason: "Marchandise remise au client",
  signerName: "Jean Mbarga",
  signerRole: "Chef de quai",
  signedAt: "28 juil. 2026, 09:12 WAT",
  method: "Vérifié par code e-mail",
  docRef: "SLAS-BL-2026-0052",
  contentHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  code: "A4B7K92MXQ1P",
  qrSvg: '<svg id="seal-qr"></svg>',
};

const cfgFor = (language, extra = {}) => kit.mergeCfg({}, { language, ...extra });
const dataWith = (patch = {}) => ({ ...JSON.parse(JSON.stringify(TPL.sampleData)), ...patch });

/** n numbered boxes, as the picker snapshots them onto a note. */
const boxes = (n) =>
  Array.from({ length: n }, (_, i) => ({
    container_no: `TCLU${String(1000000 + i).padStart(7, "0")}`,
    seal_no: `SL${889000 + i}`,
  }));

const scaleOf = (html) => Number(String(html).match(/--k:([\d.]+)/)[1]);

/**
 * The document WITHOUT its stylesheet. `kit.shell` inlines a stylesheet whose
 * comments are legitimately in English, so a grep over the raw string finds
 * English words on a French document that never prints one — the assertion
 * inverted. Everything below is a claim about what PRINTS.
 */
const body = (html) => String(html).replace(/<style>[\s\S]*?<\/style>/g, "");
const pages = (html) => body(html).split('<div class="sheet"').length - 1;

/* ── 1. One page ─────────────────────────────────────────────────────────── */

describe("the note is one page, by construction", () => {
  test.each(["fr", "en"])("%s: a real delivery prints on one page, unsigned, signed and stamped", (language) => {
    for (const n of [1, 3, 14, 20, 30]) {
      for (const seals of [[], [SEAL], [{ ...SEAL, companySealB64: "data:image/png;base64,AAA", nameStampB64: "data:image/png;base64,BBB" }]]) {
        const html = TPL.build(dataWith({ containers: boxes(n), seals }), cfgFor(language), ENTITY, VERIFY);
        expect([n, pages(html)]).toEqual([n, 1]);
        // Never below the size the approved design calls readable.
        expect(scaleOf(html)).toBeGreaterThanOrEqual(0.7);
      }
    }
  });

  test("a fuller list is set tighter, never truncated, and takes another page rather than an unreadable one", () => {
    const print = (n) => TPL.build(dataWith({ containers: boxes(n), seals: [SEAL] }), cfgFor("fr"), ENTITY, VERIFY);
    expect(scaleOf(print(3))).toBeLessThanOrEqual(1);
    expect(scaleOf(print(3))).toBeGreaterThan(scaleOf(print(30)));
    // Every box still prints, whatever the number. This is the assertion that
    // stops a future "just cap the list at 18", which is what the legacy did.
    for (const n of [30, 160]) {
      const html = body(print(n));
      for (const c of boxes(n)) expect(html).toContain(c.container_no);
    }
    expect(pages(print(160))).toBeGreaterThan(1);
  });

  test("an optional block costs height only when it is rendered", () => {
    const at = (data) => scaleOf(TPL.build(data, cfgFor("fr"), ENTITY, VERIFY));
    // Enough boxes that both renders are already compressing: with fewer the
    // page has slack and both clamp to 1, which would pass for the wrong reason.
    const base = dataWith({ containers: boxes(36), seals: [SEAL] });
    expect(at({ ...base, lines: [] })).toBeGreaterThan(at(base));
  });

  test("a company seal or name stamp is paid for in the estimate (14800)", () => {
    // In this half-width box a seal's stamps take a row above the signature,
    // and that row keeps its millimetres. A template that prints it must also
    // count it, or a signer who ticks "Add Company Seal" gets a second page.
    const at = (d) => scaleOf(TPL.build(d, cfgFor("fr"), ENTITY, VERIFY));
    expect(at(dataWith({ containers: boxes(30), seals: [{ ...SEAL, companySealB64: "data:image/png;base64,AAA" }] }))).toBeLessThan(at(dataWith({ containers: boxes(30), seals: [SEAL] })));
  });

  test("the Document Templates stamp image no longer prints: the company seal replaced it", () => {
    const html = String(TPL.build(dataWith({ containers: boxes(30), seals: [SEAL] }), cfgFor("fr", { signature: { image_url: "data:image/png;base64,OLDSTAMP" } }), ENTITY, VERIFY));
    expect(html).not.toContain("OLDSTAMP");
  });

  test("an unsigned copy reserves the signature box", () => {
    const html = String(TPL.build(dataWith({ containers: boxes(30), seals: [] }), cfgFor("fr"), ENTITY, null));
    expect(html).toContain('class="seal-reserve"');
  });
});

/* ── 2. One language ─────────────────────────────────────────────────────── */

describe("the note comes out in ONE language", () => {
  const FRENCH_ONLY = [
    "Bon de livraison", "Livrer à", "Conteneur", "Plomb",
    "Observations et réserves du client", "Reçu par", "Date de livraison",
  ];
  const ENGLISH_ONLY = [
    "Delivery Note", "Deliver to", "Container", "Seal",
    "Client's Comments and Reservations", "Received by", "Delivery Date",
  ];

  test("a French render contains no English label, and no slash pair", () => {
    const html = body(TPL.build(dataWith({ seals: [SEAL] }), cfgFor("fr"), ENTITY, VERIFY));
    for (const word of FRENCH_ONLY) expect(html).toContain(word);
    for (const word of ENGLISH_ONLY.filter((w) => !["Container", "Seal"].includes(w))) expect(html).not.toContain(word);
    expect(html).not.toMatch(/>(Container|Seal)</);
    expect(html).not.toContain("Bon de livraison / Delivery");
  });

  test("an English render contains no French label", () => {
    const html = body(TPL.build(dataWith({ seals: [SEAL] }), cfgFor("en"), ENTITY, VERIFY));
    for (const word of ENGLISH_ONLY) expect(html).toContain(word);
    for (const word of FRENCH_ONLY) expect(html).not.toContain(word);
  });

  test("the status is a pair from the lifecycle, not a pre-joined string", () => {
    expect(rules.statusWords("ISSUED")).toEqual({ fr: "Émis", en: "Issued" });
    expect(rules.statusWords("DELIVERED")).toEqual({ fr: "Livré", en: "Delivered" });
    // An unknown state degrades to itself rather than to undefined — a document
    // must print SOMETHING in the status box.
    expect(rules.statusWords("WAT")).toEqual({ fr: "WAT", en: "WAT" });
    expect(rules.statusWords(null)).toEqual({ fr: "", en: "" });
  });

  test("a legacy 'bilingual' setting prints English alone: no document carries both (LNG-01)", () => {
    const html = body(TPL.build(dataWith(), cfgFor("bilingual"), ENTITY, VERIFY));
    expect(html).toContain("Delivery Note");
    expect(html).not.toContain("Bon de livraison");
  });

  test.each(["fr", "en"])("%s: dates are day-first and nothing the client reads carries a long dash", (language) => {
    const html = body(TPL.build(dataWith({ seals: [SEAL] }), cfgFor(language), ENTITY, VERIFY));
    expect(html).toContain("28/07/2026");
    expect(html).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(html).not.toMatch(/[\u2013\u2014]/);
  });
});

/* ── 3. The containers ───────────────────────────────────────────────────── */

describe("the list of containers", () => {
  test("a short delivery still leaves room to write on", () => {
    // A driver arriving with a box added at the last minute needs somewhere to
    // write it, and the printed form is the only thing present at the handover:
    // the container table takes the page's spare room, under its headings.
    const html = body(TPL.build(dataWith({ containers: boxes(2) }), cfgFor("fr"), ENTITY, VERIFY));
    const table = html.lastIndexOf('<div class="grow">', html.indexOf("Conteneur<"));
    expect(table).toBeGreaterThan(-1);
    expect(html.indexOf("TCLU1000001")).toBeGreaterThan(table);
  });

  test("each box is numbered, and a long list is set in two halves", () => {
    const html = body(TPL.build(dataWith({ containers: boxes(31) }), cfgFor("fr"), ENTITY, VERIFY));
    expect((html.match(/TCLU\d{7}/g) || []).length).toBe(31);
    expect(html).toContain('class="s-pair"');
    expect(html).toMatch(/<td class="code">31<\/td>/);
  });

  test("a grouped line prints as the file states it, not as an unnamed box", () => {
    // 10708: a file whose B/L has not numbered the boxes yet still says what
    // equipment is going. A dash there reads as a container we failed to name.
    const html = body(TPL.build(
      dataWith({ containers: [{ container_type: "40'HC", qty: 3 }], position: null }),
      cfgFor("fr"), ENTITY, VERIFY,
    ));
    expect(html).toContain("3 x 40'HC");
    // …and counts as the three it stands for.
    expect(html).toMatch(/Conteneurs sur ce bon<\/div><div class="v">3</);
  });

  test("a box going out again carries the reason it is", () => {
    const html = body(TPL.build(dataWith({ seals: [SEAL] }), cfgFor("fr"), ENTITY, VERIFY));
    expect(html).toContain("Livré à nouveau: door damaged on the first run");
  });

  test("a container number is escaped, not interpolated", () => {
    // Container numbers reach the template from an operator's keyboard via the
    // picker's hand-typed escape hatch.
    const html = TPL.build(
      dataWith({ containers: [{ container_no: '<img src=x onerror="alert(1)">' }] }),
      cfgFor("fr"), ENTITY, VERIFY,
    );
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x");
  });
});

/* ── 3b. The shape follows what the file actually moves ──────────────────── */

describe("a file that moves no containers gets no manifest", () => {
  const packageNote = (patch = {}) => dataWith({
    containers: [], containerised: false, seals: [],
    lines: [{ label: "Cartons de bière", marks: "BRC/2026/44", qty: 120, gross_weight_kg: 2400 }],
    ...patch,
  });

  test("an air note prints packages, not an empty list of containers", () => {
    // THE DEFECT THIS PINS: every delivery note reserved twelve manifest slots,
    // so an AIR FREIGHT note came out with a container manifest on it — a third
    // of the page given to boxes that do not exist on that shipment.
    const html = body(TPL.build(packageNote(), cfgFor("fr"), ENTITY, VERIFY));
    expect(html).not.toContain("Conteneur");
    expect(html).not.toContain("Plomb");
    expect(html).toContain("Cartons de bière");
    expect(html).toMatch(/Colis sur ce bon<\/div><div class="v">120</);
  });

  test("the weight is on the sheet the consignee signs", () => {
    // On a container note the manifest identifies the goods. On a package note
    // there is no manifest, so the weight — what is checked at the counter and
    // what a claim is argued over — has to be in the cargo table or it is
    // nowhere.
    const html = body(TPL.build(packageNote(), cfgFor("fr"), ENTITY, VERIFY));
    expect(html).toContain("Poids brut");
    expect(html).toMatch(/2[\s\u202f\u00a0]400 KG/);
    expect(html).toContain("BRC/2026/44");
    expect(body(TPL.build(packageNote(), cfgFor("en"), ENTITY, VERIFY))).toContain("Gross Weight");
  });

  test("a note that HOLDS boxes lists them whatever the flag says", () => {
    // The boxes on the note are the fact. Hiding them because somebody
    // reconfigured the service type afterwards would shorten a signed document.
    const html = body(TPL.build(dataWith({ containerised: false }), cfgFor("fr"), ENTITY, VERIFY));
    expect(html).toContain("Plomb");
    expect(html).toContain("TCLU1234567");
  });
});

/* ── 4. Where in the file this delivery sits ─────────────────────────────── */

describe("a partial delivery", () => {
  test("it prints the run, the count and what is still moving", () => {
    const html = body(TPL.build(dataWith({ seals: [SEAL] }), cfgFor("fr"), ENTITY, VERIFY));
    expect(html).toContain("Livraison 2 sur 3");
    expect(html).toMatch(/Conteneurs livrés<\/div><div class="v">5 \/ 12</);
    expect(html).toMatch(/Restant à livrer<\/div><div class="v">4</);
    // In transit is its OWN figure. "0 still to come" while four are on a truck
    // is how a second truck gets dispatched for boxes already on the first.
    expect(html).toMatch(/En cours de livraison<\/div><div class="v">3</);
    // …and what is handed over now is the figure that matters.
    expect(html).toMatch(/class="net"><div class="k">Conteneurs sur ce bon<\/div><div class="v">3</);
  });

  test("a single-box file says nothing about progress", () => {
    // "Delivery 1 of 1, 0 remaining" is noise, and noise on a signed instrument
    // is worse than silence.
    const html = body(TPL.build(
      dataWith({ position: { sequence: 1, of_notes: 1, total: 1, delivered: 1, in_transit: 0, outstanding: 0 } }),
      cfgFor("fr"), ENTITY, VERIFY,
    ));
    expect(html).not.toContain("Conteneurs livrés");
    expect(html).not.toContain("Livraison 2 sur 3");
  });

  test("a note printed without its position is still a valid note", () => {
    // delivery_note.document.js works the position out best-effort: a file
    // whose rollup fails must still print a delivery note.
    const html = body(TPL.build(dataWith({ position: null }), cfgFor("fr"), ENTITY, VERIFY));
    expect(html).toContain('class="sheet"');
    expect(html).not.toContain("Conteneurs livrés");
    expect(html).not.toContain("Livraison 2 sur 3");
  });

  test("the count reads in English on an English note", () => {
    const html = body(TPL.build(dataWith(), cfgFor("en"), ENTITY, VERIFY));
    expect(html).toContain("Delivery 2 of 3");
    expect(html).toContain("Containers Delivered");
    expect(html).toContain("Still to Come");
    expect(html).not.toContain("Conteneurs livrés");
  });
});

/* ── 5. The signatory box ────────────────────────────────────────────────── */

describe("the signatory box, and the engine behind it", () => {
  test("both boxes print, signed or not", () => {
    const html = body(TPL.build(dataWith({ seals: [] }), cfgFor("fr"), ENTITY, VERIFY));
    expect(html).toContain(`Livré par ${ENTITY.legal_name}`);
    expect(html).toContain("Reçu par CIMENCAM SA");
    expect(html).toContain('class="strip"');
  });

  test("a signed note carries the seal, with the evidence on it", () => {
    const html = body(TPL.build(dataWith({ seals: [SEAL] }), cfgFor("fr"), ENTITY, VERIFY));
    expect(html).toContain('class="seal"');
    expect(html).toContain("Jean MBARGA");
    expect(html).toContain("Chef de quai");
    expect(html).toContain("Marchandise remise au client");
    expect(html).toContain('<svg id="seal-qr">');
    expect(html).toContain("A4B7-K92M-XQ1P");
  });

  test("an UNSIGNED note carries no seal and no QR anywhere", () => {
    // The honest answer: there is nothing to verify, and a symbol resolving to
    // a 404 teaches readers that our marks do not work.
    const html = body(TPL.build(dataWith({ seals: [] }), cfgFor("fr"), ENTITY, null));
    expect(html).not.toContain('class="seal"');
    expect(html).not.toContain("A4B7-K92M-XQ1P");
  });

  test("the verification QR is printed exactly once", () => {
    // The seal carries it; the foot would carry the SAME code at the same size,
    // costing ~15mm of the height this rebuild exists to find.
    const html = body(TPL.build(dataWith({ seals: [SEAL] }), cfgFor("fr"), ENTITY, VERIFY));
    expect(html.match(/A4B7-K92M-XQ1P/g)).toHaveLength(1);
    expect(html).not.toContain('<svg id="verify-qr">');
  });

  test("who received it and when stands under their line", () => {
    const html = body(TPL.build(dataWith({ seals: [SEAL] }), cfgFor("en"), ENTITY, VERIFY));
    expect(html).toContain("Jean Mballa, 28/07/2026");
  });

  test("a draft says so, and a cancelled note can never be taken for one", () => {
    expect(body(TPL.build(dataWith({ number: null }), cfgFor("en"), ENTITY, VERIFY))).toContain('<div class="ref">Draft</div>');
    const html = body(TPL.build(dataWith({ status: "CANCELLED", cancel_reason: "Truck never left" }), cfgFor("en"), ENTITY, VERIFY));
    expect(html).toContain("CANCELLED");
    expect(html).toContain("Truck never left");
  });

  test("the reservations space prints even when empty, and keeps its height when the type shrinks", () => {
    // The client's own words at the moment of acceptance are the most valuable
    // thing on the page in a dispute — so there is always somewhere to write
    // them, including on the copy that travels out unsigned.
    for (const n of [2, 30]) {
      const html = body(TPL.build(dataWith({ reservations: null, containers: boxes(n) }), cfgFor("fr"), ENTITY, VERIFY));
      expect(html).toContain("Observations et réserves du client");
      expect(html).toContain('style="min-height:18mm"');
    }
  });
});

/* ── 6. The rollup the sheet and the screen both read ─────────────────────── */

describe("delivery progress, derived from the notes", () => {
  const unit = (id, patch = {}) => ({ id, container_no: id, is_delivered: false, is_issued: false, ...patch });

  test("a box on an issued note is NOT counted as still to go", () => {
    // The defect this whole rollup exists to prevent: `total - delivered` says
    // four are outstanding when four are on a truck, and a second truck goes
    // out for them.
    const p = rules.deliveryProgress({
      units: [
        unit("A", { is_delivered: true }),
        unit("B", { is_issued: true }),
        unit("C"),
      ],
    });
    expect(p).toMatchObject({ total: 3, delivered: 1, in_transit: 1, outstanding: 1 });
    expect(p.outstanding).not.toBe(p.total - p.delivered);
  });

  test("delivered wins over issued for the same box", () => {
    // A box on a delivered note AND an issued one has been signed for; the
    // second note is the re-delivery, not a reason to count it twice.
    const p = rules.deliveryProgress({ units: [unit("A", { is_delivered: true, is_issued: true })] });
    expect(p).toMatchObject({ total: 1, delivered: 1, in_transit: 0, outstanding: 0, complete: true });
  });

  test("complete means every box landed, not merely none outstanding", () => {
    // `outstanding === 0` is also true of a file whose last four boxes are on a
    // truck. Stating `complete` separately is what stops a screen closing a
    // file that has not finished.
    expect(rules.deliveryProgress({ units: [unit("A", { is_issued: true })] }).complete).toBe(false);
    expect(rules.deliveryProgress({ units: [] })).toMatchObject({ total: 0, complete: false, containerised: false });
  });

  test("a grouped line contributes only the part that was never itemised", () => {
    // The boxes broken out of a line report individually; counting both would
    // double the file.
    const p = rules.deliveryProgress({
      units: [unit("A", { is_delivered: true })],
      lines: [{ id: "L1", container_type_code: "40HC", qty: 3, itemised: 1, delivered_qty: 1, issued_qty: 1 }],
    });
    expect(p.total).toBe(3);              // one itemised box + two open of the line
    expect(p.groups[0]).toMatchObject({ qty: 2, delivered_qty: 1, in_transit_qty: 1, outstanding_qty: 0 });
  });

  test("a fully itemised line disappears rather than double-counting", () => {
    const p = rules.deliveryProgress({
      units: [unit("A"), unit("B")],
      lines: [{ id: "L1", qty: 2, itemised: 2, delivered_qty: 0, issued_qty: 0 }],
    });
    expect(p.total).toBe(2);
    expect(p.groups).toEqual([]);
  });

  test("the position is null for a file with no containers", () => {
    // A non-containerised note says nothing about container counts. "0 of 0" is
    // not an improvement on silence.
    expect(rules.deliveryPosition(rules.deliveryProgress({ units: [] }), { sequence: 1, ofNotes: 1 })).toBeNull();
    expect(rules.deliveryPosition(null, {})).toBeNull();
  });

  test("the position carries the run and the file's counts together", () => {
    const p = rules.deliveryProgress({ units: [unit("A", { is_delivered: true }), unit("B", { is_issued: true })] });
    expect(rules.deliveryPosition(p, { sequence: 2, ofNotes: 3 }))
      .toEqual({ sequence: 2, of_notes: 3, total: 2, delivered: 1, in_transit: 1, outstanding: 0 });
  });
});

/* ── 7. Re-delivering a box somebody already signed for ──────────────────── */

describe("re-delivery is distinguished, then explained", () => {
  const delivered = (ids) => new Map(ids.map((id) => [id, { doc_number: "BL-2026-0007", received_at: "2026-07-20" }]));

  test("a split load passes silently", () => {
    // A box on another ISSUED note is normal — two notes for one run, or a load
    // split between trucks. Only a DELIVERED note reaches this guard at all.
    expect(rules.assertRedeliveryExplained(
      [{ dossier_container_unit_id: "u1", container_no: "TCLU1" }],
      new Map(),
    )).toBe(true);
  });

  test("a box already signed for is refused until somebody says why", () => {
    expect(() => rules.assertRedeliveryExplained(
      [{ dossier_container_unit_id: "u1", container_no: "TCLU1" }],
      delivered(["u1"]),
    )).toThrow(/already been signed for/);
  });

  test("the refusal names the container, not the note", () => {
    // An operator re-delivering one box out of nine needs to know which.
    try {
      rules.assertRedeliveryExplained(
        [
          { dossier_container_unit_id: "u1", container_no: "TCLU1" },
          { dossier_container_unit_id: "u2", container_no: "TCLU2" },
        ],
        delivered(["u2"]),
      );
      throw new Error("expected a refusal");
    } catch (err) {
      expect(err.code).toBe("ALREADY_DELIVERED");
      expect(err.details.containers).toEqual({ TCLU2: "already signed for on BL-2026-0007" });
    }
  });

  test("a reason lets it through, and the reason is what gets printed", () => {
    expect(rules.assertRedeliveryExplained(
      [{ dossier_container_unit_id: "u1", container_no: "TCLU1", redelivery_reason: "Retour: porte endommagée" }],
      delivered(["u1"]),
    )).toBe(true);
  });

  test("a hand-typed box is never accused — it points at nothing on the file", () => {
    expect(rules.assertRedeliveryExplained(
      [{ container_no: "TCLU9", dossier_container_unit_id: null }],
      delivered(["u1"]),
    )).toBe(true);
  });
});
