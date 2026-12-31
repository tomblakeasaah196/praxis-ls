import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/lib/i18n";
import { recordLabel, recordLine, saysItsKind } from "@/lib/record-label";
import { serverWords } from "@/lib/server-words";
import { requestName } from "./cash-request-model";

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");
afterEach(() => i18n.changeLanguage("en"));

/** Owner, 31/12/2026: a request is numbered at its final approval, and named in words until then. */
describe("a payment request with no number yet", () => {
  const waiting = { doc_number: null, dossier_ref: "SLAS-OPS-2026-0001", beneficiary: "Port office", amount: 250000, currency: "XAF" };

  it("is named by its file and its amount, in the reader's language", async () => {
    expect(plain(requestName(waiting))).toBe("Payment request for SLAS-OPS-2026-0001, 250,000 XAF");
    await i18n.changeLanguage("fr");
    expect(plain(requestName(waiting))).toBe("Demande de décaissement pour SLAS-OPS-2026-0001, 250 000 XAF");
  });

  it("is named by who or what it pays when it has no file, and by its number once it has one", () => {
    expect(plain(requestName({ ...waiting, dossier_ref: null }))).toBe("Payment request for Port office, 250,000 XAF");
    expect(plain(requestName({ ...waiting, dossier_ref: null, beneficiary: null, overhead_justification: "Paper", amount: null, total_budget: 5000 }))).toBe("Payment request for Paper, 5,000 XAF");
    expect(requestName({ doc_number: null })).toBe("Payment Request");
    expect(requestName({ ...waiting, doc_number: "SLAS-CSH-2026-0007" })).toBe("SLAS-CSH-2026-0007");
  });

  it("reads the same on the Approvals list and in the bell", async () => {
    const label = "Payment request for SLAS-OPS-2026-0001, Port office";
    expect(saysItsKind(label)).toBe(true);
    expect(recordLine("cash_request:x", { who: "Port office", amount: 250000, currency: "XAF" }, 250000, label).title).toBe(label);
    const bell = "Payment request for SLAS-OPS-2026-0001, 250,000\u00a0XAF is awaiting your approval.";
    await i18n.changeLanguage("fr");
    expect(recordLabel(label)).toBe("Demande de décaissement pour SLAS-OPS-2026-0001, Port office");
    expect(plain(serverWords(bell))).toMatch(/demande de décaissement pour SLAS-OPS-2026-0001, 250 000 XAF/i);
    expect(plain(serverWords("Payment request for the office, 20,000\u00a0XAF is awaiting your approval."))).toMatch(/demande de décaissement pour le bureau, 20 000 XAF/i);
  });
});
