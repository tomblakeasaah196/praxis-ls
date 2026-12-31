"use strict";
/**
 * Delivery-note prefill (10708) — grouped container lines and the
 * `already_on` flag.
 *
 * ── WHAT BROKE, AND WHAT THESE PROTECT ─────────────────────────────────────
 *
 * `deliveryNoteFrom` read only `dossier_container_unit` rows. A file in
 * GROUPED mode — still a supported choice, though PER_BOX is the default since
 * 12772 — states its equipment as container LINES ("3 × 40' HC") and has no
 * units at all, so the
 * prefill offered NOTHING from exactly the files the delivery note exists to
 * serve. 10708 makes the line a first-class container shape on the note.
 *
 * The second property: a unit already covered by another note is flagged, not
 * silently re-offered. The prefill must carry `already_on` so the form can
 * skip twice-delivered boxes while the picker still shows them for a
 * deliberate split load.
 */

const prefill = require("../../src/modules/operations/_shared/dossier-prefill");
const rules = require("../../src/modules/operations/delivery_note/delivery_note.rules");

const DOSSIER = {
  dossier_id: "00000000-0000-4000-8000-000000000001",
  entity_id: "00000000-0000-4000-8000-000000000002",
  commodity: "Bagged rice",
  package_count: 420,
};

const LINE_ID = "00000000-0000-4000-8000-00000000000a";
const UNIT_A = "00000000-0000-4000-8000-00000000000b";
const UNIT_B = "00000000-0000-4000-8000-00000000000c";

describe("deliveryNoteFrom — grouped files", () => {
  it("prefills a GROUPED container line the way the file states it", () => {
    const { body } = prefill.deliveryNoteFrom(
      DOSSIER,
      [],
      [
        {
          dossier_container_line_id: LINE_ID,
          container_type_code: "40HC",
          container_type_en: "40' High Cube",
          qty: 3,
        },
      ],
    );

    expect(body.containers).toHaveLength(1);
    expect(body.containers[0]).toMatchObject({
      dossier_container_line_id: LINE_ID,
      container_type_code: "40HC",
      qty: 3,
      container_no: null,
    });
  });

  /*
   * A note for 2 of 4 containers listed the whole shipment under Other Cargo,
   * quantity 8 (meeting of 31/12/2026). The goods are IN the containers: the
   * shipment block says what they are, the container table what each weighs.
   */
  it("copies no cargo line when the file has containers, grouped or numbered", () => {
    const grouped = prefill.deliveryNoteFrom(DOSSIER, [], [{ dossier_container_line_id: LINE_ID, container_type_code: "40HC", qty: 2 }]);
    const numbered = prefill.deliveryNoteFrom(DOSSIER, [{ dossier_container_unit_id: UNIT_A, container_no: "MSKU1234567" }], []);
    for (const { body, from } of [grouped, numbered]) {
      expect(body.lines).toBeUndefined();
      expect(from).toContain("containers");
      expect(from).not.toContain("lines");
    }
  });

  it("copies none either when every container of the file is already on another note", () => {
    const { body } = prefill.deliveryNoteFrom(DOSSIER, [], [], { hasContainers: true });
    expect(body.lines).toBeUndefined();
    expect(body.containers).toBeUndefined();
  });

  it("still copies the cargo of a file that has no container", () => {
    const { body, from } = prefill.deliveryNoteFrom(DOSSIER, [], []);
    expect(body.lines).toEqual([{ label: "Bagged rice", qty: 420 }]);
    expect(from).toContain("lines");
  });

  it("offers BOTH the grouped line and the per-box units of a mixed file", () => {
    const { body } = prefill.deliveryNoteFrom(
      DOSSIER,
      [
        { dossier_container_unit_id: UNIT_A, container_no: "MSKU1234567", seal_no: "S1", gross_weight_kg: 12000 },
        { dossier_container_unit_id: UNIT_B, container_no: "MSKU7654321", seal_no: "S2", gross_weight_kg: 12100 },
      ],
      [{ dossier_container_line_id: LINE_ID, container_type_code: "20GP", qty: 1 }],
    );

    expect(body.containers).toHaveLength(3);
    const line = body.containers.find((c) => c.dossier_container_line_id);
    expect(line).toMatchObject({ container_type_code: "20GP", qty: 1 });
    const units = body.containers.filter((c) => c.dossier_container_unit_id);
    expect(units.map((u) => u.container_no).sort()).toEqual(["MSKU1234567", "MSKU7654321"]);
  });

  it("carries `already_on` so the form can skip boxes another note covers", () => {
    const { body } = prefill.deliveryNoteFrom(
      DOSSIER,
      [
        { dossier_container_unit_id: UNIT_A, container_no: "MSKU1234567", already_on: ["DN-2026-0007"] },
        { dossier_container_unit_id: UNIT_B, container_no: "MSKU7654321", already_on: [] },
      ],
      [],
    );

    expect(body.containers.find((c) => c.dossier_container_unit_id === UNIT_A).already_on).toEqual(["DN-2026-0007"]);
    expect(body.containers.find((c) => c.dossier_container_unit_id === UNIT_B).already_on).toEqual([]);
  });

  it("prefills nothing when the file has neither units nor lines", () => {
    const { body } = prefill.deliveryNoteFrom(DOSSIER, [], []);
    expect(body.containers).toBeUndefined();
    expect(body.dossier_id).toBe(DOSSIER.dossier_id);
  });
});

describe("normaliseContainers — the grouped shape", () => {
  it("accepts a container line with a type code and a quantity", () => {
    const rows = rules.normaliseContainers([
      { dossier_container_line_id: LINE_ID, container_type_code: "40HC", qty: 3 },
    ]);
    expect(rows).toEqual([
      expect.objectContaining({
        dossier_container_line_id: LINE_ID,
        container_type_code: "40HC",
        qty: 3,
        container_no: null,
      }),
    ]);
  });

  it("still refuses a row with no unit, no line and no number", () => {
    expect(() => rules.normaliseContainers([{ seal_no: "S1" }])).toThrow(/needs a number/);
  });

  it("deduplicates a line picked twice", () => {
    const rows = rules.normaliseContainers([
      { dossier_container_line_id: LINE_ID, qty: 2 },
      { dossier_container_line_id: LINE_ID, qty: 2 },
    ]);
    expect(rows).toHaveLength(1);
  });

  it("clamps nonsense quantities to a whole number of at least one", () => {
    const rows = rules.normaliseContainers([
      { dossier_container_line_id: LINE_ID, qty: 0 },
      { dossier_container_line_id: LINE_ID + "1", qty: 2.7 },
    ]);
    expect(rows[0].qty).toBe(1);
    expect(rows[1].qty).toBe(2);
  });
});

describe("the direction a file gives its transit order", () => {
  const direction = (over) => {
    const { body, inferred } = prefill.transitOrderFrom({ ...DOSSIER, ...over }, [], []);
    return [body.service_direction, inferred.includes("service_direction")];
  };

  it("is read from the customs regime first, then from the service", () => {
    expect(direction({ customs_regime: "EX1", service_territory: "INTERNATIONAL_IMPORT" })[0]).toBe("EXPORT");
    expect(direction({ customs_regime: null, service_territory: "INTERNATIONAL_EXPORT" })[0]).toBe("EXPORT");
  });

  it("is marked as assumed only where the service does not say the same", () => {
    expect(direction({ customs_regime: "EX1", service_territory: "INTERNATIONAL_IMPORT" })).toEqual(["EXPORT", true]);
    expect(direction({ customs_regime: "IM8", service_territory: "DOMESTIC" })).toEqual(["IMPORT", true]);
    expect(direction({ customs_regime: "IM4", service_territory: "INTERNATIONAL_IMPORT" })).toEqual(["IMPORT", false]);
    expect(direction({ customs_regime: null, service_territory: "INTERNATIONAL_IMPORT" })).toEqual(["IMPORT", false]);
  });

  it("is left to the person where neither says", () => {
    expect(direction({ customs_regime: null, service_territory: "DOMESTIC" })).toEqual([undefined, false]);
  });
});

describe("the weight a file gives its transit order", () => {
  it("is written as the order prints it", () => {
    const weight = (gross_weight, weight_unit) => prefill.cargoLine({ commodity: "Cement", gross_weight, weight_unit }).weight;
    expect(weight("254866", "KG")).toBe("254 866 KG");
    expect(weight(2.4, "TON")).toBe("2,4 TON");
    expect(weight(900, null)).toBe("900");
    expect(prefill.cargoLine({ commodity: "Cement", gross_weight: null })).not.toHaveProperty("weight");
  });
});

describe("how much of a file has been delivered, counted by type", () => {
  const line = (over) => ({ id: LINE_ID, container_type_code: "40HC", type_extra: {}, qty: 3, itemised: 0, delivered_qty: 0, issued_qty: 0, ...over });
  const count = (l) => {
    const p = rules.deliveryProgress({ units: [], lines: [line(l)] });
    return [p.total, p.delivered, p.in_transit, p.outstanding];
  };

  it("counts a line that left in two loads box by box", () => {
    expect(count({ delivered_qty: 1 })).toEqual([3, 1, 0, 2]);
    expect(count({ delivered_qty: 1, issued_qty: 2 })).toEqual([3, 1, 2, 0]);
    expect(count({ delivered_qty: 3 })).toEqual([3, 3, 0, 0]);
  });
});
