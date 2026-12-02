/**
 * Clearing a field on Edit Delivery Note actually clears it.
 *
 * The form sent an emptied phone, contact or delivery date as an absent key,
 * which the PATCH reads as "leave it alone", so the old value stayed on the
 * draft and printed on the note. Removing every package line kept them too.
 */
import { describe, it, expect } from "vitest";
import { deliveryNotePatch } from "./delivery-note-model";
import type * as api from "@/lib/operations-api";

const note = (over: Partial<api.DeliveryNote> = {}) =>
  ({
    delivery_note_id: "dn-1",
    status: "DRAFT",
    dossier_id: "f-1",
    entity_id: "ent-1",
    consignee: "Specimen Brewing",
    city_zone: "Bonaberi",
    contact_person: "Gate Officer",
    address: "Gate 4",
    phone: "+237 600 000 000",
    delivery_date: "2026-12-03",
    lines: [{ label: "Cartons", qty: 10 }],
    ...over,
  }) as api.DeliveryNote;

describe("deliveryNotePatch", () => {
  it("sends null for every header field the operator emptied", () => {
    const p = deliveryNotePatch(note(), { dossier_id: "f-1", entity_id: "ent-1", lines: [{ label: "Cartons" }] });
    expect(p).toMatchObject({
      consignee: null,
      city_zone: null,
      contact_person: null,
      address: null,
      phone: null,
      delivery_date: null,
    });
    expect(p.dossier_id).toBe("f-1");
  });

  it("leaves out a blank the note never held", () => {
    const p = deliveryNotePatch(note({ phone: null, address: "" }), { consignee: "Specimen Brewing" });
    expect(p).not.toHaveProperty("phone");
    expect(p).not.toHaveProperty("address");
    expect(p.consignee).toBe("Specimen Brewing");
  });

  it("removing every package line sends an empty list, not nothing", () => {
    expect(deliveryNotePatch(note(), {}).lines).toEqual([]);
    expect(deliveryNotePatch(note({ lines: [] }), {})).not.toHaveProperty("lines");
  });

  it("never touches the file or the entity", () => {
    const p = deliveryNotePatch(note(), {});
    expect(p).not.toHaveProperty("dossier_id");
    expect(p).not.toHaveProperty("entity_id");
  });
});
