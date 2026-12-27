/**
 * Taking the client off an operations file actually takes it off.
 *
 * The edit form sent the blank client as an absent key, which the PATCH reads
 * as "leave it alone", so the old client stayed on the file.
 *
 * Only what the person changed is sent (FIL-03): a window opened before a
 * colleague's save must not write the old values back over the new ones.
 */
import { describe, it, expect } from "vitest";
import { dossierBody } from "./dossier-form-model";

const opened = {
  entityId: "ent-1", clientId: "c-1", serviceTypeId: "st-1", title: "Coffee export", inChargeId: "u-1",
  values: { pol: "Douala", eta: "2026-12-01", bl: null as string | null },
};

describe("dossierBody", () => {
  it("sends nothing when nothing was changed", () => {
    expect(dossierBody({ ...opened, values: { ...opened.values, bl: "" } }, opened)).toEqual({});
  });

  it("sends the one answer that changed and no other", () => {
    expect(dossierBody({ ...opened, values: { ...opened.values, eta: "2026-12-05" } }, opened)).toEqual({ details: { eta: "2026-12-05" } });
  });

  it("sends null for a client, a title or a person taken off the file", () => {
    expect(dossierBody({ ...opened, clientId: "", title: "  ", inChargeId: "" }, opened)).toEqual({ client_id: null, title: null, owner_ops_id: null });
  });

  it("sends every answer on screen when the service is changed", () => {
    expect(dossierBody({ ...opened, serviceTypeId: "st-2" }, opened)).toEqual({ service_type_id: "st-2", details: opened.values });
  });
});
