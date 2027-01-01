"use strict";

/**
 * No em dash in an event notification a tenant reads (CLAUDE.md rule six).
 *
 * The owner's bell on 25 Nov 2026 read "New enquiry — Contact enquiry
 * 87817c1a.": the shared event-notification builder joined the title and the
 * record with an em dash, for every event it announces. The title stands over
 * the line now and is not said in it, and this test runs every event through it.
 */

const { composeBody, NOTIFIABLE } = require("../../src/shared/notifications/notify-events");
const clientTeam = require("../../src/shared/notifications/notify-client-team");

const DASH = /—|–/;

describe("event notification bodies", () => {
  it("adds nothing under the title when the record cannot be read", () => {
    expect(composeBody({})).toBeNull();
  });

  it("keeps the amount and who did it, still without a dash", () => {
    const body = composeBody({
      resolved: { noun: "Invoice", label: "FA-2026-0012", party: "Acme" },
      payload: { amount_xaf: 1250000, by: { name: "Paul Atiock", email: "paul@goum.cm" } },
    });
    expect(body).toBe("FA-2026-0012, Acme (1,250,000\u00a0XAF). From Paul Atiock (paul@goum.cm).");
  });

  it.each(Object.entries(NOTIFIABLE))("%s carries no em dash, title or body", (_key, cfg) => {
    const body = composeBody({
      resolved: { noun: "Enquiry", label: "Paul Atiock", party: "A price for a container" },
      payload: { amount_xaf: 1000, by: { name: "A Person", email: "a@b.co" } },
    });
    expect(cfg.title).not.toMatch(DASH);
    expect(body).not.toMatch(DASH);
  });

  it("the client-activity alerts carry no em dash either", () => {
    const p = { by: { name: "A Person", email: "a@b.co" }, doc_number: "QT-1", reason: "Too dear", amount: 1000, currency: "XAF", kind: "FILE" };
    for (const [key, cfg] of Object.entries(clientTeam.EVENTS)) {
      const title = typeof cfg.title === "function" ? cfg.title("Acme", p) : String(cfg.title || "");
      const body = typeof cfg.body === "function" ? cfg.body(p) : String(cfg.body || "");
      expect([key, title, body].join(" ")).not.toMatch(DASH);
    }
  });
});
