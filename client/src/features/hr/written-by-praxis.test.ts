/**
 * The queries and warnings Praxis writes in English and stores, said in French:
 * the texts are the ones attendance.query.js and hr_sanction.prepared.js make.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import i18n from "@/lib/i18n";
import { dayQuerySubject, writtenByPraxis } from "./written-by-praxis";

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");
const said = (s: string) => plain(writtenByPraxis(s));

const LATE = `You clocked in 25 minute(s) after your 08:00 start on 03/12/2026. Under "Lateness deduction" this would carry a deduction of 5000 unless it is explained or waived.\n\nPlease explain.`;
const WARNING = [
  "Formal warning for repeated lateness.",
  "You were asked 3 times in 3 months to explain why you arrived late.",
  "Week of 01/12/2026 to 05/12/2026: 1 late day, 25 minutes in all.\nMonday 01/12/2026: due 08:00, clocked in 08:25, 25 minutes late.\nYour answer: The bus broke down.",
  "No answer was given.",
  "You are expected to arrive on time from now on. If this continues, a further sanction may follow.",
].join("\n\n");

afterEach(() => void i18n.changeLanguage("en"));

describe("in French", () => {
  beforeEach(() => void i18n.changeLanguage("fr"));

  it("says a late day's query, with its rule and its amount", () => {
    expect(said(LATE)).toBe(
      "Le 03 déc. 2026, vous avez pointé 25 minutes après votre heure de début, 08:00. " +
        "Selon la règle « Retenue pour retard », une retenue de 5 000 XAF s'appliquerait, sauf explication ou dispense." +
        "\n\nMerci de donner une explication.",
    );
  });

  it("says an absence, and a rule the company named as it named it", () => {
    expect(
      said(
        'You were recorded absent on 03/12/2026, with no approved leave. Under "Night shift" this carries a deduction of 12000, which stands until this query is resolved.\n\nPlease explain.',
      ),
    ).toMatch(/^Une absence a été enregistrée pour vous le 03 déc\. 2026, sans congé approuvé\. Selon la règle « Night shift », une retenue de 12 000 XAF s'applique/);
    expect(plain(dayQuerySubject("Unexcused absence, 03/12/2026"))).toBe("Absence injustifiée, 03 déc. 2026");
    expect(dayQuerySubject("Night shift, 03/12/2026")).toBe("Night shift, 03/12/2026");
  });

  it("says a prepared warning line by line, and leaves the person's own answer alone", () => {
    const text = said(WARNING);
    expect(text).toContain("En 3 mois, il vous a été demandé 3 fois d'expliquer vos retards.");
    expect(text).toContain("Semaine du 01 déc. 2026 au 05 déc. 2026 : 1 arrivée en retard, 25 minutes au total.");
    expect(text).toContain("Lundi 01 déc. 2026 : heure prévue 08:00, pointage à 08:25, 25 minutes de retard.");
    expect(text).toContain("Votre réponse : The bus broke down.");
    expect(text).not.toMatch(/warning|expected|sanction may/);
  });

  it("shows what somebody at the company wrote as they wrote it", () => {
    const own = "You left the gate open twice. Please explain. The guard saw it.";
    expect(writtenByPraxis(own)).toBe(own);
    expect(writtenByPraxis(null)).toBe("");
  });
});

it("reads the same in English, with the day as the app writes one", () => {
  expect(writtenByPraxis("You were recorded absent on 03/12/2026, with no approved leave.")).toBe(
    "You were recorded absent on 03 Dec 2026, with no approved leave.",
  );
});
