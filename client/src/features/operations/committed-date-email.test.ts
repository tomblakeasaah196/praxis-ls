/**
 * The "Tell the client" email for a moved delivery date.
 *
 * Two promises are pinned here. The wording is polite, day-first and free of the
 * dashes the product does not print. And the assistant is given the file
 * reference, the two dates and one optional line of the sender's: nothing a
 * reason could ride in on.
 */
import { describe, expect, it } from "vitest";
import {
  assistBrief,
  dayFirst,
  emailLang,
  fixedEmail,
  toEditorDoc,
} from "./committed-date-email";

const MOVE = { ref: "SLAS-2026-0007", oldDate: "2026-02-27", newDate: "2026-03-13" };

describe("dayFirst", () => {
  it("writes an ISO day as dd/mm/yyyy without a timezone touching it", () => {
    expect(dayFirst("2026-03-13")).toBe("13/03/2026");
    expect(dayFirst("2026-01-05T23:30:00Z")).toBe("05/01/2026");
  });
  it("is empty for nothing", () => {
    expect(dayFirst(null)).toBe("");
    expect(dayFirst("soon")).toBe("");
  });
});

describe("emailLang", () => {
  it("uses the client's language when it is one we write in", () => {
    expect(emailLang("fr", "en-US")).toBe("fr");
    expect(emailLang("en", "fr-FR")).toBe("en");
  });
  it("falls back to the reader's language, then English", () => {
    expect(emailLang(null, "fr-FR")).toBe("fr");
    expect(emailLang("de", "fr")).toBe("fr");
    expect(emailLang(null, null)).toBe("en");
  });
});

describe("fixedEmail", () => {
  it("is polite and names the file and both dates, in English", () => {
    const { subject, body } = fixedEmail("en", MOVE);
    expect(subject).toBe("New delivery date for file SLAS-2026-0007");
    expect(body).toMatch(/^Dear Sir or Madam,/);
    expect(body).toContain("will be delivered on 13/03/2026 instead of 27/02/2026");
    expect(body).toMatch(/We are sorry/);
    expect(body).toMatch(/Kind regards,$/);
  });

  it("is polite and names the file and both dates, in French", () => {
    const { subject, body } = fixedEmail("fr", MOVE);
    expect(subject).toBe("Nouvelle date de livraison, dossier SLAS-2026-0007");
    expect(body).toMatch(/^Madame, Monsieur,/);
    expect(body).toContain("sera livrée le 13/03/2026 au lieu du 27/02/2026");
    expect(body).toMatch(/nous excuser/);
    expect(body).toMatch(/Cordialement,$/);
  });

  it("gives a first date as it is: nothing has changed, so nobody is sorry", () => {
    const first = { ...MOVE, oldDate: null };
    const [en, fr] = [fixedEmail("en", first), fixedEmail("fr", first)];
    expect(en.subject).toBe("Delivery date for file SLAS-2026-0007");
    expect(en.body).toContain("will be delivered on 13/03/2026.");
    expect(fr.subject).toBe("Date de livraison, dossier SLAS-2026-0007");
    expect(fr.body).toContain("sera livrée le 13/03/2026.");
    expect(en.body + fr.body).not.toMatch(/sorry|excuser|instead|au lieu|new|nouvelle/i);
  });

  it("does not excuse itself for bringing the goods earlier", () => {
    const sooner = { ...MOVE, oldDate: "2026-03-13", newDate: "2026-02-27" };
    expect(fixedEmail("en", sooner).body).toContain("earlier, on 27/02/2026 instead of 13/03/2026");
    expect(fixedEmail("fr", sooner).body).toContain("plus tôt, le 27/02/2026 au lieu du 13/03/2026");
    expect(fixedEmail("en", sooner).body + fixedEmail("fr", sooner).body).not.toMatch(/sorry|excuser/);
    expect(assistBrief("en", sooner)).not.toMatch(/Apologise/);
    expect(assistBrief("en", MOVE)).toMatch(/Apologise/);
  });

  it("never prints a dash a tenant would read", () => {
    for (const lang of ["en", "fr"] as const) {
      for (const oldDate of [null, MOVE.oldDate, "2026-04-01"]) {
        const { subject, body } = fixedEmail(lang, { ...MOVE, oldDate });
        expect(`${subject}\n${body}`).not.toMatch(/[–—]|--/);
      }
    }
  });
});

describe("assistBrief: what the assistant is allowed to see", () => {
  it("carries the reference, both dates and the language", () => {
    const brief = assistBrief("fr", MOVE);
    expect(brief).toContain("SLAS-2026-0007");
    expect(brief).toContain("27/02/2026");
    expect(brief).toContain("13/03/2026");
    expect(brief).toMatch(/in French/);
    expect(assistBrief("en", MOVE)).toMatch(/in English/);
  });

  it("asks for the formal greeting, and for a company that says we", () => {
    expect(assistBrief("en", MOVE)).toMatch(/Open with “Dear Sir or Madam,”.*never address the client by name.*“we”/);
    expect(assistBrief("fr", MOVE)).toMatch(/Open with “Madame, Monsieur,”.*“nous”/);
  });

  it("carries the sender's one line, trimmed and capped", () => {
    expect(assistBrief("en", MOVE, "  The   container is at the port  ")).toContain(
      "The sender asks you to mention: The container is at the port",
    );
    expect(assistBrief("en", MOVE, "x".repeat(900))).not.toContain("x".repeat(301));
  });

  it("has no place for the internal reason, so none can be sent", () => {
    // The signature takes (language, move, note). A fourth argument would be a
    // reason, and the day somebody adds one this fails and says why.
    expect(assistBrief.length).toBeLessThanOrEqual(3);
    const brief = assistBrief("en", MOVE, "");
    expect(brief).not.toMatch(/sender asks/);
    expect(brief).toMatch(/Do not invent a cause/);
  });
});

describe("toEditorDoc", () => {
  it("turns each line into a paragraph, keeping the blank ones", () => {
    const doc = toEditorDoc("Dear Sir,\n\nThe date moved.");
    expect(doc.type).toBe("doc");
    expect(doc.content).toHaveLength(3);
  });
});
