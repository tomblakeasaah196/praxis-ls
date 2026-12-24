/**
 * `trc()` — the escape hatch for one English word with two meanings.
 *
 * The defect it exists for is live in the tree: `strings."Open"` is "Ouvrir",
 * the verb, because that is what every button rendering it means — and the same
 * key is rendered as the LABEL OF A COUNT on at least three stat tiles, where
 * French needs "Ouvert". Analytics would have made it four.
 */
import { describe, it, expect, afterEach } from "vitest";
import i18n, { tr, trc, setLang } from "./i18n";
import { fr } from "./i18n-dict";

describe("trc", () => {
  afterEach(() => {
    void i18n.changeLanguage("en");
  });

  it("gives the verb and the adjective different French for the same English", () => {
    setLang("fr");
    expect(tr("Open")).toBe("Ouvrir");
    expect(trc("Open", "state")).toBe("Ouvert");
  });

  it("renders the same English either way, so the source still reads as the copy", () => {
    setLang("en");
    expect(tr("Open")).toBe("Open");
    expect(trc("Open", "state")).toBe("Open");
  });

  it("FALLS BACK TO tr() for a context nothing has translated", () => {
    // This is what makes adding a context safe: a screen that asks for one the
    // dictionary has never heard of gets the ordinary translation, not a blank
    // and not the raw `Word_context` key.
    setLang("fr");
    expect(trc("Open", "nonesuch")).toBe("Ouvrir");
    expect(trc("Overdue", "state")).toBe(tr("Overdue"));
  });

  it("falls back to the English for a word that is in no dictionary", () => {
    setLang("fr");
    expect(trc("Spline reticulation", "state")).toBe("Spline reticulation");
  });
});

/*
 * The French editor's review of the Help Center (15/12/2026) found labels that
 * read wrong where they are drawn. The chapters quote these labels in « », so a
 * value that drifts back misleads the reader of the chapter too.
 */
describe("French labels the Help Center quotes", () => {
  afterEach(() => {
    void i18n.changeLanguage("en");
  });

  it("splits each word that carries two meanings", () => {
    setLang("fr");
    // A read notification, and the button that opens a contract to read it.
    expect(tr("Read")).toBe("Lu");
    expect(trc("Read", "action")).toBe("Lire");
    // Answering a call or an HR query, and the answer the Help panel writes.
    expect(tr("Answer")).toBe("Répondre");
    expect(trc("Answer", "noun")).toBe("Réponse");
    // Excusing a filing, and cancelling an attendance deduction.
    expect(tr("Waive")).toBe("Dispenser");
    expect(trc("Waive", "deduction")).toBe("Annuler la retenue");
    expect(trc("Waived", "deduction")).toBe("Retenue annulée");
    // The logistics file, and the uploaded file.
    expect(tr("File")).toBe("Dossier");
    expect(trc("File", "upload")).toBe("Fichier");
  });

  it("uses the words a French reader expects", () => {
    setLang("fr");
    expect(tr("To")).toBe("À");
    expect(tr("Email")).toBe("E-mail");
    expect(tr("My HR")).toBe("Mes RH");
    expect(tr("Effective From")).toBe("En vigueur à partir du");
    expect(tr("Query")).toBe("Demande d'explication");
    expect(tr("Call Summary: Review & Send")).toBe("Résumé d'appel\u202f: relire et envoyer");
  });

  it("never says courriel", () => {
    // Québécois. The standard is « e-mail » (doc/manual/README.md §8.2).
    const values: string[] = [];
    const walk = (v: unknown) => {
      if (typeof v === "string") values.push(v);
      else if (v && typeof v === "object") Object.values(v).forEach(walk);
    };
    walk(fr);
    expect(values.filter((v) => /courriel/i.test(v))).toEqual([]);
  });
});
