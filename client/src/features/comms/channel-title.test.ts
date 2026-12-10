/**
 * What a conversation is called. A direct one is the other person; an
 * auditor's (SET-19) reads "(Auditor)" in the reader's language, then the
 * auditor's own name.
 */
import { describe, expect, it } from "vitest";
import { channelTitle } from "./channel-title";

describe("channelTitle", () => {
  it("calls a direct conversation by the other person", () => {
    expect(channelTitle({ kind: "DIRECT", name: "Paul Mbarga", partner_name: "Grace Mbah" })).toBe("Grace Mbah");
  });

  it("calls an auditor's conversation (Auditor) and their name", () => {
    expect(channelTitle({ kind: "AUDITOR", name: "(Auditor) Awa Fotso", partner_name: null })).toBe("(Auditor) Awa Fotso");
  });

  it("leaves a group's name alone", () => {
    expect(channelTitle({ kind: "DEPARTMENT", name: "Douala corridor", partner_name: null })).toBe("Douala corridor");
    expect(channelTitle(null)).toBe("");
  });
});
