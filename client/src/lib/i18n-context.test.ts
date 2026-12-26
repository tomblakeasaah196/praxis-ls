/**
 * `trc()` — the escape hatch for one English word with two meanings.
 *
 * The defect it exists for is live in the tree: `strings."Open"` is "Ouvrir",
 * the verb, because that is what every button rendering it means — and the same
 * key is rendered as the LABEL OF A COUNT on at least three stat tiles, where
 * French needs "Ouvert". Analytics would have made it four.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, afterEach } from "vitest";
import i18n, { tn, tr, trc, trIn, trWords, trx, tv, setLang } from "./i18n";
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
    expect(tr("Waive")).toBe("Accorder une dispense");
    expect(trc("Waive", "deduction")).toBe("Annuler la retenue");
    expect(trc("Waived", "deduction")).toBe("Retenue annulée");
    // The logistics file, and the uploaded file.
    expect(tr("File")).toBe("Dossier");
    expect(trc("File", "upload")).toBe("Fichier");
  });

  it("says « d'octobre », and never « de octobre »", () => {
    setLang("fr");
    const run = (month: string) => tv("Start {{month}} Run", { month });
    expect(run("octobre 2026")).toBe("Lancer la paie d'octobre 2026");
    expect(run("mars 2026")).toBe("Lancer la paie de mars 2026");
  });

  it("uses the words a French reader expects", () => {
    setLang("fr");
    expect(tr("To")).toBe("À");
    expect(tr("Email")).toBe("E-mail");
    expect(tr("My HR")).toBe("Mon dossier RH");
    expect(tr("Effective From")).toBe("En vigueur à partir du");
    expect(tr("Query")).toBe("Demande d'explication");
    expect(tr("Call Summary: Review & Send")).toBe("Résumé d'appel à relire");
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

describe("tn, a sentence that counts", () => {
  afterEach(() => {
    void i18n.changeLanguage("en");
  });
  const days = (n: number) => tn(n, "{{n}} day", "{{n}} days");

  it("is singular at 1 alone in English, and at 0 as well in French", () => {
    setLang("en");
    expect([0, 1, 2].map(days)).toEqual(["0 days", "1 day", "2 days"]);
    setLang("fr");
    expect([0, 1, 2].map(days)).toEqual(["0 jour", "1 jour", "2 jours"]);
    expect(days(12500)).toBe("12\u202f500 jours");
  });

  it("never says 1 for none, when the text writes the 1 itself", () => {
    setLang("fr");
    expect([0, 1].map((n) => tn(n, "1 file", "{{n}} files"))).toEqual(["0 fichier", "1 fichier"]);
    setLang("en");
    expect([0, 1].map((n) => tn(n, "1 file", "{{n}} files"))).toEqual(["0 files", "1 file"]);
  });

  it("takes a meaning of its own", () => {
    setLang("fr");
    expect(tn(1, "1 open", "{{n}} open")).toBe("1 ouvert");
    expect(tn(1, "1 open", "{{n}} open", "request")).toBe("1 ouverte");
  });
});

describe("trx, a sentence with an element in it", () => {
  it("keeps the sentence whole, so French puts the element where it belongs", () => {
    const sentence = () => renderToStaticMarkup(createElement("p", null, trx("Ask about {{screen}}, or anything else on your desk.", { screen: createElement("b", null, "Clients") })));
    setLang("en");
    expect(sentence()).toBe("<p>Ask about <b>Clients</b>, or anything else on your desk.</p>");
    setLang("fr");
    expect(sentence()).toBe("<p>Posez une question sur l&#x27;écran «\u202f<b>Clients</b>\u202f», ou sur tout autre sujet de votre travail.</p>");
    void i18n.changeLanguage("en");
  });
});

describe("tr and tv, a name that only the menu has in French", () => {
  afterEach(() => {
    void i18n.changeLanguage("en");
  });

  it("say it as the menu does, so a page's title is never left in English", () => {
    expect(fr.nav["Extra-charge Simulation"]).toBe("Simulation de charges additionnelles");
    expect(fr.strings).not.toHaveProperty(["Extra-charge Simulation"]);
    setLang("fr");
    expect(tr("Extra-charge Simulation")).toBe("Simulation de charges additionnelles");
    expect(tv("Extra-charge Simulation", {})).toBe("Simulation de charges additionnelles");
    setLang("en");
    expect(tr("Extra-charge Simulation")).toBe("Extra-charge Simulation");
    expect(trIn("fr", "Extra-charge Simulation")).toBe("Simulation de charges additionnelles");
  });

  it("take the screens' own words first: the menu's « Taxes et taux » is not the tax on a line", () => {
    setLang("fr");
    expect([fr.nav.Tax, tr("Tax")]).toEqual(["Taxes et taux", "Taxe"]);
  });
});

describe("trWords, words made from a code or a column", () => {
  afterEach(() => {
    void i18n.changeLanguage("en");
  });

  it("looks for the state before the button's verb, then for the label a screen gives it", () => {
    setLang("fr");
    expect(trWords("Open")).toBe("Ouvert");
    expect(trWords("legal name")).toBe(tr("Legal Name"));
    expect(trWords("reticulated splines")).toBe("reticulated splines");
  });

  it("leaves English as the code says it", () => {
    setLang("en");
    expect(trWords("legal name")).toBe("legal name");
  });
});
