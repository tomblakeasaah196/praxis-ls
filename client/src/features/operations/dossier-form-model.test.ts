/**
 * Taking the client off an operations file actually takes it off.
 *
 * The edit form sent the blank client as an absent key, which the PATCH reads
 * as "leave it alone", so the old client stayed on the file.
 */
import { describe, it, expect } from "vitest";
import { dossierBody } from "./dossier-form-model";
import type * as api from "@/lib/operations-api";

const row = { dossier_id: "f-1", ref: "OPS-1", status: "OPEN", client_id: "c-1", service_type_id: "st-1" } as api.Dossier;
const state = { entityId: "ent-1", clientId: "", serviceTypeId: "st-1", title: "", inChargeId: "", values: { pol: "Douala" } };

describe("dossierBody", () => {
  it("sends null for a client taken off an existing file", () => {
    expect(dossierBody(row, state).client_id).toBeNull();
  });

  it("leaves it out when the file never had one", () => {
    expect(dossierBody({ ...row, client_id: null }, state).client_id).toBeUndefined();
  });

  it("takes a title off the file the same way, and says nothing about one it never had", () => {
    expect(dossierBody({ ...row, title: "Coffee export" }, state).title).toBeNull();
    expect(dossierBody(row, state).title).toBeUndefined();
    expect(dossierBody(row, { ...state, title: "  Beer export " }).title).toBe("Beer export");
  });

  it("takes the person in charge off the file the same way", () => {
    expect(dossierBody({ ...row, owner_ops_id: "u-1" }, state).owner_ops_id).toBeNull();
    expect(dossierBody(row, state).owner_ops_id).toBeUndefined();
    expect(dossierBody(row, { ...state, inChargeId: "u-2" }).owner_ops_id).toBe("u-2");
  });

  it("carries a picked client and the details through", () => {
    const b = dossierBody(row, { ...state, clientId: "c-2" });
    expect(b).toMatchObject({ entity_id: "ent-1", client_id: "c-2", service_type_id: "st-1", details: { pol: "Douala" } });
  });
});
