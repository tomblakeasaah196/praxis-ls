/**
 * Clearing a field on Edit Delivery Note actually clears it.
 *
 * The form sent an emptied phone, contact or delivery date as an absent key,
 * which the PATCH reads as "leave it alone", so the old value stayed on the
 * draft and printed on the note. Removing every package line kept them too.
 */
import { describe, it, expect } from "vitest";
import { containersLeft } from "./containers-left";
import { deliveryNotePatch, noteStep } from "./delivery-note-model";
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

  it("a numbered note says nothing of its file and company: it stays on them", () => {
    const p = deliveryNotePatch(note({ ref: "DN-1" }), { dossier_id: "f-1", entity_id: "ent-1", address: "Gate 5" });
    expect(JSON.parse(JSON.stringify(p))).not.toHaveProperty("dossier_id");
    expect(JSON.parse(JSON.stringify(p))).not.toHaveProperty("entity_id");
    expect(p.address).toBe("Gate 5");
  });
});

describe("where a note stands", () => {
  it.each([
    [{ status: "DRAFT", approval_state: null }, "PREPARE"],
    [{ status: "DRAFT", approval_state: "PENDING" }, "APPROVE"],
    [{ status: "ISSUED", awaits_our_signature: true }, "APPROVE"],
    [{ status: "ISSUED" }, "SEND"],
    [{ status: "DELIVERED" }, "SIGNED"],
    [{ status: "CANCELLED" }, null],
  ])("%o is at %s", (at, step) => expect(noteStep(at as never)).toBe(step));
});

it("a container on the road is still left, until the client signs", () => {
  expect(containersLeft({ total: 3, delivered: 1 })).toBe(2);
  expect(containersLeft({ total: 3, delivered: 3 })).toBe(0);
});
