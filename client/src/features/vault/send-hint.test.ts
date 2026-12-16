import { describe, expect, it } from "vitest";
import { sendHint } from "./send-hint";

/* EMP-01: the Send for Signature hint read "Please sign the attached transit
   order" on every document, a contract included. */
describe("sendHint", () => {
  it("names the document being sent", () => {
    expect(sendHint("EMPLOYMENT_CONTRACT", false)).toBe("Please sign the attached employment contract.");
    expect(sendHint("DELIVERY_NOTE", false)).toBe("Please sign the attached delivery note.");
    expect(sendHint("TRANSIT_ORDER", false)).toBe("Please sign the attached transit order.");
  });

  it("never names a transit order for anything else", () => {
    for (const code of ["EMPLOYMENT_CONTRACT", "FINAL_INVOICE", "QUOTATION", "PAYSLIP"]) {
      expect(sendHint(code, false)).not.toMatch(/transit/i);
      expect(sendHint(code, true)).not.toMatch(/transit/i);
    }
  });

  it("has a French sentence too", () => {
    expect(sendHint("EMPLOYMENT_CONTRACT", true)).toMatch(/^Merci de signer ce document : .+\.$/);
  });

  it("falls back to a plain sentence with no document type", () => {
    expect(sendHint("", false)).toBe("Please sign the attached document.");
    expect(sendHint("", true)).toBe("Merci de signer le document ci-joint.");
  });
});
