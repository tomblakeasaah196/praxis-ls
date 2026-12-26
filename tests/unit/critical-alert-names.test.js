"use strict";

/**
 * A security alert names the role, not its id (PPL-14).
 *
 * The watchers read "Permission changed on role f64ba62b by …". Nobody knows
 * that id; they know "Operations Officer". The alert is written by emit.js
 * inside the change's own transaction, so these drive emitEvent and read the
 * row it inserts, in English and in French.
 */
jest.mock("../../src/shared/notifications/notify-events", () => ({ onEvent: jest.fn(async () => {}) }));
jest.mock("../../src/shared/notifications/notify-portal", () => ({ onEvent: jest.fn(async () => {}) }));

const { emitEvent } = require("../../src/shared/events/emit");

const ID = "f64ba62b-0000-4000-8000-000000000001";
const ACTOR = "11111111-0000-4000-8000-000000000001";

/** A connection where the event is critical; `label` answers the record's name. */
function connection(label) {
  const alerts = [];
  return {
    alerts,
    async query(sql, params) {
      if (/INSERT INTO notification/.test(sql)) alerts.push({ title: params[1], body: params[2], title_fr: params[6], body_fr: params[7] });
      if (/AS label/.test(sql)) return { rows: label ? [{ label, party: null, who: null }] : [] };
      if (/is_security_critical/.test(sql)) return { rows: [{ is_security_critical: true }], rowCount: 1 };
      if (/full_name, email FROM app_user/.test(sql)) return { rows: [{ full_name: "Awa Ndiaye", email: "awa@example.test" }] };
      return { rows: [{}], rowCount: 1 };
    },
  };
}
const change = (client, eventTypeKey, entityRef) =>
  emitEvent(client, { eventTypeKey, moduleKey: "MOD-67", entityRef, actorUserId: ACTOR });

describe("a security alert", () => {
  it.each(["role", "permission"])("names the role a %s reference points at, in both languages", async (type) => {
    const client = connection("Operations Officer");
    await change(client, "permission.changed", `${type}:${ID}`);
    expect(client.alerts).toHaveLength(1);
    expect(client.alerts[0].body).toBe("Permission changed on Operations Officer by Awa Ndiaye");
    expect(client.alerts[0].body_fr).toBe("Droits d'accès modifiés\u00a0: Operations Officer, par Awa Ndiaye");
    expect(JSON.stringify(client.alerts[0])).not.toContain("f64ba62b");
  });

  it("names the person whose authority changed", async () => {
    const client = connection("Paul Ndongo");
    await change(client, "role.changed", `user_capability:${ID}`);
    expect(client.alerts[0].body).toBe("Role changed on Paul Ndongo by Awa Ndiaye");
  });

  it("keeps the kind and the short id for a role that is gone", async () => {
    const client = connection(null);
    await change(client, "permission.changed", `role:${ID}`);
    expect(client.alerts[0].body).toBe("Permission changed on role f64ba62b by Awa Ndiaye");
    expect(client.alerts[0].body_fr).toBe("Droits d'accès modifiés par Awa Ndiaye (réf. f64ba62b)");
  });
});
